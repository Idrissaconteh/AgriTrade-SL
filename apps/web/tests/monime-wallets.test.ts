// Per-vendor Monime wallets: one space, one financial account per store. Money in settles into the store's wallet, the platform's share
// moves to the main account, a withdrawal is paid from the wallet. The internal ledger stays the record of truth.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { createHmac } from 'node:crypto';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, meta } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { orders, payments, payoutRequests, stores, walletTransfers } from '@/server/db/schema';
import { getAdminUser } from '@/server/auth/guards';
import { addToCart } from '@/server/services/cart';
import { checkout } from '@/server/services/orders';
import { checkPayment, startPayment, refreshPayment } from '@/server/services/payments';
import { approveVendor } from '@/server/services/vendors';
import { requestWithdrawal } from '@/server/services/withdrawals';
import { ensureWallet, walletReport } from '@/server/services/wallets';
import { runJob } from '@/server/services/jobs';
import { MonimeProvider } from '@/server/payments/monime';
import { mockProvider as mock } from '@/server/payments/mock';
import { setProvider } from '@/server/payments/provider';
import { fulfilOrder, confirmReceived } from '@/server/services/orders';
import * as webhook from '@/app/api/webhooks/monime/route';

beforeEach(async () => { await resetAndSeed(); mock.reset(); setProvider(mock); });
afterEach(() => { vi.unstubAllGlobals(); delete process.env.MONIME_WEBHOOK_SECRET; });

let keyN = 0;
const key = () => `wallet-key-${Date.now()}-${++keyN}`;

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
async function pay(s: Shop, orderId: string, fee = 300) {
  await startPayment(s.buyer.user, orderId);
  mock.completeCheckout(mock.sessionFor(orderId)!.id, { feeMinor: fee });
  return refreshPayment(s.buyer.user, orderId);
}
const transferOf = async (orderId: string) => (await db.select().from(walletTransfers).where(eq(walletTransfers.orderId, orderId)))[0];

describe('making wallets', () => {
  it('approving a vendor makes their own wallet, once', async () => {
    const v = await makeVendor({ approved: false });
    const a = await createAdminUser({ permissions: ['vendors.review'] });
    const sess = await adminSession(a, '10.77.1.1');
    const admin = await getAdminUser(sess.request('GET'));
    await approveVendor(admin, v.profileId, meta());
    const [s] = await db.select().from(stores).where(eq(stores.id, v.storeId!));
    expect(s.monimeAccountId).toMatch(/^fac-mock-/);
    expect(await ensureWallet(v.storeId!)).toBe(s.monimeAccountId); // again: same wallet, no second one
    expect(mock.calls.createWallet).toBe(1);
  });

  it('two different stores get two different wallets', async () => {
    const a = await makeVendor(); const b = await makeVendor();
    expect(await ensureWallet(a.storeId!)).not.toBe(await ensureWallet(b.storeId!));
  });

  it('if Monime is down at approval, the wallet-sync job makes it later', async () => {
    const v = await makeVendor();
    mock.failNextWalletCreate = true;
    expect(await ensureWallet(v.storeId!)).toBeNull();
    expect((await runJob('wallet-sync')).status).toBe('ok');
    const [s] = await db.select().from(stores).where(eq(stores.id, v.storeId!));
    expect(s.monimeAccountId).toMatch(/^fac-mock-/);
  });

  it('with wallets off nothing is made and every payment goes to the main account', async () => {
    mock.walletsEnabled = false;
    const s = await shop();
    expect(await ensureWallet(s.storeId)).toBeNull();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    expect(mock.sessionFor(o.id)!.input.financialAccountId ?? null).toBeNull();
    expect(mock.calls.createWallet).toBe(0);
  });
});

