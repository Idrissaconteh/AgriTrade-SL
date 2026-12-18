import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, meta } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { registerPushToken, sendPendingPushes, type PushMessage } from '@/server/services/push';
import { adminAuditLog, notifications, orders, payoutRequests, users } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { addToCart } from '@/server/services/cart';
import { checkout, confirmReceived, fulfilOrder, orderView } from '@/server/services/orders';
import { rawBalance, trialBalance, vendorBalances } from '@/server/services/ledger';
import { refreshPayment, startPayment } from '@/server/services/payments';
import { requestWithdrawal, vendorOverview } from '@/server/services/withdrawals';
import { recordRefund } from '@/server/services/refunds';
import { ledgerSummary } from '@/server/services/ledgerAdmin';
import { runJob } from '@/server/services/jobs';
import { loadPaymentConfig, providerName } from '@/server/payments/config';
import { getSettingValues, listSettings, updateSetting, writeSetting } from '@/server/services/settings';
import { platformBalance, platformOverview, requestPlatformWithdrawal } from '@/server/services/platformMoney';
import { mockProvider as mock } from '@/server/payments/mock';
import { setProvider } from '@/server/payments/provider';
import * as platformWithdrawRoute from '@/app/api/admin/platform/withdrawals/route';
import * as settingsRoute from '@/app/api/admin/settings/route';
import * as settingRoute from '@/app/api/admin/settings/[key]/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 140)}`; }
};

beforeEach(async () => { await resetAndSeed(); mock.reset(); setProvider(mock); setClock(null); });
afterEach(() => { delete process.env.PAYMENT_PROVIDER; });

