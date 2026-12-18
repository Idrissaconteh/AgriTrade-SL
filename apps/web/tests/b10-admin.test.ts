import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { adminAuditLog, listings, profiles, stockHolds, stores, users } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { addDays, advanceClock, setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { verifyAccessToken } from '@/server/auth/tokens';
import { loadAuthUser, login, refresh, switchRole } from '@/server/services/auth';
import { addToCart } from '@/server/services/cart';
import { checkout, confirmReceived, disputeOrder, fulfilOrder, orderView } from '@/server/services/orders';
import { feedQuery, getFeed } from '@/server/services/feed';
import { refreshPayment, startPayment } from '@/server/services/payments';
import { vendorBalances as ledgerVendorBalances } from '@/server/services/ledger';
import { listUsers, reactivateEndedSuspensions, setUserStatus, userDetail } from '@/server/services/users';
import { listOrdersAdmin, orderDetailAdmin, resolutionQueue, resolveOrder } from '@/server/services/orderAdmin';
import { clearPriceFlag, hideListing, listListingsAdmin, restoreListing } from '@/server/services/listingModeration';
import { listPayments, vendorBalances } from '@/server/services/adminViews';
import { dashboardCounts } from '@/server/services/dashboard';
import { listMine } from '@/server/services/notifications';
import { runJob } from '@/server/services/jobs';
import { mockProvider as mock } from '@/server/payments/mock';
import { setProvider } from '@/server/payments/provider';
import type { AuthUser } from '@/server/auth/types';
import * as usersRoute from '@/app/api/admin/users/route';
import * as userStatusRoute from '@/app/api/admin/users/[id]/status/route';
import * as ordersRoute from '@/app/api/admin/orders/route';
import * as queueRoute from '@/app/api/admin/orders/resolution-queue/route';
import * as resolveRoute from '@/app/api/admin/orders/[id]/resolve/route';
import * as listingsRoute from '@/app/api/admin/listings/route';
import * as hideRoute from '@/app/api/admin/listings/[id]/hide/route';
import * as paymentsRoute from '@/app/api/admin/payments/route';
import * as balancesRoute from '@/app/api/admin/vendor-balances/route';
import * as dashboardRoute from '@/app/api/admin/dashboard/route';
import * as switchRoute from '@/app/api/v1/me/switch-role/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 140)}`; }
};
const m = meta('10.55.0.1');
let keyN = 0;
const key = () => `b10-${Date.now()}-${++keyN}`;
const REASON = 'Repeated complaints from several buyers';