describe('money in settles into the vendor wallet', () => {
  it('the checkout carries the store wallet, and it is kept on the payment', async () => {
    const s = await shop();
    const wallet = (await ensureWallet(s.storeId))!;
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    expect(mock.sessionFor(o.id)!.input.financialAccountId).toBe(wallet);
    const [p] = await db.select().from(payments).where(eq(payments.orderId, o.id));
    expect(p.financialAccountId).toBe(wallet);
  });

  it('a store without a wallet yet is paid into the main account and nothing is swept', async () => {
    const s = await shop();
    const o = await place(s);
    await pay(s, o.id);
    expect(mock.sessionFor(o.id)!.input.financialAccountId ?? null).toBeNull();
    expect(await transferOf(o.id)).toBeUndefined();
  });

  it('after payment the platform share moves from the wallet to the main account, once', async () => {
    const s = await shop();
    const wallet = (await ensureWallet(s.storeId))!;
    const o = await place(s);
    await pay(s, o.id, 300);
    const [order] = await db.select().from(orders).where(eq(orders.id, o.id));
    const t = await transferOf(o.id);
    // the wallet keeps exactly what the vendor earned; the rest is ours
    expect(t.direction).toBe('to_platform');
    expect(t.amountMinor).toBe(order.totalMinor - 300 - order.vendorNetMinor!);
    expect(t.status).toBe('processing');
    const sent = [...mock.transfers.values()][0].input;
    expect(sent).toMatchObject({ fromAccountId: wallet, toAccountId: 'fac-mock-main', amountMinor: t.amountMinor, transferId: t.id });

    await checkPayment((await db.select().from(payments).where(eq(payments.orderId, o.id)))[0].id); // checking again changes nothing
    expect(mock.calls.createTransfer).toBe(1);

    mock.setTransferStatus(t.providerTransferId!, 'completed');
    await runJob('wallet-sync');
    expect((await transferOf(o.id)).status).toBe('completed');
  });

  it('a transfer that could not be sent now is sent by the job, never twice', async () => {
    const s = await shop();
    await ensureWallet(s.storeId);
    const o = await place(s);
    mock.failNextTransferCreate = 'unavailable';
    await pay(s, o.id);
    expect((await transferOf(o.id)).status).toBe('requested');
    await runJob('wallet-sync');
    expect((await transferOf(o.id)).status).toBe('processing');
    await runJob('wallet-sync');
    expect(mock.transfers.size).toBe(1);
  });

  it('a transfer Monime refuses is marked failed and shows on the admin report', async () => {
    const s = await shop();
    await ensureWallet(s.storeId);
    const o = await place(s);
    mock.failNextTransferCreate = 'rejected';
    await pay(s, o.id);
    expect((await transferOf(o.id)).status).toBe('failed');
    expect((await walletReport()).failedTransfers).toBe(1);
  });

  it('when the platform funded a discount, the main account tops the wallet up instead', async () => {
    const s = await shop();
    await ensureWallet(s.storeId);
    const o = await place(s);
    await db.update(orders).set({ discountMinor: 5000, discountFundedBy: 'platform', totalMinor: 95000, subtotalMinor: 100000 }).where(eq(orders.id, o.id));
    await db.update(payments).set({ amountMinor: 95000 }).where(eq(payments.orderId, o.id));
    await pay(s, o.id, 0);
    const t = await transferOf(o.id);
    expect(t.direction).toBe('to_vendor'); // cash 95000 is less than the vendor's net 99000 - 1000 fee... the platform tops up
    expect(t.amountMinor).toBeGreaterThan(0);
  });
});

describe('withdrawals come out of the vendor wallet', () => {
  async function earned(s: Shop) {
    const o = await place(s, 4);
    await pay(s, o.id, 0);
    await fulfilOrder(s.vendor.user, o.id);
    await confirmReceived(s.buyer.user, o.id);
  }

  it('is paid from the wallet when it holds enough', async () => {
    const s = await shop();
    const wallet = (await ensureWallet(s.storeId))!;
    await earned(s);
    mock.walletBalances.set(wallet, 10_000_000);
    const w = await requestWithdrawal(s.vendor.user, { amountMinor: 50000, providerId: 'm17', phoneNumber: '+23276123456' }, key());
    expect(w.status).toBe('processing');
    expect([...mock.payouts.values()][0].input.sourceAccountId).toBe(wallet);
  });

  it('falls back to the main account when the wallet is short, and keeps that choice', async () => {
    const s = await shop();
    const wallet = (await ensureWallet(s.storeId))!;
    await earned(s);
    mock.walletBalances.set(wallet, 100);
    await requestWithdrawal(s.vendor.user, { amountMinor: 50000, providerId: 'm17', phoneNumber: '+23276123456' }, key());
    const [r] = await db.select().from(payoutRequests);
    expect(r.sourceChosenAt).not.toBeNull();
    expect(r.sourceAccountId).toBeNull();
    expect([...mock.payouts.values()][0].input.sourceAccountId ?? null).toBeNull();
  });
});