let keyN = 0;
const key = () => `s9-key-${Date.now()}-${++keyN}`;
const PHONE = '+23276123456';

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
async function payOrder(s: Shop, orderId: string, fee = 0) {
  await startPayment(s.buyer.user, orderId);
  mock.completeCheckout(mock.sessionFor(orderId)!.id, { feeMinor: fee });
  return refreshPayment(s.buyer.user, orderId);
}
async function paidOrder(s: Shop, qty = 2, fee = 300) { const o = await place(s, qty); await payOrder(s, o.id, fee); return o.id; }
async function completedOrder(s: Shop, qty = 2, fee = 300) {
  const id = await paidOrder(s, qty, fee);
  await fulfilOrder(s.vendor.user, id);
  await confirmReceived(s.buyer.user, id);
  return id;
}
const cash = () => rawBalance(db, 'monime_cash');
const bal = (s: Shop) => vendorBalances(db, s.storeId);
async function assertBalanced() { expect((await trialBalance()).balanced).toBe(true); }

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const sess = await adminSession(a, `10.98.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
  return { admin: await getAdminUser(sess.request('GET')), sess };
}
type Admin = Awaited<ReturnType<typeof adminWith>>['admin'];

describe('settings: the defaults', () => {
  it('with an empty settings table: 1% for us, the vendor carries Monime fees, no platform payout destination yet', async () => {
    expect(await loadPaymentConfig()).toEqual({
      platformFeeBps: 100, monimeFeeBorneBy: 'vendor', payoutFeeMode: 'on_top', minWithdrawalMinor: 1000, payoutFeeReserveMinor: 0, platformPayout: null,
    });
    delete process.env.PAYMENT_PROVIDER; // the developer's own .env may say monime
    expect(providerName()).toBe('mock');
  });

  it('only a known provider name is accepted', () => {
    process.env.PAYMENT_PROVIDER = 'stripe';
    expect(() => providerName()).toThrow(/PAYMENT_PROVIDER/);
  });
});

describe('the fee rate and other money settings are set by an admin, not in code', () => {
  const meta2 = meta('10.77.0.1');
  const change = (admin: Admin, k: string, value: unknown, reason = 'Agreed with the supervisor') => updateSetting(admin, k, { value, reason }, meta2);

  it('lists every setting with its default, limits and description', async () => {
    const items = await listSettings();
    const fee = items.find((i) => i.key === 'platform_fee_bps')!;
    expect(fee).toMatchObject({ value: 100, default: 100, isDefault: true, min: 0, max: 2000, unit: 'bps', group: 'fees' });
    expect(fee.description).toMatch(/0.5%/);
    expect(items.map((i) => i.key)).toEqual(expect.arrayContaining(['monime_fee_borne_by', 'payout_fee_mode', 'min_withdrawal_minor', 'payout_fee_reserve_minor', 'platform_payout_provider_id', 'platform_payout_phone']));
  });

  it('an admin changes the rate to 0.5%, 5% and 0%; new orders use it, old orders keep theirs', async () => {
    const { admin } = await adminWith(['settings.manage']);
    const s = await shop();
    const before = await place(s);                                     // placed at the default 1%
    expect(await change(admin, 'platform_fee_bps', 50)).toMatchObject({ changed: true, value: 50, previous: 100 });
    const half = await place(s);                                       // 0.5% of 100000 = 500
    await change(admin, 'platform_fee_bps', 500);
    const five = await place(s);                                       // 5% = 5000
    await change(admin, 'platform_fee_bps', 0);
    const free = await place(s);                                       // 0%
    const fee = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0].platformFeeMinor;
    expect([await fee(before.id), await fee(half.id), await fee(five.id), await fee(free.id)]).toEqual([1000, 500, 5000, 0]);
    await payOrder(s, half.id, 0);                                     // the vendor is paid by the rate their order was placed with
    expect((await orderView(s.vendor.user, half.id)).earnings).toMatchObject({ platformFeeMinor: 500, netMinor: 99500 });
    expect((await listSettings()).find((i) => i.key === 'platform_fee_bps')).toMatchObject({ value: 0, isDefault: false, updatedByUserId: admin.id });
  });

  it('the vendor sees the current rate as a percentage', async () => {
    const { admin } = await adminWith(['settings.manage']);
    const s = await shop();
    await change(admin, 'platform_fee_bps', 250);
    expect((await vendorOverview(s.vendor.user)).fees.platformFeePercent).toBe(2.5);
  });

  it('refuses values outside the limits, wrong types and unknown settings, and changes nothing', async () => {
    const { admin } = await adminWith(['settings.manage']);
    expect(await code(change(admin, 'platform_fee_bps', 2001))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'platform_fee_bps', -1))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'platform_fee_bps', 1.5))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'platform_fee_bps', '100'))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'monime_fee_borne_by', 'nobody'))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'min_withdrawal_minor', 0))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'platform_payout_phone', '0776123456'))).toBe('VALIDATION_ERROR');
    expect(await code(change(admin, 'not_a_setting', 1))).toBe('NOT_FOUND');
    await expect(change(admin, 'platform_fee_bps', 200, 'no')).rejects.toThrow(); // a reason is required
    expect((await getSettingValues()).platform_fee_bps).toBe(100);
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
  });

  it('every change is audited with the old value, the new value, who and why; a change to the same value is not', async () => {
    const { admin } = await adminWith(['settings.manage']);
    await change(admin, 'platform_fee_bps', 300, 'Raising the fee for the pilot');
    expect((await change(admin, 'platform_fee_bps', 300)).changed).toBe(false);
    const rows = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'settings.update'));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ adminUserId: admin.id, reason: 'Raising the fee for the pilot', before: { setting: 'platform_fee_bps', value: 100 }, after: { setting: 'platform_fee_bps', value: 300 } });
  });

  it('alerts active vendors once per fee change and queues a vendor-only push', async () => {
    const { admin } = await adminWith(['settings.manage']);
    const vendor = await makeVendor();
    const second = await makeVendor();
    const suspended = await makeVendor();
    const buyer = await makeBuyer();
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, suspended.user.id));
    const token = 'ExpoPushToken[testVendorFee1234]';
    await registerPushToken(vendor.user, { token });
    await registerPushToken(buyer.user, { token: 'ExpoPushToken[testBuyerFee1234]' });
    const notices = () => db.select().from(notifications).where(eq(notifications.type, 'platform_fee_changed'));
    await change(admin, 'platform_fee_bps', 100);
    expect(await notices()).toHaveLength(0);
    await Promise.all([change(admin, 'platform_fee_bps', 125), change(admin, 'platform_fee_bps', 125)]);
    const rows = await notices();
    expect(rows.map(r => r.userId).sort()).toEqual([vendor.user.id, second.user.id].sort());
    for (const row of rows) expect(row).toMatchObject({ payload: { previousBps: 100, newBps: 125 }, readAt: null, pushedAt: null });
    const sent: PushMessage[] = [];
    await sendPendingPushes(100, async messages => {
      sent.push(...messages);
      return messages.map(() => ({ status: 'ok' as const }));
    });
    const alerts = sent.filter(m => m.data.type === 'platform_fee_changed');
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ to: token, body: expect.stringContaining('fee') });
    await change(admin, 'platform_fee_bps', 0);
    expect((await notices()).filter(r => (r.payload as { newBps: number }).newBps === 0)).toHaveLength(2);
  });

  it('a phone number is masked in the audit log', async () => {
    const { admin } = await adminWith(['settings.manage']);
    await change(admin, 'platform_payout_phone', PHONE);
    const [row] = await db.select().from(adminAuditLog);
    expect(JSON.stringify(row.after)).toContain('+232*****456');
    expect(JSON.stringify(row.after)).not.toContain('76123456');
  });

  it('needs settings.manage; the routes and the service both enforce it', async () => {
    const { sess: no } = await adminWith(['orders.manage']);
    expect((await settingsRoute.GET(no.request('GET'))).status).toBe(403);
    expect((await settingRoute.PUT(no.request('PUT', { value: 50, reason: 'Trying without permission' }), { params: Promise.resolve({ key: 'platform_fee_bps' }) })).status).toBe(403);
    const { sess } = await adminWith(['settings.manage']);
    expect((await settingsRoute.GET(sess.request('GET'))).status).toBe(200);
    const ok = await settingRoute.PUT(sess.request('PUT', { value: 50, reason: 'Allowed to change it' }), { params: Promise.resolve({ key: 'platform_fee_bps' }) });
    expect(ok.status).toBe(200);
    expect((await getSettingValues()).platform_fee_bps).toBe(50);
    const { admin } = await adminWith(['promos.manage']);
    expect(await code(change(admin, 'platform_fee_bps', 70))).toBe('FORBIDDEN');
  });

  it('a damaged value in the table falls back to the default instead of breaking payments', async () => {
    await db.execute(sql`insert into app_settings (key, value) values ('platform_fee_bps', '"banana"'::jsonb)`);
    expect((await getSettingValues()).platform_fee_bps).toBe(100);
    const s = await shop();
    const o = await place(s);
    expect((await db.select().from(orders).where(eq(orders.id, o.id)))[0].platformFeeMinor).toBe(1000);
  });

  it('the other money settings take effect at once: smallest withdrawal, who pays Monime', async () => {
    await writeSetting(db, 'min_withdrawal_minor', 5000, null);
    const s = await shop();
    await completedOrder(s);
    expect(await code(requestWithdrawal(s.vendor.user, { amountMinor: 4999, providerId: 'm17', phoneNumber: PHONE }, key()))).toBe('VALIDATION_ERROR');
    expect((await requestWithdrawal(s.vendor.user, { amountMinor: 5000, providerId: 'm17', phoneNumber: PHONE }, key())).status).toBe('processing');
    expect((await vendorOverview(s.vendor.user)).fees.minWithdrawalMinor).toBe(5000);
  });
});

describe('the platform takes its own earnings out', () => {
  const meta3 = meta('10.66.0.1');
  async function withMoney() { // earned 1000 (1% of 100000); Monime fee 300 paid by the vendor
    const s = await shop();
    await completedOrder(s, 2, 300);
    await writeSetting(db, 'platform_payout_provider_id', 'm17', null);
    await writeSetting(db, 'platform_payout_phone', PHONE, null);
    await writeSetting(db, 'min_withdrawal_minor', 100, null); // the test amounts are small
    return s;
  }
  const take = (a: Admin, amountMinor: number, k = key(), reason = 'Monthly platform withdrawal') =>
    requestPlatformWithdrawal(a, { amountMinor, reason }, k, meta3);

  it('shows what the platform earned, what it cost, and what can be withdrawn', async () => {
    const s = await withMoney();
    await writeSetting(db, 'monime_fee_borne_by', 'platform', null);
    await completedOrder(s, 1, 100); // earns 500; Monime's 100 is absorbed by the platform
    const b = await platformBalance();
    expect(b).toMatchObject({ earnedMinor: 1500, costsMinor: 100, netProfitMinor: 1400, takenMinor: 0, withdrawableMinor: 1400, canWithdrawMinor: 1400, feePercent: 1 });
    expect(b.costs).toMatchObject({ monimeFeesMinor: 100, discountsMinor: 0, refundLossMinor: 0 });
    expect(b.destination).toEqual({ providerId: 'm17', phone: '+232*****456' });
    expect((await ledgerSummary()).platform.withdrawableMinor).toBe(1400);
    await assertBalanced();
  });

  it('withdraws through Monime, books the fee on the platform, and keeps the books and the cash check right', async () => {
    const s = await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    const w = await take(admin, 600);
    expect(w).toMatchObject({ status: 'processing', amountMinor: 600, phone: '+232*****456' });
    expect([...mock.payouts.values()][0].input).toMatchObject({ amountMinor: 600, providerId: 'm17', phoneNumber: PHONE });
    expect((await platformBalance()).withdrawableMinor).toBe(400);     // 1000 earned - 600 taken
    mock.setPayoutStatus([...mock.payouts.keys()][0], 'completed', { feeMinor: 20 });
    expect(await runJob('payout-reconcile')).toMatchObject({ status: 'ok', rows: 1 });
    expect(await platformBalance()).toMatchObject({ takenMinor: 600, withdrawableMinor: 400 - 20, inProgressMinor: 0 }); // the platform paid Monime's 20
    expect(await cash()).toBe(99700 - 600 - 20);
    expect(await rawBalance(db, 'payouts_in_transit')).toBe(0);
    expect((await bal(s)).availableMinor).toBe(98700);                 // vendor money untouched
    mock.balance = 99700 - 600 - 20;
    expect((await runJob('ledger-check')).status).toBe('ok');
    await assertBalanced();
    expect((await db.select().from(adminAuditLog)).map((a) => a.action)).toEqual(expect.arrayContaining(['platform.withdraw_request', 'platform.withdraw_completed']));
  });

  it('can never take vendor money: only what the platform has earned', async () => {
    await withMoney();                                                 // cash 99700, but only 1000 belongs to the platform
    const { admin } = await adminWith(['platform.withdraw']);
    expect(await code(take(admin, 1001))).toBe('INSUFFICIENT_PLATFORM_BALANCE');
    expect(await code(take(admin, 99700))).toBe('INSUFFICIENT_PLATFORM_BALANCE');
    expect((await take(admin, 1000)).status).toBe('processing');
    expect(await code(take(admin, 1000))).toBe('INSUFFICIENT_PLATFORM_BALANCE');
    expect((await platformBalance()).withdrawableMinor).toBe(0);
  });

  it('a refund lowers what can be withdrawn, including the Monime fee the platform could not recover', async () => {
    const s = await withMoney();
    const { admin: refunder } = await adminWith(['orders.manage']);
    const id = await paidOrder(s, 2, 300);                             // earns another 1000
    await recordRefund(refunder, id, { amountMinor: 100000, reason: 'Buyer never received the produce' }, meta3); // gives it back, loses 300
    expect(await platformBalance()).toMatchObject({ earnedMinor: 1000, costsMinor: 300, netProfitMinor: 700, withdrawableMinor: 700 });
    expect(await code(take((await adminWith(['platform.withdraw'])).admin, 701))).toBe('INSUFFICIENT_PLATFORM_BALANCE');
  });

  it('a safety reserve for Monime fees is kept back (setting)', async () => {
    await withMoney();
    await writeSetting(db, 'payout_fee_reserve_minor', 100, null);
    const { admin } = await adminWith(['platform.withdraw']);
    expect((await platformBalance()).canWithdrawMinor).toBe(900);
    expect(await code(take(admin, 901))).toBe('INSUFFICIENT_PLATFORM_BALANCE');
    expect((await take(admin, 900)).status).toBe('processing');
  });

  it('needs a destination in the settings, a reason, a key and the smallest amount', async () => {
    const s = await shop();
    await completedOrder(s);
    const { admin } = await adminWith(['platform.withdraw']);
    expect(await code(take(admin, 500))).toBe('NO_PAYOUT_DESTINATION');
    await writeSetting(db, 'platform_payout_provider_id', 'm18', null);
    await writeSetting(db, 'platform_payout_phone', PHONE, null);
    expect(await code(take(admin, 999))).toBe('VALIDATION_ERROR');     // below the smallest withdrawal (1000)
    await expect(take(admin, 1000, key(), 'no')).rejects.toThrow();    // reason too short
    expect(await code(requestPlatformWithdrawal(admin, { amountMinor: 1000, reason: 'Without a key' }, null, meta3))).toBe('VALIDATION_ERROR');
    expect((await take(admin, 1000)).providerId).toBe('m18');
  });

  it('the destination is copied at the time of the request: changing the setting later redirects nothing', async () => {
    await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    await take(admin, 500);
    await writeSetting(db, 'platform_payout_phone', '+23299999999', null);
    expect([...mock.payouts.values()][0].input.phoneNumber).toBe(PHONE);
    expect(await db.select().from(payoutRequests)).toHaveLength(0);    // vendor payouts are a separate thing
  });

  it('a failed or refused payout puts the money back with the platform', async () => {
    await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    await take(admin, 600);
    mock.setPayoutStatus([...mock.payouts.keys()][0], 'failed', { failureCode: 'provider_account_missing' });
    await runJob('payout-reconcile');
    expect((await platformBalance()).withdrawableMinor).toBe(1000);
    expect((await platformOverview()).withdrawals[0]).toMatchObject({ status: 'failed' });
    mock.failNextPayoutCreate = 'rejected';
    expect((await take(admin, 600)).status).toBe('failed');
    expect((await platformBalance()).withdrawableMinor).toBe(1000);
    await assertBalanced();
    expect((await db.select().from(adminAuditLog)).map((a) => a.action)).toContain('platform.withdraw_failed');
  });

  it('if Monime is unreachable the request waits and is sent once later', async () => {
    await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    mock.failNextPayoutCreate = 'unavailable';
    expect((await take(admin, 600)).status).toBe('requested');
    await runJob('payout-reconcile'); await runJob('payout-reconcile');
    expect(mock.payouts.size).toBe(1);
    expect((await platformOverview()).withdrawals[0].status).toBe('processing');
  });

  it('two withdrawals at the same moment cannot take more than is earned; the same key never pays twice', async () => {
    await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    const r = await Promise.allSettled([take(admin, 600), take(admin, 600)]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
    expect(mock.payouts.size).toBe(1);
    const k = key();
    const a = await take(admin, 400, k); const b = await take(admin, 400, k);
    expect(b.id).toBe(a.id);
    expect(await code(take(admin, 300, k))).toBe('IDEMPOTENCY_MISMATCH');
    expect(mock.payouts.size).toBe(2);
  });

  it('needs the platform.withdraw permission, in the route and in the service', async () => {
    await withMoney();
    const { sess: no } = await adminWith(['settings.manage', 'orders.manage']);
    const denied = await platformWithdrawRoute.POST(no.request('POST', { amountMinor: 1000, reason: 'Not allowed to do this' }, { 'idempotency-key': key() }));
    expect(denied.status).toBe(403);
    expect(mock.payouts.size).toBe(0);
    const { admin: weak } = await adminWith(['orders.manage']);
    expect(await code(take(weak, 1000))).toBe('FORBIDDEN');
    const { sess } = await adminWith(['platform.withdraw']);
    const ok = await platformWithdrawRoute.POST(sess.request('POST', { amountMinor: 1000, reason: 'Allowed to do this' }, { 'idempotency-key': key() }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).withdrawal.status).toBe('processing');
  });

  it('keeps the audit record: who asked, how much, where (masked) and why', async () => {
    await withMoney();
    const { admin } = await adminWith(['platform.withdraw']);
    const w = await take(admin, 600, key(), 'Paying the server bill');
    const [row] = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'platform.withdraw_request'));
    expect(row).toMatchObject({ adminUserId: admin.id, targetId: w.id, reason: 'Paying the server bill', after: { amountMinor: 600, providerId: 'm17', phone: '+232*****456' } });
    expect(JSON.stringify(row)).not.toContain('76123456');
  });
});
