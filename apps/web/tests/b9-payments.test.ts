import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { adminAuditLog, ledgerAccounts, ledgerEntries, ledgerJournals, orders, payments, payoutRequests, refundRecords, stores } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { advanceClock, setClock } from '@/server/lib/time';
import { platformFeeMinor, refundShares, splitSale, vendorGrossMinor } from '@/server/lib/fees';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser } from '@/server/services/auth';
import { addToCart } from '@/server/services/cart';
import { checkout, confirmReceived, fulfilOrder, orderView } from '@/server/services/orders';
import { accountId, postJournal, rawBalance, trialBalance, vendorBalances } from '@/server/services/ledger';
import { checkPayment, refreshPayment, startPayment } from '@/server/services/payments';
import { listWithdrawals, requestWithdrawal, vendorOverview, vendorTransactions } from '@/server/services/withdrawals';
import { markRefundPaid, recordRefund } from '@/server/services/refunds';
import { ledgerSummary } from '@/server/services/ledgerAdmin';
import { listMine } from '@/server/services/notifications';
import { runJob } from '@/server/services/jobs';
import { loadPaymentConfig, monimeSecrets, providerName } from '@/server/payments/config';
import { writeSetting } from '@/server/services/settings';
import { MonimeProvider } from '@/server/payments/monime';
import { mockProvider as mock } from '@/server/payments/mock';
import { ProviderError, setProvider } from '@/server/payments/provider';
import * as refundsRoute from '@/app/api/admin/orders/[id]/refunds/route';
import * as summaryRoute from '@/app/api/admin/ledger/summary/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 140)}`; }
};

const ENV_KEYS = ['PAYMENT_PROVIDER'];
beforeEach(async () => { await resetAndSeed(); mock.reset(); setProvider(mock); setClock(null); });
afterEach(() => { for (const k of ENV_KEYS) delete process.env[k]; vi.unstubAllGlobals(); });

let keyN = 0;
const key = () => `b9-key-${Date.now()}-${++keyN}`;
const PHONE = '+23276123456';

/** A vendor with a live listing (price SLE 500 a bag) and a buyer. */
async function shop() {
  const vendor = await makeVendor();
  const buyer = await makeBuyer();
  const listing = await liveListing(vendor, { qty: 40, price: 50000 });
  return { vendor, buyer, storeId: vendor.storeId!, optionId: listing.options[0].id };
}
type Shop = Awaited<ReturnType<typeof shop>>;