beforeEach(async () => { await resetAndSeed(); mock.reset(); setProvider(mock); setClock(null); });
afterEach(() => { setClock(null); });

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const sess = await adminSession(a, `10.97.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
  return { admin: await getAdminUser(sess.request('GET')), sess, raw: a };
}
type Shop = Awaited<ReturnType<typeof shop>>;
async function shop() {
  const vendor = await makeVendor();
  const buyer = await makeBuyer();
  const listing = await liveListing(vendor, { qty: 40, price: 50000 });
  return { vendor, buyer, listing, storeId: vendor.storeId!, optionId: listing.options[0].id };
}
async function place(s: Shop, qty = 2, buyer = s.buyer) {
  await addToCart(buyer.user, { optionId: s.optionId, quantity: qty });
  return checkout(buyer.user, { storeId: s.storeId, fulfilmentMethod: 'pickup' }, key());
}
async function paidOrder(s: Shop, qty = 2) {
  const o = await place(s, qty);
  await startPayment(s.buyer.user, o.id);
  mock.completeCheckout(mock.sessionFor(o.id)!.id, { feeMinor: 300 });
  await refreshPayment(s.buyer.user, o.id);
  return o.id;
}
const feedIds = async (b: Shop['buyer']) => (await getFeed(b.user, feedQuery.parse({}))).items.filter((i) => i.type === 'listing').map((i) => i.id);

describe('users: find, suspend, block, deactivate, reactivate (permission users.manage)', () => {
  it('lists and finds buyers and vendors, never admins', async () => {
    const s = await shop();
    const { admin } = await adminWith(['users.manage']);
    const all = await listUsers(admin, {});
    expect(all.items.map((u) => u.id).sort()).toEqual([s.buyer.userId, s.vendor.userId].sort());
    expect((await listUsers(admin, { role: 'vendor' })).items.map((u) => u.id)).toEqual([s.vendor.userId]);
    expect((await listUsers(admin, { search: s.buyer.email! })).items.map((u) => u.id)).toEqual([s.buyer.userId]);
    expect((await listUsers(admin, { search: 'Vee Farm' })).items).toHaveLength(0); // searches people, not stores
    expect((await listUsers(admin, { status: 'suspended' })).items).toHaveLength(0);
    const vendorRow = (await listUsers(admin, { role: 'vendor' })).items[0];
    expect(vendorRow.store).toMatchObject({ storeId: s.storeId, storeStatus: 'active' });
    const detail = await userDetail(admin, s.vendor.userId);
    expect(detail).toMatchObject({ status: 'active', store: { id: s.storeId }, vendor: { reviewStatus: 'approved' } });
    expect(await code(userDetail(admin, admin.id))).toBe('NOT_FOUND'); // an admin is not shown here
  });

  it('suspending a vendor ends their sessions, hides their store and listings, closes unpaid orders and queues paid ones', async () => {
    const s = await shop();
    const other = await makeBuyer();
    const session = await login({ identifier: s.vendor.email!, password: PASSWORD, deviceLabel: 'phone' }, m);
    const unpaid = await place(s, 3, other);                      // holds 3 bags
    const paidId = await paidOrder(s);                            // a paid order that is not finished
    expect(await feedIds(s.buyer)).toContain(s.listing.id);
    const { admin } = await adminWith(['users.manage', 'orders.manage']);

    const r = await setUserStatus(admin, s.vendor.userId, { status: 'suspended', reason: REASON }, m);
    expect(r).toMatchObject({ status: 'suspended', effects: { sessionsRevoked: true, storesHidden: 1, unpaidOrdersClosed: 1 } });
    expect(await code(refresh(session.refreshToken, m))).not.toBe('ok');           // the phone is signed out
    expect((await db.select().from(stores).where(eq(stores.id, s.storeId)))[0].status).toBe('suspended');
    expect(await feedIds(s.buyer)).not.toContain(s.listing.id);                    // gone from the feed at once
    expect((await orderView(other.user, unpaid.id)).status).toBe('cancelled');
    expect((await db.select().from(stockHolds)).filter((h) => h.orderId === unpaid.id && !h.releasedAt)).toHaveLength(0);
    expect(await code(place(s, 1))).not.toBe('ok');                                // no new orders
    const q = await resolutionQueue(admin);
    expect(q.map((o) => o.id)).toEqual([paidId]);
    expect(q[0].why).toMatch(/suspended/);
    expect((await listMine(s.vendor.userId)).map((n) => n.type)).toContain('account_status_changed');
    const [row] = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.suspend'));
    expect(row).toMatchObject({ adminUserId: admin.id, targetType: 'user', targetId: s.vendor.userId, reason: REASON, before: { status: 'active' } });
  });

  it('reactivating brings the account and the approved store back, and the listings return', async () => {
    const s = await shop();
    const { admin } = await adminWith(['users.manage']);
    await setUserStatus(admin, s.vendor.userId, { status: 'blocked', reason: REASON }, m);
    expect(await code(login({ identifier: s.vendor.email!, password: PASSWORD }, m))).toBe('ACCOUNT_UNAVAILABLE');
    const back = await setUserStatus(admin, s.vendor.userId, { status: 'active', reason: 'The review found no wrongdoing' }, m);
    expect(back.effects.storesRestored).toBe(1);
    expect((await db.select().from(users).where(eq(users.id, s.vendor.userId)))[0]).toMatchObject({ status: 'active', statusReason: null });
    expect((await login({ identifier: s.vendor.email!, password: PASSWORD }, m)).accessToken).toBeTruthy();
    expect(await feedIds(s.buyer)).toContain(s.listing.id);
  });

  it('a store that was never approved does not come back as live on reactivation', async () => {
    const v = await makeVendor({ approved: false });
    const { admin } = await adminWith(['users.manage']);
    await setUserStatus(admin, v.userId, { status: 'deactivated', reason: REASON }, m);
    const back = await setUserStatus(admin, v.userId, { status: 'active', reason: 'Account reopened at their request' }, m);
    expect(back.effects.storesRestored).toBe(0);
    expect((await db.select().from(stores).where(eq(stores.id, v.storeId!)))[0].status).not.toBe('active');
  });

  it('a temporary suspension ends by itself: the job and the next login both bring the store back', async () => {
    setClock('2026-10-01T10:00:00Z');
    const a = await shop(); const b = await shop();
    const { admin } = await adminWith(['users.manage']);
    const until = addDays(new Date('2026-10-01T10:00:00Z'), 7).toISOString();
    await setUserStatus(admin, a.vendor.userId, { status: 'suspended', reason: REASON, until }, m);
    await setUserStatus(admin, b.vendor.userId, { status: 'suspended', reason: REASON, until }, m);
    expect(await runJob('reactivate-suspended')).toMatchObject({ rows: 0 });         // not yet
    advanceClock(8 * 86_400_000);
    // b signs in first: the lazy path at login
    expect((await login({ identifier: b.vendor.email!, password: PASSWORD }, m)).accessToken).toBeTruthy();
    expect((await db.select().from(stores).where(eq(stores.id, b.storeId)))[0].status).toBe('active');
    expect(await runJob('reactivate-suspended')).toMatchObject({ status: 'ok', rows: 1 }); // a: by the job
    expect((await db.select().from(stores).where(eq(stores.id, a.storeId)))[0].status).toBe('active');
    expect((await db.select().from(users).where(eq(users.id, a.vendor.userId)))[0].status).toBe('active');
    expect((await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'user.auto_reactivate'))).length).toBe(1);
    expect(await reactivateEndedSuspensions(10)).toBe(0);
  });

  it('needs a real reason, a sensible end date, a different status, and never touches an admin or yourself', async () => {
    const s = await shop();
    const { admin, raw } = await adminWith(['users.manage']);
    await expect(setUserStatus(admin, s.vendor.userId, { status: 'suspended', reason: 'too short' }, m)).rejects.toThrow();
    expect(await code(setUserStatus(admin, s.vendor.userId, { status: 'blocked', reason: REASON, until: addDays(new Date(), 5).toISOString() }, m))).toBe('UNTIL_ONLY_FOR_SUSPENSION');
    expect(await code(setUserStatus(admin, s.vendor.userId, { status: 'suspended', reason: REASON, until: new Date(Date.now() - 1000).toISOString() }, m))).toBe('BAD_END_DATE');
    expect(await code(setUserStatus(admin, s.vendor.userId, { status: 'active', reason: REASON }, m))).toBe('NO_CHANGE');
    expect(await code(setUserStatus(admin, admin.id, { status: 'suspended', reason: REASON }, m))).toBe('FORBIDDEN');
    const other = await createAdminUser({ permissions: [] });
    expect(await code(setUserStatus(admin, other.userId, { status: 'suspended', reason: REASON }, m))).toBe('FORBIDDEN');
    expect(await code(setUserStatus(admin, '00000000-0000-4000-8000-000000000000', { status: 'suspended', reason: REASON }, m))).toBe('NOT_FOUND');
    expect(await db.select().from(adminAuditLog)).toHaveLength(0);
    void raw;
  });

  it('only users.manage may do it, in the service and in the routes', async () => {
    const s = await shop();
    const { admin: weak, sess: no } = await adminWith(['orders.manage']);
    expect(await code(setUserStatus(weak, s.buyer.userId, { status: 'suspended', reason: REASON }, m))).toBe('FORBIDDEN');
    expect((await usersRoute.GET(no.request('GET'))).status).toBe(403);
    expect((await userStatusRoute.POST(no.request('POST', { status: 'suspended', reason: REASON }), { params: Promise.resolve({ id: s.buyer.userId }) })).status).toBe(403);
    const { sess } = await adminWith(['users.manage']);
    const ok = await userStatusRoute.POST(sess.request('POST', { status: 'suspended', reason: REASON }), { params: Promise.resolve({ id: s.buyer.userId }) });
    expect(ok.status).toBe(200);
    expect((await db.select().from(users).where(eq(users.id, s.buyer.userId)))[0].status).toBe('suspended');
  });
});

describe('orders and disputes: the resolution queue (RF-21)', () => {
  async function completed(s: Shop) { const id = await paidOrder(s); await fulfilOrder(s.vendor.user, id); await confirmReceived(s.buyer.user, id); return id; }

  it('lists and finds any order; the detail shows money, timeline, payment and ledger', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    const pending = await place(s, 1);
    const { admin } = await adminWith(['orders.manage']);
    expect((await listOrdersAdmin(admin, {})).items).toHaveLength(2);
    expect((await listOrdersAdmin(admin, { status: 'paid' })).items.map((o) => o.id)).toEqual([id]);
    expect((await listOrdersAdmin(admin, { search: pending.id.slice(0, 8) })).items.map((o) => o.id)).toEqual([pending.id]);
    expect((await listOrdersAdmin(admin, { search: s.buyer.email! })).items).toHaveLength(2);
    const d = await orderDetailAdmin(admin, id);
    expect(d.money).toMatchObject({ totalMinor: 100000, platformFeeMinor: 1000, monimeFeeMinor: 300, vendorNetMinor: 98700, refundedMinor: 0, refundableMinor: 100000 });
    expect(d.payments[0]).toMatchObject({ status: 'succeeded', monimeFeeMinor: 300 });
    expect(d.timeline.map((e) => e.toStatus)).toEqual(['pending_payment', 'paid']);
    expect(d.ledger.map((j) => j.kind)).toEqual(['sale']);
    expect(d.ledger[0].entries.reduce((a, e) => a + e.amountMinor, 0)).toBe(0);
    expect(d).toMatchObject({ storeName: 'Vee Farm', buyerEmail: s.buyer.email });
  });

  it('a dispute lands in the queue; finishing it pays the vendor, and the order leaves the queue', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    await fulfilOrder(s.vendor.user, id);
    await disputeOrder(s.buyer.user, id, 'The tomatoes were rotten when I opened the bags');
    const ok = await paidOrder(s);                                   // a normal paid order is NOT in the queue
    const { admin } = await adminWith(['orders.manage']);
    const q = await resolutionQueue(admin);
    expect(q.map((o) => o.id)).toEqual([id]);
    expect(q[0].why).toMatch(/dispute/);
    await expect(resolveOrder(admin, id, { decision: 'finish', reason: 'short' }, m)).rejects.toThrow();
    const done = await resolveOrder(admin, id, { decision: 'finish', reason: 'The photos show the produce was fine' }, m);
    expect(done.status).toBe('completed');
    expect((await ledgerVendorBalances(db, s.storeId)).availableMinor).toBe(98700);   // the vendor's money is released
    expect((await resolutionQueue(admin)).map((o) => o.id)).toEqual([]);
    expect(await code(resolveOrder(admin, id, { decision: 'finish', reason: 'Trying to finish it twice' }, m))).toBe('NOT_FINISHABLE');
    expect((await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'order.resolve_finish')))[0]).toMatchObject({ adminUserId: admin.id, targetId: id });
    void ok;
  });

  it('refunding a dispute records what the buyer is owed; a partial refund can be followed by the rest', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    await fulfilOrder(s.vendor.user, id);
    await disputeOrder(s.buyer.user, id, 'The tomatoes were rotten when I opened the bags');
    const { admin } = await adminWith(['orders.manage']);
    const part = await resolveOrder(admin, id, { decision: 'refund', amountMinor: 30000, reason: 'Part of the bags were spoiled' }, m);
    expect(part.money).toMatchObject({ refundedMinor: 30000, refundableMinor: 70000 });
    expect(part.status).toBe('disputed');                           // still waiting for a final decision
    const rest = await resolveOrder(admin, id, { decision: 'refund', reason: 'The rest of the order was spoiled too' }, m);
    expect(rest.money).toMatchObject({ refundedMinor: 100000, refundableMinor: 0 });
    expect(rest.status).toBe('refund_pending');
    expect(rest.refunds).toHaveLength(2);
    expect(await code(resolveOrder(admin, id, { decision: 'refund', reason: 'Nothing is left to refund here' }, m))).toBe('NOTHING_TO_REFUND');
    expect((await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'order.refund_record'))).length).toBe(2);
  });

  it('a normal completed order cannot be "finished" again, and a payment still waiting cannot be finished at all', async () => {
    const s = await shop();
    const id = await completed(s);
    const waiting = await place(s, 1);
    const { admin } = await adminWith(['orders.manage']);
    expect(await code(resolveOrder(admin, id, { decision: 'finish', reason: 'It is already finished' }, m))).toBe('NOT_FINISHABLE');
    expect(await code(resolveOrder(admin, waiting.id, { decision: 'finish', reason: 'Not paid yet, so no' }, m))).toBe('NOT_FINISHABLE');
  });

  it('only orders.manage; the routes enforce it', async () => {
    const { sess: no } = await adminWith(['users.manage']);
    for (const call of [
      () => ordersRoute.GET(no.request('GET')), () => queueRoute.GET(no.request('GET')),
      () => paymentsRoute.GET(no.request('GET')), () => balancesRoute.GET(no.request('GET')),
    ]) expect((await call()).status).toBe(403);
    const s = await shop();
    const id = await paidOrder(s);
    expect((await resolveRoute.POST(no.request('POST', { decision: 'finish', reason: 'Not allowed to do this' }), { params: Promise.resolve({ id }) })).status).toBe(403);
    const { sess } = await adminWith(['orders.manage']);
    expect((await ordersRoute.GET(sess.request('GET'))).status).toBe(200);
    expect((await queueRoute.GET(sess.request('GET'))).status).toBe(200);
    const done = await resolveRoute.POST(sess.request('POST', { decision: 'finish', reason: 'Allowed to finish the order' }), { params: Promise.resolve({ id }) });
    expect(done.status).toBe(200);
    expect((await done.json()).order.status).toBe('completed');
  });
});

describe('listings moderation (permission listings.moderate)', () => {
  it('hides a listing from the feed at once, restores it, and clears a price flag; each with a reason and an audit row', async () => {
    const s = await shop();
    const { admin } = await adminWith(['listings.moderate']);
    expect(await feedIds(s.buyer)).toContain(s.listing.id);
    await expect(hideListing(admin, s.listing.id, { reason: 'short' }, m)).rejects.toThrow();
    expect(await hideListing(admin, s.listing.id, { reason: 'Misleading photo, reported by buyers' }, m)).toMatchObject({ status: 'hidden_by_admin' });
    expect(await feedIds(s.buyer)).not.toContain(s.listing.id);
    expect((await listMine(s.vendor.userId)).map((n) => n.type)).toContain('listing_hidden');
    expect((await listListingsAdmin(admin, { filter: 'hidden' })).items.map((l) => l.id)).toEqual([s.listing.id]);
    expect(await code(hideListing(admin, s.listing.id, { reason: 'Hiding it a second time' }, m))).toBe('CANNOT_HIDE');
    expect(await restoreListing(admin, s.listing.id, { reason: 'The photo was replaced by the vendor' }, m)).toMatchObject({ status: 'active' });
    expect(await feedIds(s.buyer)).toContain(s.listing.id);
    expect(await code(restoreListing(admin, s.listing.id, { reason: 'Restoring it a second time' }, m))).toBe('NOT_HIDDEN');

    await db.update(listings).set({ priceFlag: true }).where(eq(listings.id, s.listing.id));
    expect((await listListingsAdmin(admin, { filter: 'flagged' })).items.map((l) => l.id)).toEqual([s.listing.id]);
    expect(await clearPriceFlag(admin, s.listing.id, { reason: 'The price is right for this market' }, m)).toMatchObject({ priceFlag: false });
    expect((await listListingsAdmin(admin, { filter: 'flagged' })).items).toHaveLength(0);
    expect(await code(clearPriceFlag(admin, s.listing.id, { reason: 'Clearing it a second time' }, m))).toBe('NOT_FLAGGED');
    const actions = (await db.select().from(adminAuditLog)).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['listing.hide', 'listing.restore', 'listing.clear_price_flag']));
  });

  it('a hidden listing whose time ran out comes back as expired, not live', async () => {
    setClock('2026-10-01T10:00:00Z');
    const s = await shop();
    const { admin } = await adminWith(['listings.moderate']);
    await hideListing(admin, s.listing.id, { reason: 'Hidden while we look at it' }, m);
    advanceClock(30 * 86_400_000);
    expect(await restoreListing(admin, s.listing.id, { reason: 'Looked at it, nothing wrong' }, m)).toMatchObject({ status: 'expired' });
  });

  it('only listings.moderate, in the service and in the routes', async () => {
    const s = await shop();
    const { admin: weak, sess: no } = await adminWith(['users.manage']);
    expect(await code(hideListing(weak, s.listing.id, { reason: 'Not allowed to hide this' }, m))).toBe('FORBIDDEN');
    expect((await listingsRoute.GET(no.request('GET'))).status).toBe(403);
    expect((await hideRoute.POST(no.request('POST', { reason: 'Not allowed to hide this' }), { params: Promise.resolve({ id: s.listing.id }) })).status).toBe(403);
    const { sess } = await adminWith(['listings.moderate']);
    expect((await hideRoute.POST(sess.request('POST', { reason: 'Allowed to hide this listing' }), { params: Promise.resolve({ id: s.listing.id }) })).status).toBe(200);
  });
});

describe('money views for admins', () => {
  it('payments needing a decision are listed, and vendor balances come from the ledger', async () => {
    const s = await shop();
    const { admin } = await adminWith(['orders.manage']);
    await paidOrder(s);                                              // succeeded, completes below
    const bad = await place(s, 1);
    await startPayment(s.buyer.user, bad.id);
    mock.completeCheckout(mock.sessionFor(bad.id)!.id, { amountMinor: 1 });
    await refreshPayment(s.buyer.user, bad.id);                      // wrong amount: mismatch
    expect((await listPayments(admin, { status: 'mismatch' })).map((p) => p.orderId)).toEqual([bad.id]);
    expect((await listPayments(admin, {})).length).toBe(2);
    const b = await vendorBalances(admin);
    expect(b).toEqual([expect.objectContaining({ storeId: s.storeId, storeName: 'Vee Farm', pendingMinor: 98700, availableMinor: 0, withdrawnMinor: 0, ownerStatus: 'active' })]);
    expect((await paymentsRoute.GET((await adminWith(['orders.manage'])).sess.request('GET'))).status).toBe(200);
  });
});

describe('the dashboard shows only what this admin can act on', () => {
  it('counts per permission; a super admin sees everything', async () => {
    const s = await shop();
    const id = await paidOrder(s);
    await fulfilOrder(s.vendor.user, id);
    await disputeOrder(s.buyer.user, id, 'The tomatoes were rotten when I opened the bags');
    await db.update(listings).set({ priceFlag: true }).where(eq(listings.id, s.listing.id));
    const { admin: orders1 } = await adminWith(['orders.manage']);
    expect(await dashboardCounts(orders1)).toMatchObject({ openDisputes: 1, paymentsNeedingReview: 0, refundsOwed: 0, ordersOfInactiveVendors: 0, withdrawalsInProgress: 0 });
    expect(Object.keys(await dashboardCounts(orders1))).not.toContain('pendingVendors');
    const { admin: mod } = await adminWith(['listings.moderate']);
    expect(await dashboardCounts(mod)).toEqual({ priceFlaggedListings: 1 });
    const { admin: none } = await adminWith([]);
    expect(await dashboardCounts(none)).toEqual({});
    const sa = await createAdminUser({ level: 'super_admin' });
    const all = await dashboardCounts(await getAdminUser((await adminSession(sa, '10.54.0.1')).request('GET')));
    expect(Object.keys(all)).toEqual(expect.arrayContaining(['pendingVendors', 'openDisputes', 'pendingCropRequests', 'openReports', 'priceFlaggedListings', 'jobsNeedingAttention']));
    const { sess } = await adminWith(['orders.manage']);
    const res = await dashboardRoute.GET(sess.request('GET'));
    expect(res.status).toBe(200);
    expect((await res.json()).counts.openDisputes).toBe(1);
  });
});

describe('switching between buyer and vendor in the app', () => {
  it('a person with both accounts gets a token for the one they choose', async () => {
    const v = await makeVendor();
    await db.insert(profiles).values({ userId: v.userId, role: 'buyer', displayName: 'Vee as buyer' });
    const user = (await loadAuthUser(v.userId, 'vendor')) as AuthUser;
    expect(user.roles.sort()).toEqual(['buyer', 'vendor']);
    const r = await switchRole(user, 'buyer');
    expect(r.user.activeRole).toBe('buyer');
    expect(await verifyAccessToken(r.accessToken)).toMatchObject({ userId: v.userId, role: 'buyer' });
    expect((await verifyAccessToken((await switchRole(user, 'vendor')).accessToken))?.role).toBe('vendor');
  });

  it('refuses a role the person does not have, and anything that is not buyer or vendor', async () => {
    const v = await makeVendor();
    const user = (await loadAuthUser(v.userId, 'vendor')) as AuthUser;
    expect(await code(switchRole(user, 'buyer'))).toBe('NO_SUCH_ROLE');
    await expect(switchRole(user, 'admin')).rejects.toThrow();
    const session = await login({ identifier: v.email!, password: PASSWORD }, m);
    const call = (body: unknown, token = session.accessToken) => switchRoute.POST(new Request('http://x/y', { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) }));
    expect((await call({ role: 'buyer' })).status).toBe(409);
    expect((await call({ role: 'vendor' })).status).toBe(200);
    expect((await switchRoute.POST(new Request('http://x/y', { method: 'POST', body: '{}' }))).status).toBe(401);
  });
});

describe('every new admin route refuses the wrong person (RF-13)', () => {
  const routes: Array<[string, (req: Request) => Promise<Response>]> = [
    ['users', (r) => usersRoute.GET(r)], ['orders', (r) => ordersRoute.GET(r)], ['resolution queue', (r) => queueRoute.GET(r)],
    ['listings', (r) => listingsRoute.GET(r)], ['payments', (r) => paymentsRoute.GET(r)], ['vendor balances', (r) => balancesRoute.GET(r)],
  ];

  it('no session: 401. A buyer or vendor token: 401. A suspended admin: 403. Missing permission: 403', async () => {
    const s = await shop();
    const bearer = (await login({ identifier: s.vendor.email!, password: PASSWORD }, m)).accessToken;
    const nobody = await createUser({ role: 'buyer' });
    void nobody;
    const { sess: weak } = await adminWith(['audit.view']);
    const gone = await adminWith(['users.manage', 'orders.manage', 'listings.moderate']);
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, gone.raw.userId));
    for (const [name, call] of routes) {
      expect([name, (await call(new Request('http://x/y'))).status]).toEqual([name, 401]);
      expect([name, (await call(new Request('http://x/y', { headers: { authorization: `Bearer ${bearer}` } }))).status]).toEqual([name, 401]);
      expect([name, (await call(weak.request('GET'))).status]).toEqual([name, 403]);
      expect([name, (await call(gone.sess.request('GET'))).status]).toEqual([name, 403]);
    }
    expect(and).toBeDefined();
  });
});