describe('the buyer is sent back into the app', () => {
  it('puts the phone app address on the return link, but only for an app address', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id, 'exp://192.168.1.5:8081/--/pay-done');
    const url = mock.sessionFor(o.id)!.input.successUrl;
    expect(url).toContain('/pay/return?order=');
    expect(new URL(url).searchParams.get('app')).toBe('exp://192.168.1.5:8081/--/pay-done');

    const s2 = await shop();
    const o2 = await place(s2);
    await startPayment(s2.buyer.user, o2.id, 'https://evil.example/steal');
    expect(new URL(mock.sessionFor(o2.id)!.input.successUrl).searchParams.get('app')).toBeNull();
  });
});

describe('the Monime webhook', () => {
  const body = (sessionId: string) => JSON.stringify({ apiVersion: 'caph.2025-08-23', event: { id: 'wke-1', name: 'checkout_session.completed', timestamp: '1' }, object: { id: sessionId, type: 'checkout_session' }, data: {} });
  const post = (raw: string, headers: Record<string, string> = {}) => webhook.POST(new Request('http://localhost/api/webhooks/monime', { method: 'POST', body: raw, headers }));

  it('makes the server check the payment now, and books it only because Monime says it is paid', async () => {
    const s = await shop();
    const o = await place(s);
    await startPayment(s.buyer.user, o.id);
    const session = mock.sessionFor(o.id)!;
    expect((await post(body(session.id))).status).toBe(200); // a message alone books nothing
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0].status).toBe('pending_payment');
    mock.completeCheckout(session.id);
    expect((await post(body(session.id))).status).toBe(200);
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0].status).toBe('paid');
  });

  it('with a secret set, refuses a wrong or missing signature and accepts a right one', async () => {
    process.env.MONIME_WEBHOOK_SECRET = 'whsec-test-secret-1234567890-abcdef';
    const raw = body('nope');
    expect((await post(raw)).status).toBe(401);
    expect((await post(raw, { 'monime-signature': 't=1,v1=AAAA' })).status).toBe(401);
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac('sha256', process.env.MONIME_WEBHOOK_SECRET).update(`${t}_${raw}`).digest('base64');
    expect((await post(raw, { 'monime-signature': `t=${t},v1=${v1}` })).status).toBe(200);
  });
});