async function place(s: Shop, qty = 2) {
  await addToCart(s.buyer.user, { optionId: s.optionId, quantity: qty });
  return checkout(s.buyer.user, { storeId: s.storeId, fulfilmentMethod: 'pickup' }, key());
}
/** Start the payment, let the buyer "pay" at the fake Monime, and come back to the app. */
async function payOrder(s: Shop, orderId: string, o: { fee?: number; amount?: number } = {}) {
  await startPayment(s.buyer.user, orderId);
  mock.completeCheckout(mock.sessionFor(orderId)!.id, { feeMinor: o.fee ?? 0, amountMinor: o.amount });
  return refreshPayment(s.buyer.user, orderId);
}
async function paidOrder(s: Shop, qty = 2, fee = 300) {
  const o = await place(s, qty);
  await payOrder(s, o.id, { fee });
  return o.id;
}
async function completedOrder(s: Shop, qty = 2, fee = 300) {
  const id = await paidOrder(s, qty, fee);
  await fulfilOrder(s.vendor.user, id);
  await confirmReceived(s.buyer.user, id);
  return id;
}
const cash = () => rawBalance(db, 'monime_cash');
const bal = (s: Shop) => vendorBalances(db, s.storeId);
async function assertBalanced() { expect((await trialBalance()).balanced).toBe(true); }
const journalCount = async () => (await db.select({ n: sql<number>`count(*)::int` }).from(ledgerJournals))[0].n;

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const sess = await adminSession(a, `10.99.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
  return { admin: await getAdminUser(sess.request('GET')), sess };
}

describe('the fee rules (pure arithmetic)', () => {
  it('our share is 1% of the vendor sale, rounded down', () => {
    expect(platformFeeMinor(100000, 100)).toBe(1000);
    expect(platformFeeMinor(99, 100)).toBe(0);
    expect(platformFeeMinor(199, 100)).toBe(1);
    expect(platformFeeMinor(12345, 100)).toBe(123);
    expect(platformFeeMinor(100000, 0)).toBe(0);
    expect(() => platformFeeMinor(10.5, 100)).toThrow();
    expect(() => platformFeeMinor(100, 10001)).toThrow();
  });

  it('the vendor gross counts a platform-funded discount but not a vendor-funded one', () => {
    expect(vendorGrossMinor(100000, 10000, 'platform')).toBe(100000);
    expect(vendorGrossMinor(100000, 10000, 'vendor')).toBe(90000);
    expect(vendorGrossMinor(100000, 0, null)).toBe(100000);
  });

  it('splits a sale: vendor net = sale - our 1% - Monime fee; the books always add up', () => {
    const a = splitSale({ paid: 100000, vendorGross: 100000, platformFee: 1000, monimeFee: 300, borneBy: 'vendor' });
    expect(a).toMatchObject({ vendorNet: 98700, platformFee: 1000, monimeFeeVendor: 300, monimeFeePlatform: 0, cashReceived: 99700, platformDiscount: 0 });
    const b = splitSale({ paid: 100000, vendorGross: 100000, platformFee: 1000, monimeFee: 300, borneBy: 'platform' });
    expect(b).toMatchObject({ vendorNet: 99000, monimeFeeVendor: 0, monimeFeePlatform: 300 });
    const c = splitSale({ paid: 90000, vendorGross: 100000, platformFee: 1000, monimeFee: 300, borneBy: 'vendor' }); // platform paid a 10000 discount
    expect(c).toMatchObject({ vendorNet: 98700, platformDiscount: 10000, cashReceived: 89700 });
    for (const s of [a, b, c]) {
      // cash in + discount cost = vendor net + our fee + the platform's share of Monime's fee + Monime's fee on the vendor... must balance
      expect(s.cashReceived + s.monimeFeePlatform + s.platformDiscount - s.vendorNet - s.platformFee).toBe(0);
    }
  });

  it('a Monime fee bigger than the vendor share never makes the vendor negative', () => {
    const s = splitSale({ paid: 200, vendorGross: 200, platformFee: 2, monimeFee: 500, borneBy: 'vendor' });
    expect(s.vendorNet).toBe(0);
    expect(s.monimeFeeVendor).toBe(198);
    expect(s.monimeFeePlatform).toBe(302);
  });

  it('refund shares never lose a unit: vendor + our fee + loss = the refund', () => {
    for (const refund of [1, 333, 50000, 100000]) {
      const r = refundShares({ refund, paid: 100000, vendorNet: 98700, platformFee: 1000 });
      expect(r.vendor + r.fee + r.loss).toBe(refund);
      expect(r.vendor).toBeGreaterThanOrEqual(0);
    }
    expect(refundShares({ refund: 100000, paid: 100000, vendorNet: 98700, platformFee: 1000 })).toEqual({ vendor: 98700, fee: 1000, loss: 300 });
  });
});

describe('the ledger keeps its own rules', () => {
  it('refuses a journal that does not balance, or has fewer than two lines, or fractions', async () => {
    await expect(db.transaction((tx) => postJournal(tx, { kind: 't', key: 'bad-1', lines: [{ account: 'monime_cash', amountMinor: 100 }, { account: 'platform_revenue', amountMinor: -99 }] }))).rejects.toThrow(/balance/);
    await expect(db.transaction((tx) => postJournal(tx, { kind: 't', key: 'bad-2', lines: [{ account: 'monime_cash', amountMinor: 100 }] }))).rejects.toThrow(/two/);
    await expect(db.transaction((tx) => postJournal(tx, { kind: 't', key: 'bad-3', lines: [{ account: 'monime_cash', amountMinor: 1.5 }, { account: 'platform_revenue', amountMinor: -1.5 }] }))).rejects.toThrow();
    expect(await journalCount()).toBe(0);
  });

  it('the database itself refuses an unbalanced journal, even if the code is bypassed', async () => {
    await expect(db.transaction(async (tx) => {
      const [j] = await tx.insert(ledgerJournals).values({ kind: 'raw', key: 'raw-1' }).returning();
      await tx.insert(ledgerEntries).values({ journalId: j.id, accountId: await accountId(tx, 'monime_cash'), amountMinor: 100 });
    })).rejects.toThrow();
    expect(await journalCount()).toBe(0);
  });

  it('journals and entries can never be changed or deleted', async () => {
    await db.transaction((tx) => postJournal(tx, { kind: 't', key: 'ok-1', lines: [{ account: 'monime_cash', amountMinor: 500 }, { account: 'platform_revenue', amountMinor: -500 }] }));
    await expect(db.update(ledgerEntries).set({ amountMinor: 1 }).where(sql`true`)).rejects.toThrow();
    await expect(db.delete(ledgerEntries).where(sql`true`)).rejects.toThrow();
    await expect(db.update(ledgerJournals).set({ memo: 'x' }).where(sql`true`)).rejects.toThrow();
    await expect(db.delete(ledgerJournals).where(sql`true`)).rejects.toThrow();
    expect(await cash()).toBe(500);
    expect(await journalCount()).toBe(1);
    expect((await db.select().from(ledgerJournals))[0].memo).toBeNull();
  });

  it('the same key posts once, even when two requests arrive together', async () => {
    const post = () => db.transaction((tx) => postJournal(tx, { kind: 't', key: 'same-1', lines: [{ account: 'monime_cash', amountMinor: 700 }, { account: 'platform_revenue', amountMinor: -700 }] }));
    const [a, b] = await Promise.all([post(), post()]);
    expect([a.created, b.created].sort()).toEqual([false, true]);
    expect(await journalCount()).toBe(1);
    expect(await cash()).toBe(700);
  });

  it('a vendor account needs a store, and other accounts must not have one', async () => {
    await expect(db.insert(ledgerAccounts).values({ kind: 'vendor_pending' })).rejects.toThrow();
    const s = await shop();
    await expect(db.insert(ledgerAccounts).values({ kind: 'monime_cash', storeId: s.storeId })).rejects.toThrow();
  });
});

describe('paying with Monime (no webhook)', () => {
  it('opens one checkout page per unpaid order; asking again returns the same page', async () => {
    const s = await shop();
    const o = await place(s);
    const a = await startPayment(s.buyer.user, o.id);
    const b = await startPayment(s.buyer.user, o.id);
    expect(a.status).toBe('pending');
    expect(a.redirectUrl).toMatch(/^https:\/\/pay\.mock\.invalid\//);
    expect(a.amountMinor).toBe(100000);
    expect(b.paymentId).toBe(a.paymentId);
    expect(mock.sessions.size).toBe(1);
    expect((await orderView(s.buyer.user, o.id)).payment?.redirectUrl).toBe(a.redirectUrl);
    expect((await orderView(s.vendor.user, o.id)).payment?.redirectUrl).toBeNull(); // the vendor never gets the buyer's payment page
  });

  it('only the buyer of an unpaid order can pay; strangers and vendors see nothing', async () => {
    const s = await shop();
    const o = await place(s);
    expect(await code(startPayment(s.vendor.user, o.id))).toBe('NOT_FOUND');
    expect(await code(startPayment((await makeBuyer()).user, o.id))).toBe('NOT_FOUND');
    expect(await code(refreshPayment(s.vendor.user, o.id))).toBe('NOT_FOUND');
  });

  it('nothing is marked paid until Monime says so; "pending" stays pending', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    const r = await refreshPayment(s.buyer.user, o.id);
    expect(r.outcome).toBe('pending');
    expect(r.order.status).toBe('pending_payment');
    expect(await journalCount()).toBe(0);
  });

  it('a paid order: the books show cash in, the vendor net as pending, and our 1%', async () => {
    const s = await shop();
    const o = await place(s); // 2 bags = SLE 1000.00 = 100000
    const r = await payOrder(s, o.id, { fee: 300 });
    expect(r.outcome).toBe('paid');
    expect(r.order.status).toBe('paid');
    expect(await cash()).toBe(99700);                                   // what really reached Monime
    expect(await rawBalance(db, 'platform_revenue')).toBe(-1000);       // credit: our 1%
    expect(await bal(s)).toEqual({ pendingMinor: 98700, availableMinor: 0 });
    await assertBalanced();
    const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(row).toMatchObject({ platformFeeMinor: 1000, vendorGrossMinor: 100000, monimeFeeMinor: 300, vendorNetMinor: 98700 });
    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    expect(p).toMatchObject({ status: 'succeeded', receivedMinor: 100000, monimeFeeMinor: 300 });
  });

  it('the vendor sees the sale, our fee, Monime fee and their net; the buyer sees none of it', async () => {
    const s = await shop();
    const o = await place(s);
    expect((await orderView(s.vendor.user, o.id)).earnings).toMatchObject({ saleMinor: 100000, platformFeeMinor: 1000, netMinor: null, settled: false });
    await payOrder(s, o.id, { fee: 300 });
    expect((await orderView(s.vendor.user, o.id)).earnings).toEqual({ saleMinor: 100000, deliveryMinor: 0, platformFeeMinor: 1000, monimeFeeMinor: 300, netMinor: 98700, settled: true });
    expect((await orderView(s.buyer.user, o.id)).earnings).toBeNull();
  });

  it('running the check again, or twice at the same time, books it once', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    mock.completeCheckout(mock.sessionFor(o.id)!.id, { feeMinor: 300 });
    const [a, b] = await Promise.all([refreshPayment(s.buyer.user, o.id), refreshPayment(s.buyer.user, o.id)]);
    expect([a.outcome, b.outcome].sort()).toEqual(['paid', 'unchanged']);
    expect((await refreshPayment(s.buyer.user, o.id)).outcome).toBe('unchanged');
    expect(await journalCount()).toBe(1);
    expect(await bal(s)).toEqual({ pendingMinor: 98700, availableMinor: 0 });
  });

  it('if the platform carries Monime fees (setting), the vendor keeps the full 99%', async () => {
    await writeSetting(db, 'monime_fee_borne_by', 'platform', null);
    const s = await shop();
    const id = await paidOrder(s, 2, 300);
    expect(await bal(s)).toEqual({ pendingMinor: 99000, availableMinor: 0 });
    expect(await rawBalance(db, 'monime_fees')).toBe(300);
    expect((await orderView(s.vendor.user, id)).earnings?.monimeFeeMinor).toBe(0);
    await assertBalanced();
  });

  it('the percentage is fixed at checkout: changing it later does not touch an order already placed', async () => {
    await writeSetting(db, 'platform_fee_bps', 200, null);
    const s = await shop();
    const o = await place(s);
    await writeSetting(db, 'platform_fee_bps', 50, null);
    await payOrder(s, o.id, { fee: 0 });
    expect((await orderView(s.vendor.user, o.id)).earnings).toMatchObject({ platformFeeMinor: 2000, netMinor: 98000 });
  });

  it('a platform-funded discount lowers what the buyer pays, not what the vendor earns', async () => {
    const s = await shop();
    const o = await place(s);
    await db.update(orders).set({ discountMinor: 10000, totalMinor: 90000, discountFundedBy: 'platform', vendorGrossMinor: 100000, platformFeeMinor: 1000 }).where(eq(orders.id, o.id));
    await payOrder(s, o.id, { fee: 300 });
    expect(await bal(s)).toEqual({ pendingMinor: 98700, availableMinor: 0 });
    expect(await rawBalance(db, 'platform_discount_cost')).toBe(10000);
    expect(await cash()).toBe(89700);
    await assertBalanced();
  });

  it('a wrong amount is never marked paid: it is flagged and the money waits as unallocated (RF-32)', async () => {
    const s = await shop();
    const o = await place(s);
    const r = await payOrder(s, o.id, { amount: 1 });
    expect(r.outcome).toBe('mismatch');
    expect(r.order.status).toBe('pending_payment');
    expect((await db.select().from(payments).where(eq(payments.orderId, o.id)))[0].status).toBe('mismatch');
    expect(await rawBalance(db, 'unallocated_funds')).toBe(-1);
    expect(await bal(s)).toEqual({ pendingMinor: 0, availableMinor: 0 });
    await assertBalanced();
  });

  it('a payment after the 15 minute hold ran out is not accepted as a sale; it waits for an admin (RF-31)', async () => {
    setClock('2026-10-01T10:00:00Z');
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    advanceClock(16 * 60_000);
    await runJob('expire-holds'); // the order closes and the stock goes back
    mock.completeCheckout(mock.sessionFor(o.id)!.id, { feeMinor: 300 });
    const r = await refreshPayment(s.buyer.user, o.id);
    expect(r.outcome).toBe('needs_review');
    expect(r.order.status).toBe('expired');
    expect(await rawBalance(db, 'unallocated_funds')).toBe(-99700);
    expect(await bal(s)).toEqual({ pendingMinor: 0, availableMinor: 0 });
    expect((await ledgerSummary()).paymentsNeedingReview).toHaveLength(1);
    await assertBalanced();
  });

  it('a cancelled or expired checkout can be started again with a fresh page', async () => {
    const s = await shop();
    const o = await place(s);
    const first = await startPayment(s.buyer.user, o.id);
    mock.setCheckoutStatus(mock.sessionFor(o.id)!.id, 'cancelled');
    expect((await refreshPayment(s.buyer.user, o.id)).outcome).toBe('cancelled');
    const second = await startPayment(s.buyer.user, o.id);
    expect(second.paymentId).not.toBe(first.paymentId);
    expect(mock.sessions.size).toBe(2);
    expect(await db.select().from(payments).where(eq(payments.orderId, o.id))).toHaveLength(2);
  });

  it('if Monime is down when starting, nothing breaks: say so, and the retry makes one payment, not two', async () => {
    const s = await shop();
    const o = await place(s);
    mock.failNextCheckoutCreate = 'unavailable';
    expect(await code(startPayment(s.buyer.user, o.id))).toBe('PAYMENT_UNAVAILABLE');
    const ok = await startPayment(s.buyer.user, o.id);
    expect(ok.status).toBe('pending');
    expect(await db.select().from(payments).where(eq(payments.orderId, o.id))).toHaveLength(1);
  });

  it('the job finds a payment even if the buyer never came back to the app', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    mock.completeCheckout(mock.sessionFor(o.id)!.id, { feeMinor: 300 });
    const run = await runJob('payment-reconcile');
    expect(run).toMatchObject({ status: 'ok', rows: 1 });
    expect((await orderView(s.buyer.user, o.id)).status).toBe('paid');
    expect((await runJob('payment-reconcile')).rows).toBe(0);
  });

  it('when Monime cannot be read at all, the order waits instead of failing', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    const pay = (await db.select().from(payments).where(eq(payments.orderId, o.id)))[0];
    mock.completeCheckout(mock.sessionFor(o.id)!.id);
    vi.spyOn(mock, 'getCheckout').mockRejectedValueOnce(new ProviderError('unavailable', 'down'));
    expect(await checkPayment(pay.id)).toBe('pending');
    expect((await orderView(s.buyer.user, o.id)).status).toBe('pending_payment');
  });

  it('if the token cannot read payments, the order is still paid and the fee is shown as unknown', async () => {
    mock.paymentsReadable = false;
    const s = await shop();
    const id = await paidOrder(s, 2, 300);
    expect((await orderView(s.buyer.user, id)).status).toBe('paid');
    expect((await db.select().from(payments).where(eq(payments.orderId, id)))[0].monimeFeeMinor).toBeNull();
    expect((await ledgerSummary()).paymentsWithUnknownFee).toBe(1);
    expect(await bal(s)).toEqual({ pendingMinor: 99000, availableMinor: 0 }); // fee counted as 0
  });
});

describe('the vendor balance and statement', () => {
  it('money is pending until the order is completed, then available; nothing is lost', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    expect(await vendorOverview(s.vendor.user)).toMatchObject({ pendingMinor: 98700, availableMinor: 0, withdrawnMinor: 0 });
    await fulfilOrder(s.vendor.user, id);
    expect((await vendorOverview(s.vendor.user)).availableMinor).toBe(0); // handed over is not yet confirmed
    await confirmReceived(s.buyer.user, id);
    expect(await vendorOverview(s.vendor.user)).toMatchObject({ pendingMinor: 0, availableMinor: 98700 });
    await confirmReceived(s.buyer.user, id).catch(() => null);
    expect((await vendorOverview(s.vendor.user)).availableMinor).toBe(98700); // never released twice
    await assertBalanced();
  });

  it('the overview adds up the lifetime numbers and states the fee rules', async () => {
    const s = await shop();
    await completedOrder(s, 2, 300);
    await completedOrder(s, 1, 100); // 50000: fee 500, Monime 100, net 49400
    const o = await vendorOverview(s.vendor.user);
    expect(o.lifetime).toMatchObject({ paidOrders: 2, salesMinor: 150000, platformFeesMinor: 1500, monimeFeesMinor: 400, netEarnedMinor: 148100 });
    expect(o.availableMinor).toBe(148100);
    expect(o.fees).toMatchObject({ platformFeePercent: 1, monimeFeeBorneBy: 'vendor' });
  });

  it('the statement lists every movement newest first with the balances after it', async () => {
    const s = await shop();
    await completedOrder(s);
    await requestWithdrawal(s.vendor.user, { amountMinor: 50000, providerId: 'm17', phoneNumber: PHONE }, key());
    const rows = await vendorTransactions(s.vendor.user);
    expect(rows.map((r) => r.type)).toEqual(['wd_req', 'release', 'sale']);
    expect(rows[2]).toMatchObject({ pendingChangeMinor: 98700, availableChangeMinor: 0, pendingAfterMinor: 98700, availableAfterMinor: 0 });
    expect(rows[1]).toMatchObject({ pendingChangeMinor: -98700, availableChangeMinor: 98700, pendingAfterMinor: 0, availableAfterMinor: 98700 });
    expect(rows[0]).toMatchObject({ availableChangeMinor: -50000, availableAfterMinor: 48700 });
    const older = await vendorTransactions(s.vendor.user, { beforeSeq: rows[0].seq });
    expect(older.map((r) => r.type)).toEqual(['release', 'sale']);
  });

  it('a vendor sees only their own money; a buyer has no vendor money at all', async () => {
    const a = await shop(); const b = await shop();
    await completedOrder(a);
    expect((await vendorOverview(b.vendor.user)).availableMinor).toBe(0);
    expect(await vendorTransactions(b.vendor.user)).toEqual([]);
    expect(await code(vendorOverview(a.buyer.user))).toBe('FORBIDDEN');
  });
});

describe('withdrawing to mobile money', () => {
  async function richVendor() { const s = await shop(); await completedOrder(s); return s; } // available 98700
  const ask = (s: Shop, amountMinor: number, k = key(), extra: Record<string, unknown> = {}) =>
    requestWithdrawal(s.vendor.user, { amountMinor, providerId: 'm17', phoneNumber: PHONE, ...extra }, k);

  it('takes the money out of the balance at once, pays through Monime, and books the fee when it finishes', async () => {
    const s = await richVendor();
    const w = await ask(s, 50000);
    expect(w).toMatchObject({ status: 'processing', amountMinor: 50000, phone: '+232*****456' });
    expect((await bal(s)).availableMinor).toBe(48700);
    expect([...mock.payouts.values()][0].input).toMatchObject({ amountMinor: 50000, providerId: 'm17', phoneNumber: PHONE, currency: 'SLE' });
    expect((await vendorOverview(s.vendor.user)).inProgressMinor).toBe(50000);

    mock.setPayoutStatus([...mock.payouts.keys()][0], 'completed', { feeMinor: 200 });
    expect(await runJob('payout-reconcile')).toMatchObject({ status: 'ok', rows: 1 });
    expect((await listWithdrawals(s.vendor.user))[0]).toMatchObject({ status: 'completed', feeMinor: 200 });
    expect((await bal(s)).availableMinor).toBe(98700 - 50000 - 200); // the vendor also pays Monime's payout fee
    expect(await cash()).toBe(99700 - 50000 - 200);
    expect(await rawBalance(db, 'payouts_in_transit')).toBe(0);
    expect(await vendorOverview(s.vendor.user)).toMatchObject({ withdrawnMinor: 50000, inProgressMinor: 0 });
    expect((await listMine(s.vendor.userId)).map((n) => n.type)).toContain('withdrawal_completed');
    await assertBalanced();
    expect((await runJob('payout-reconcile')).rows).toBe(0); // nothing is booked twice
  });

  it('if Monime takes its payout fee inside the amount, the vendor is not charged twice (setting)', async () => {
    await writeSetting(db, 'payout_fee_mode', 'inclusive', null);
    const s = await richVendor();
    await ask(s, 50000);
    mock.setPayoutStatus([...mock.payouts.keys()][0], 'completed', { feeMinor: 200 });
    await runJob('payout-reconcile');
    expect((await bal(s)).availableMinor).toBe(48700);
    expect((await listWithdrawals(s.vendor.user))[0].feeMinor).toBe(200);
    expect(await cash()).toBe(99700 - 50000);
  });

  it('a failed payout gives the money back and tells the vendor', async () => {
    const s = await richVendor();
    await ask(s, 50000);
    mock.setPayoutStatus([...mock.payouts.keys()][0], 'failed', { failureCode: 'provider_account_missing' });
    await runJob('payout-reconcile');
    expect((await bal(s)).availableMinor).toBe(98700);
    expect((await listWithdrawals(s.vendor.user))[0]).toMatchObject({ status: 'failed' });
    expect((await listMine(s.vendor.userId)).map((n) => n.type)).toContain('withdrawal_failed');
    expect(await cash()).toBe(99700);
    await assertBalanced();
  });

  it('if Monime refuses the payout, the money is back at once', async () => {
    const s = await richVendor();
    mock.failNextPayoutCreate = 'rejected';
    const w = await ask(s, 50000);
    expect(w.status).toBe('failed');
    expect((await bal(s)).availableMinor).toBe(98700);
    await assertBalanced();
  });

  it('if Monime is unreachable, the request waits and the job sends it later, once', async () => {
    const s = await richVendor();
    mock.failNextPayoutCreate = 'unavailable';
    const w = await ask(s, 50000);
    expect(w.status).toBe('requested');
    expect((await bal(s)).availableMinor).toBe(48700); // reserved
    await runJob('payout-reconcile');
    expect((await listWithdrawals(s.vendor.user))[0].status).toBe('processing');
    await runJob('payout-reconcile');
    expect(mock.payouts.size).toBe(1); // never paid twice
  });

  it('cannot spend more than is available, even with two requests at the same moment', async () => {
    const s = await richVendor(); // 98700
    expect(await code(ask(s, 98701))).toBe('INSUFFICIENT_BALANCE');
    const results = await Promise.allSettled([ask(s, 60000), ask(s, 60000)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await bal(s)).availableMinor).toBe(38700);
    expect(mock.payouts.size).toBe(1);
  });

  it('a safety reserve for Monime fees can be kept back (setting)', async () => {
    await writeSetting(db, 'payout_fee_reserve_minor', 1000, null);
    const s = await richVendor();
    expect(await code(ask(s, 98000))).toBe('INSUFFICIENT_BALANCE');
    expect((await ask(s, 97700)).status).toBe('processing');
  });

  it('the same Idempotency-Key never withdraws twice', async () => {
    const s = await richVendor();
    const k = key();
    const a = await ask(s, 30000, k);
    const b = await ask(s, 30000, k);
    expect(b.id).toBe(a.id);
    expect(await code(ask(s, 40000, k))).toBe('IDEMPOTENCY_MISMATCH');
    expect(await db.select().from(payoutRequests)).toHaveLength(1);
    expect((await bal(s)).availableMinor).toBe(68700);
  });

  it('checks the amount, the network and the phone number', async () => {
    const s = await richVendor();
    expect(await code(ask(s, 999))).toBe('VALIDATION_ERROR');                              // below the smallest withdrawal
    await expect(ask(s, 5000, key(), { providerId: 'm99' })).rejects.toThrow();
    await expect(ask(s, 5000, key(), { phoneNumber: 'abc' })).rejects.toThrow();
    await expect(ask(s, 5000, key(), { amountMinor: 50.5 })).rejects.toThrow();
    expect(await code(requestWithdrawal(s.vendor.user, { amountMinor: 5000, providerId: 'm17', phoneNumber: PHONE }, null))).toBe('VALIDATION_ERROR');
    expect((await ask(s, 5000, key(), { phoneNumber: '+232 76 123-456' })).phone).toBe('+232*****456'); // spaces and dashes are tidied
  });

  it('only an active vendor can withdraw; buyers cannot', async () => {
    const s = await richVendor();
    expect(await code(requestWithdrawal(s.buyer.user, { amountMinor: 5000, providerId: 'm17', phoneNumber: PHONE }, key()))).toBe('FORBIDDEN');
    await db.update(stores).set({ status: 'suspended' }).where(eq(stores.id, s.storeId));
    expect(await code(ask(s, 5000))).toBe('FORBIDDEN');
  });

  it('a vendor sees only their own withdrawals', async () => {
    const a = await richVendor(); const b = await shop();
    await ask(a, 5000);
    expect(await listWithdrawals(b.vendor.user)).toEqual([]);
    expect(await listWithdrawals(a.vendor.user)).toHaveLength(1);
  });
});

describe('refunds are recorded by an admin, then paid by hand', () => {
  const meta1 = meta('10.88.0.1');

  it('a full refund before completion returns the vendor share, books the Monime fee as our loss, and ends in "refunded"', async () => {
    const s = await shop();
    const id = await paidOrder(s, 2, 300); // pending 98700, revenue 1000, cash 99700
    const { admin } = await adminWith(['orders.manage']);
    const r = await recordRefund(admin, id, { amountMinor: 100000, reason: 'Buyer never received the produce' }, meta1);
    expect(r.shares).toEqual({ vendor: 98700, fee: 1000, loss: 300 });
    expect(r.full).toBe(true);
    expect(await bal(s)).toEqual({ pendingMinor: 0, availableMinor: 0 });
    expect(await rawBalance(db, 'platform_revenue')).toBe(0);
    expect(await rawBalance(db, 'refund_loss')).toBe(300);
    expect((await ledgerSummary()).refundsPayableMinor).toBe(100000);
    expect((await orderView(s.buyer.user, id)).status).toBe('refund_pending');
    expect(await code(fulfilOrder(s.vendor.user, id))).toBe('NOT_PAID'); // the vendor cannot carry on with a refunded order
    await assertBalanced();

    await markRefundPaid(admin, r.refund.id, { reference: 'Monime dashboard transfer 7781' }, meta1);
    expect((await orderView(s.buyer.user, id)).status).toBe('refunded');
    expect((await ledgerSummary()).refundsPayableMinor).toBe(0);
    expect(await cash()).toBe(99700 - 100000); // the platform covered the Monime fee it could not recover
    expect(await code(markRefundPaid(admin, r.refund.id, { reference: 'again again' }, meta1))).toBe('ALREADY_PAID');
    await assertBalanced();
    const actions = (await db.select().from(adminAuditLog)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['order.refund_record', 'order.refund_paid']));
    const notes = (await listMine(s.buyer.userId)).map((n) => n.type);
    expect(notes).toEqual(expect.arrayContaining(['refund_recorded', 'refund_paid']));
  });

  it('a partial refund after completion takes its share from the available balance and leaves the order completed', async () => {
    const s = await shop();
    const id = await completedOrder(s, 2, 300); // available 98700
    const { admin } = await adminWith(['orders.manage']);
    const r = await recordRefund(admin, id, { amountMinor: 50000, reason: 'Half of the tomatoes were spoiled' }, meta1);
    expect(r.shares).toEqual({ vendor: 49350, fee: 500, loss: 150 });
    expect(r.full).toBe(false);
    expect((await bal(s)).availableMinor).toBe(98700 - 49350);
    expect((await orderView(s.buyer.user, id)).status).toBe('completed');
    await assertBalanced();
  });

  it('never refunds more than was paid, in total, and only paid orders', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    const { admin } = await adminWith(['orders.manage']);
    await recordRefund(admin, id, { amountMinor: 60000, reason: 'First part of the refund' }, meta1);
    expect(await code(recordRefund(admin, id, { amountMinor: 40001, reason: 'Too much in total' }, meta1))).toBe('VALIDATION_ERROR');
    await recordRefund(admin, id, { amountMinor: 40000, reason: 'The rest of the refund' }, meta1);
    expect(await code(recordRefund(admin, id, { amountMinor: 1, reason: 'One more unit' }, meta1))).toBe('VALIDATION_ERROR');
    const unpaid = await place(await shop());
    expect(await code(recordRefund(admin, unpaid.id, { amountMinor: 100, reason: 'There is nothing to refund' }, meta1))).toBe('NOT_REFUNDABLE');
    await expect(recordRefund(admin, id, { amountMinor: 100, reason: 'no' }, meta1)).rejects.toThrow(); // a reason is needed
    expect(await db.select().from(refundRecords)).toHaveLength(2);
    await assertBalanced();
  });

  it('needs the orders.manage permission', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    const { sess } = await adminWith(['promos.manage']);
    const denied = await refundsRoute.POST(sess.request('POST', { amountMinor: 100, reason: 'Not allowed to do this' }), { params: Promise.resolve({ id }) });
    expect(denied.status).toBe(403);
    expect(await db.select().from(refundRecords)).toHaveLength(0);
    const { sess: ok } = await adminWith(['orders.manage']);
    const done = await refundsRoute.POST(ok.request('POST', { amountMinor: 100, reason: 'Allowed to do this' }), { params: Promise.resolve({ id }) });
    expect(done.status).toBe(201);
  });
});

describe('what an admin can trust', () => {
  it('the summary shows who is owed what and that the books balance', async () => {
    const s = await shop();
    await completedOrder(s, 2, 300);
    await paidOrder(s, 1, 100); // pending 49400
    await requestWithdrawal(s.vendor.user, { amountMinor: 10000, providerId: 'm17', phoneNumber: PHONE }, key());
    const x = await ledgerSummary();
    expect(x).toMatchObject({
      balanced: true, trialTotalMinor: 0,
      owedToVendorsAvailableMinor: 98700 - 10000, owedToVendorsPendingMinor: 49400, withdrawalsInTransitMinor: 10000,
      platformRevenueMinor: 1500, cashInMonimeMinor: 99700 + 49900,
    });
    // the cash in Monime is exactly what vendors are owed (all three buckets) plus what we earned: nothing unexplained
    expect(x.cashInMonimeMinor).toBe(x.owedToVendorsAvailableMinor + x.owedToVendorsPendingMinor + x.withdrawalsInTransitMinor + x.platformRevenueMinor);
  });

  it('the cash check compares our books with the real Monime balance, and turns red on a difference', async () => {
    const s = await shop();
    await paidOrder(s, 2, 300); // our cash 99700
    mock.balance = 99700;
    expect((await ledgerSummary({ compare: true })).cashCheck).toMatchObject({ matches: true, differenceMinor: 0 });
    expect((await runJob('ledger-check')).status).toBe('ok');
    mock.balance = 90000;
    expect((await ledgerSummary({ compare: true })).cashCheck).toMatchObject({ matches: false, differenceMinor: -9700 });
    const red = await runJob('ledger-check');
    expect(red.status).toBe('error');
    expect(red.message).toMatch(/differs/);
    mock.balance = null; // the tokens cannot read the balance: unknown, not an alarm
    expect((await ledgerSummary({ compare: true })).cashCheck).toMatchObject({ matches: null });
    expect((await runJob('ledger-check')).status).toBe('ok');
  });

  it('money Monime already took for a payout in progress is not a false alarm', async () => {
    const s = await shop();
    await completedOrder(s, 2, 300);
    await requestWithdrawal(s.vendor.user, { amountMinor: 20000, providerId: 'm17', phoneNumber: PHONE }, key());
    mock.balance = 99700 - 20000; // Monime already deducted it
    expect((await runJob('ledger-check')).status).toBe('ok');
  });

  it('only admins with orders.manage can see the ledger summary', async () => {
    const { sess: no } = await adminWith(['promos.manage']);
    expect((await summaryRoute.GET(no.request('GET'))).status).toBe(403);
    const { sess } = await adminWith(['orders.manage']);
    const res = await summaryRoute.GET(sess.request('GET'));
    expect(res.status).toBe(200);
    expect((await res.json()).summary.balanced).toBe(true);
    expect((await summaryRoute.GET(new Request('http://x/y'))).status).toBe(401);
  });

  it('the three new jobs are registered and run cleanly on an empty system', async () => {
    for (const name of ['payment-reconcile', 'payout-reconcile', 'ledger-check']) expect((await runJob(name)).status).toBe('ok');
    void loadAuthUser; void createUser; void accountId; void and; void advanceClock;
  });
});

describe('settings and the two Monime tokens', () => {
  const SECRETS = ['MONIME_CHECKOUT_TOKEN', 'MONIME_PAYOUT_TOKEN', 'MONIME_SPACE_ID', 'MONIME_PAYMENT_VIEW_TOKEN', 'MONIME_ACCOUNT_VIEW_TOKEN', 'MONIME_TOKEN', 'MONIME_WALLET_TOKEN', 'MONIME_MAIN_ACCOUNT_ID'];
  afterEach(() => { for (const k of SECRETS) delete process.env[k]; });

  it('defaults with an empty settings table: 1% for us, the vendor carries Monime fees, the fake provider', async () => {
    expect(await loadPaymentConfig()).toEqual({
      platformFeeBps: 100, monimeFeeBorneBy: 'vendor', payoutFeeMode: 'on_top', minWithdrawalMinor: 1000, payoutFeeReserveMinor: 0, platformPayout: null,
    });
    expect(providerName()).toBe('mock');
  });

  it('only a known provider name is accepted', () => {
    process.env.PAYMENT_PROVIDER = 'stripe';
    expect(() => providerName()).toThrow(/PAYMENT_PROVIDER/);
  });

  it('a checkout token and a payout token must exist, or one MONIME_TOKEN covers both', () => {
    expect(() => monimeSecrets()).toThrow(/CHECKOUT/);
    process.env.MONIME_CHECKOUT_TOKEN = 'mon_live_a';
    expect(() => monimeSecrets()).toThrow(/PAYOUT/);
    process.env.MONIME_PAYOUT_TOKEN = 'mon_live_a';
    process.env.MONIME_SPACE_ID = 'spc-123';
    expect(monimeSecrets()).toMatchObject({ checkoutToken: 'mon_live_a', payoutToken: 'mon_live_a' }); // one value for both is fine now
    delete process.env.MONIME_CHECKOUT_TOKEN; delete process.env.MONIME_PAYOUT_TOKEN;
    process.env.MONIME_TOKEN = 'mon_live_all';
    expect(monimeSecrets()).toMatchObject({ checkoutToken: 'mon_live_all', payoutToken: 'mon_live_all', walletToken: 'mon_live_all', paymentViewToken: 'mon_live_all' });
    delete process.env.MONIME_TOKEN;
    process.env.MONIME_CHECKOUT_TOKEN = 'mon_live_a';
    process.env.MONIME_PAYOUT_TOKEN = 'mon_test_b';
    process.env.MONIME_SPACE_ID = 'oops';
    expect(() => monimeSecrets()).toThrow(/spc-/);
    process.env.MONIME_SPACE_ID = 'spc-123';
    expect(monimeSecrets()).toMatchObject({ checkoutToken: 'mon_live_a', payoutToken: 'mon_test_b', spaceId: 'spc-123', paymentViewToken: null });
  });
});

describe('the Monime client sends what the docs say, with the right token for each job', () => {
  const secrets = { checkoutToken: 'mon_live_CHECKOUT', payoutToken: 'mon_test_PAYOUT', spaceId: 'spc-abc', paymentViewToken: null, accountViewToken: null, walletToken: null, transferToken: null, mainAccountId: null };
  function fakeFetch(answers: Array<{ status?: number; body: unknown }>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const a = answers.shift() ?? { body: {} };
      return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
    }));
    return calls;
  }
  const headersOf = (c: { init: RequestInit }) => c.init.headers as Record<string, string>;

  it('a checkout uses the Checkout Session token, the space id, an idempotency key, and whole minor units', async () => {
    const calls = fakeFetch([{ body: { success: true, result: { id: 'cs-1', redirectUrl: 'https://pay.example/cs-1', orderNumber: 'ON-1', expireTime: '2026-10-01T12:00:00Z' } } }]);
    const s = await new MonimeProvider(secrets).createCheckout({ paymentId: 'pay-uuid', orderId: 'order-uuid', amountMinor: 100000, currency: 'SLE', name: 'AgriTrade order abc', successUrl: 'https://app/ok', cancelUrl: 'https://app/no' });
    expect(s).toMatchObject({ sessionId: 'cs-1', redirectUrl: 'https://pay.example/cs-1', orderNumber: 'ON-1' });
    expect(calls[0].url).toBe('https://api.monime.io/v1/checkout-sessions');
    expect(calls[0].init.method).toBe('POST');
    expect(headersOf(calls[0])).toMatchObject({ Authorization: 'Bearer mon_live_CHECKOUT', 'Monime-Space-Id': 'spc-abc', 'Idempotency-Key': 'pay-uuid' });
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.lineItems).toEqual([{ type: 'custom', name: 'AgriTrade order abc', price: { currency: 'SLE', value: 100000 }, quantity: 1 }]);
    expect(body.reference).toBe('order-uuid');
  });

  it('a payout uses the Payout token and a mobile money destination', async () => {
    const calls = fakeFetch([{ body: { success: true, result: { id: 'po-1', status: 'pending', fees: [] } } }]);
    const p = await new MonimeProvider(secrets).createPayout({ payoutRequestId: 'req-uuid', amountMinor: 50000, currency: 'SLE', providerId: 'm17', phoneNumber: PHONE });
    expect(p).toMatchObject({ payoutId: 'po-1', status: 'pending' });
    expect(calls[0].url).toBe('https://api.monime.io/v1/payouts');
    expect(headersOf(calls[0])).toMatchObject({ Authorization: 'Bearer mon_test_PAYOUT', 'Idempotency-Key': 'req-uuid' });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ amount: { currency: 'SLE', value: 50000 }, destination: { type: 'momo', providerId: 'm17', phoneNumber: PHONE } });
  });

  it('reads a finished payment and adds up its fees; reads a payout fee list', async () => {
    fakeFetch([
      { body: { result: [{ id: 'pay-1', status: 'completed', amount: { currency: 'SLE', value: 100000 }, fees: [{ code: 'a', amount: { currency: 'SLE', value: 200 } }, { code: 'b', amount: { currency: 'SLE', value: 100 } }] }] } },
      { body: { result: { id: 'po-1', status: 'completed', fees: [{ code: 'f', amount: { currency: 'SLE', value: 150 } }] } } },
      { body: { result: { id: 'po-2', status: 'failed', fees: [], failureDetail: { code: 'fund_insufficient', message: 'No money' } } } },
    ]);
    const m = new MonimeProvider(secrets);
    expect(await m.findPayment('ON-1')).toEqual({ id: 'pay-1', status: 'completed', amountMinor: 100000, currency: 'SLE', feesMinor: 300 });
    expect(await m.getPayout('po-1')).toMatchObject({ status: 'completed', feesMinor: 150 });
    expect(await m.getPayout('po-2')).toMatchObject({ status: 'failed', failureCode: 'fund_insufficient' });
  });

  it('maps problems to clear kinds and never puts a token in a message', async () => {
    fakeFetch([{ status: 403, body: { error: { message: 'Test mode is not supported for this endpoint' } } }, { status: 503, body: {} }, { status: 400, body: { messages: ['bad'] } }]);
    const m = new MonimeProvider(secrets);
    const e1 = await m.getCheckout('x').catch((e) => e);
    expect(e1).toBeInstanceOf(ProviderError); expect(e1.kind).toBe('forbidden'); expect(e1.message).toMatch(/Test mode/);
    expect((await m.getCheckout('x').catch((e) => e)).kind).toBe('unavailable');
    expect((await m.getCheckout('x').catch((e) => e)).kind).toBe('rejected');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('socket hang up mon_live_CHECKOUT'); }));
    const e4 = await m.getCheckout('x').catch((e) => e);
    expect(e4.kind).toBe('unavailable');
    expect(JSON.stringify([e1.message, e4.message])).not.toContain('mon_live_CHECKOUT');
  });

  it('reads the Monime balance only when the account viewing token is set', async () => {
    expect(await new MonimeProvider(secrets).getBalance()).toBeNull();
    fakeFetch([{ body: { result: [{ id: 'fa-1', currency: 'SLE', balance: { available: { currency: 'SLE', value: 12345 } } }, { id: 'fa-2', currency: 'USD', balance: { available: { currency: 'USD', value: 999 } } }] } }]);
    expect(await new MonimeProvider({ ...secrets, accountViewToken: 'mon_live_VIEW' }).getBalance()).toBe(12345);
  });

  it('the payment records and the vendor lookups stay private to their owner', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    const [row] = await db.select().from(payments).where(eq(payments.orderId, id));
    expect(JSON.stringify(await orderView(s.vendor.user, id))).not.toContain(row.providerSessionId ?? 'no-session');
  });
});