describe('the Monime client for wallets sends what the docs say', () => {
  const secrets = { checkoutToken: 'mon_live_C', payoutToken: 'mon_live_P', spaceId: 'spc-abc', paymentViewToken: null, accountViewToken: null, walletToken: 'mon_live_W', transferToken: null, mainAccountId: 'fac-main' };
  function fakeFetch(answers: Array<{ status?: number; body: unknown }>) {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      const a = answers.shift() ?? { body: {} };
      return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
    }));
    return calls;
  }
  const headers = (c: { init: RequestInit }) => c.init.headers as Record<string, string>;

  it('is on only when the wallet token and main account are both set', () => {
    expect(new MonimeProvider(secrets).walletsEnabled).toBe(true);
    expect(new MonimeProvider({ ...secrets, mainAccountId: null }).walletsEnabled).toBe(false);
    expect(new MonimeProvider({ ...secrets, walletToken: null }).walletsEnabled).toBe(false);
  });

  it('makes a financial account for a store with the store id as its unique reference', async () => {
    const calls = fakeFetch([{ body: { success: true, result: { id: 'fac-123', uvan: 'u' } } }]);
    const r = await new MonimeProvider(secrets).createWallet({ storeId: 'store-uuid', name: 'Vee Farm' });
    expect(r.accountId).toBe('fac-123');
    expect(calls[0].url).toBe('https://api.monime.io/v1/financial-accounts');
    expect(headers(calls[0])).toMatchObject({ Authorization: 'Bearer mon_live_W', 'Monime-Space-Id': 'spc-abc', 'Idempotency-Key': 'agritrade-wallet-store-uuid' });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ name: 'Vee Farm', currency: 'SLE', reference: 'store-uuid' });
  });

  it('a checkout names the wallet, a payout names its source, a transfer names both accounts', async () => {
    const calls = fakeFetch([
      { body: { success: true, result: { id: 'cs-1', redirectUrl: 'https://pay/x', orderNumber: 'ON' } } },
      { body: { success: true, result: { id: 'po-1', status: 'pending', fees: [] } } },
      { body: { success: true, result: { id: 'it-1', status: 'pending' } } },
    ]);
    const p = new MonimeProvider(secrets);
    await p.createCheckout({ paymentId: 'pay-1', orderId: 'o-1', amountMinor: 1000, currency: 'SLE', name: 'n', successUrl: 'https://a/s', cancelUrl: 'https://a/c', financialAccountId: 'fac-123' });
    await p.createPayout({ payoutRequestId: 'req-1', amountMinor: 500, currency: 'SLE', providerId: 'm17', phoneNumber: '+23276123456', sourceAccountId: 'fac-123' });
    await p.createTransfer({ transferId: 'tr-1', fromAccountId: 'fac-123', toAccountId: 'fac-main', amountMinor: 100, description: 'fee' });
    expect(JSON.parse(String(calls[0].init.body)).financialAccountId).toBe('fac-123');
    expect(JSON.parse(String(calls[1].init.body)).source).toEqual({ financialAccountId: 'fac-123' });
    expect(calls[2].url).toBe('https://api.monime.io/v1/internal-transfers');
    expect(headers(calls[2]).Authorization).toBe('Bearer mon_live_W');
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({ amount: { currency: 'SLE', value: 100 }, sourceFinancialAccount: { id: 'fac-123' }, destinationFinancialAccount: { id: 'fac-main' } });
  });

  it('in a shared space, money without a wallet goes to OUR account, never the space default; and the cash check counts only our accounts', async () => {
    const calls = fakeFetch([
      { body: { success: true, result: { id: 'cs-1', redirectUrl: 'https://pay/x', orderNumber: 'ON' } } },
      { body: { success: true, result: { id: 'po-1', status: 'pending', fees: [] } } },
      { body: { success: true, result: { id: 'fac-main', balance: { available: { value: 100 } } } } },
      { body: { success: true, result: { id: 'fac-w1', balance: { available: { value: 40 } } } } },
    ]);
    const p = new MonimeProvider(secrets);
    await p.createCheckout({ paymentId: 'pay-1', orderId: 'o-1', amountMinor: 1000, currency: 'SLE', name: 'n', successUrl: 'https://a/s', cancelUrl: 'https://a/c' });
    await p.createPayout({ payoutRequestId: 'req-1', amountMinor: 500, currency: 'SLE', providerId: 'm17', phoneNumber: '+23276123456' });
    expect(JSON.parse(String(calls[0].init.body)).financialAccountId).toBe('fac-main');
    expect(JSON.parse(String(calls[1].init.body)).source).toEqual({ financialAccountId: 'fac-main' });
    expect(await p.getBalance(['fac-main', 'fac-w1'])).toBe(140);
    expect(calls[2].url).toContain('/v1/financial-accounts/fac-main');
  });

  it('reads a wallet balance, and the cash check adds up every page of accounts', async () => {
    const calls = fakeFetch([
      { body: { success: true, result: { id: 'fac-1', balance: { available: { currency: 'SLE', value: 777 } } } } },
      { body: { success: true, result: [{ currency: 'SLE', balance: { available: { value: 100 } } }], pagination: { count: 1, next: 'cur-2' } } },
      { body: { success: true, result: [{ currency: 'SLE', balance: { available: { value: 250 } } }], pagination: { count: 1, next: null } } },
    ]);
    const p = new MonimeProvider({ ...secrets, accountViewToken: 'mon_live_V' });
    expect(await p.getWalletBalance('fac-1')).toBe(777);
    expect(calls[0].url).toContain('/v1/financial-accounts/fac-1?withBalance=true');
    expect(await p.getBalance()).toBe(350);
    expect(calls[2].url).toContain('after=cur-2');
  });
});
