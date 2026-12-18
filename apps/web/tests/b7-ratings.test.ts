import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import {
  adminAuditLog, complaints, listings, loginAttempts, notifications, orders, ratings, stores, users, vendorStats,
} from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { advanceClock, setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { login } from '@/server/services/auth';
import { addToCart } from '@/server/services/cart';
import { checkout, confirmReceived, fulfilOrder, markOrderPaid, orderView } from '@/server/services/orders';
import {
  decideComplaint, fileComplaint, flaggedStores, listComplaints, listStoreRatings, rateOrder, removeRating, replyOnce, updateRating,
} from '@/server/services/ratings';
import { createReport, listReports, resolveReport, blockStore, unblockStore } from '@/server/services/reports';
import { bayes, isTopSeller, recomputeStats } from '@/server/services/vendorStats';
import { roundedSales, storeBanner } from '@/server/services/storesPublic';
import { buyerListingDetail, feedQuery, getFeed } from '@/server/services/feed';
import { runJob } from '@/server/services/jobs';
import { refreshBaseScoresForStore } from '@/server/services/feedScore';
import * as rateRoute from '@/app/api/v1/orders/[id]/rating/route';
import * as storeRoute from '@/app/api/v1/stores/[id]/route';
import * as adminComplaints from '@/app/api/admin/complaints/route';
import * as adminReports from '@/app/api/admin/reports/route';

type Vendor = Awaited<ReturnType<typeof makeVendor>>;
type Buyer = Awaited<ReturnType<typeof makeBuyer>>;

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 140)}`; }
};
let n = 0;

async function completed(vendor: Vendor, buyer: Buyer) {
  const listing = await liveListing(vendor, { qty: 50, crop: ['Tomato', 'Mango', 'Okra', 'Onion', 'Cabbage'][n++ % 5] });
  await addToCart(buyer.user, { optionId: listing.options[0].id, quantity: 1 });
  const order = await checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'pickup' }, `rate-test-key-${Date.now()}-${n++}`);
  await db.transaction((tx) => markOrderPaid(tx, order.id));
  await fulfilOrder(vendor.user, order.id);
  await confirmReceived(buyer.user, order.id);
  return { orderId: order.id, listingId: listing.id };
}

/** An already completed order row + a rating, written directly (for statistics tests with many raters). */
async function fakeRating(storeId: string, buyerUserId: string, stars: number, createdAt?: Date) {
  const [o] = await db.insert(orders).values({
    buyerUserId, storeId, status: 'completed', subtotalMinor: 100, discountMinor: 0, totalMinor: 100, fulfilmentMethod: 'pickup',
    idempotencyKey: `fake-${Math.random().toString(36).slice(2)}-${n++}`, completedAt: new Date(),
  }).returning();
  const [r] = await db.insert(ratings).values({ orderId: o.id, storeId, buyerUserId, stars, ...(createdAt ? { createdAt } : {}) }).returning();
  return r;
}

async function raters(count: number) {
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const u = await createUser({ role: 'buyer' });
    await db.update(users).set({ createdAt: new Date('2026-01-01T00:00:00Z') }).where(eq(users.id, u.userId)); // old accounts
    out.push(u.userId);
  }
  return out;
}

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const s = await adminSession(a, `10.98.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
  return { s, admin: await getAdminUser(s.request('GET')) };
}

beforeEach(async () => { await resetAndSeed(); n = 0; });

describe('who can rate (RF-03)', () => {
  it('only the buyer, only after the order is completed, once per order', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer(); const other = await makeBuyer();
    const listing = await liveListing(vendor, { qty: 20 });
    await addToCart(buyer.user, { optionId: listing.options[0].id, quantity: 1 });
    const order = await checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'pickup' }, 'rating-flow-key-1');
    expect(await code(rateOrder(buyer.user, order.id, { stars: 5 }))).toBe('NOT_COMPLETED'); // pending
    await db.transaction((tx) => markOrderPaid(tx, order.id));
    expect(await code(rateOrder(buyer.user, order.id, { stars: 5 }))).toBe('NOT_COMPLETED'); // paid
    await fulfilOrder(vendor.user, order.id);
    expect(await code(rateOrder(buyer.user, order.id, { stars: 5 }))).toBe('NOT_COMPLETED'); // handed over
    await confirmReceived(buyer.user, order.id);
    expect((await orderView(buyer.user, order.id)).canRate).toBe(true);
    expect(await code(rateOrder(other.user, order.id, { stars: 5 }))).toBe('NOT_FOUND');      // not their order
    expect(await code(rateOrder(vendor.user, order.id, { stars: 5 }))).toBe('NOT_FOUND');
    await expect(rateOrder(buyer.user, order.id, { stars: 6 })).rejects.toThrow();
    await expect(rateOrder(buyer.user, order.id, { stars: 4.5 })).rejects.toThrow();
    await expect(rateOrder(buyer.user, order.id, { stars: 4, comment: 'x'.repeat(501) })).rejects.toThrow();
    const r = await rateOrder(buyer.user, order.id, { stars: 4, comment: 'Good tomatoes' });
    expect(r.stars).toBe(4);
    expect(await code(rateOrder(buyer.user, order.id, { stars: 5 }))).toBe('ALREADY_RATED');
    expect((await orderView(buyer.user, order.id)).canRate).toBe(false);
    expect((await orderView(buyer.user, order.id)).rating).toMatchObject({ stars: 4 });
    expect((await db.select().from(notifications)).some((x) => x.userId === vendor.userId && x.type === 'rating_received')).toBe(true);
  });

  it('nobody can rate their own store (same person with both roles)', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    await db.update(orders).set({ buyerUserId: vendor.userId }).where(eq(orders.id, orderId)); // the vendor "bought" from themselves
    expect(await code(rateOrder(vendor.user, orderId, { stars: 5 }))).toBe('FORBIDDEN');
  });

  it('limits rating writes to 10 per day', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    await db.insert(loginAttempts).values(Array.from({ length: 10 }, () => ({ kind: 'rating', identifier: buyer.userId, success: true })));
    expect(await code(rateOrder(buyer.user, orderId, { stars: 5 }))).toBe('RATE_LIMITED');
  });

  it('a rating can be changed for 7 days, then it is locked; only by its author', async () => {
    setClock('2026-10-01T10:00:00Z');
    const vendor = await makeVendor(); const buyer = await makeBuyer(); const other = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    const r = await rateOrder(buyer.user, orderId, { stars: 2, comment: 'Not great' });
    expect(await code(updateRating(other.user, r.id, { stars: 5 }))).toBe('NOT_FOUND');
    expect((await updateRating(buyer.user, r.id, { stars: 4 })).stars).toBe(4);
    expect((await db.select().from(vendorStats))[0].avgRating).toBe(4);
    // createdAt comes from the database clock (real time), so move the fake clock relative to it, not to a fixed hour
    setClock(new Date(new Date(r.createdAt).getTime() + 7 * 86_400_000 + 60_000));
    expect(await code(updateRating(buyer.user, r.id, { stars: 5 }))).toBe('RATING_LOCKED');
  });

  it('the vendor can reply once; other vendors cannot', async () => {
    const vendor = await makeVendor(); const other = await makeVendor(); const buyer = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    const r = await rateOrder(buyer.user, orderId, { stars: 3 });
    expect(await code(replyOnce(other.user, r.id, { text: 'Hello' }))).toBe('NOT_FOUND');
    expect(await code(replyOnce(buyer.user, r.id, { text: 'Hello' }))).toBe('NOT_FOUND');
    await expect(replyOnce(vendor.user, r.id, { text: '' })).rejects.toThrow();
    await replyOnce(vendor.user, r.id, { text: 'Thank you, we will improve.' });
    expect(await code(replyOnce(vendor.user, r.id, { text: 'One more thing' }))).toBe('ALREADY_REPLIED');
    const list = await listStoreRatings(vendor.storeId!);
    expect(list.items[0]).toMatchObject({ stars: 3, buyerName: 'Buyer Bee', reply: { text: 'Thank you, we will improve.' } });
    expect(JSON.stringify(list)).not.toMatch(/phone|email|@/);
  });
});

describe('statistics and Top Seller (RF-22)', () => {
  it('Bayesian score ranks fifty 4.8 ratings above one 5.0', () => {
    expect(bayes(240, 50)).toBeGreaterThan(bayes(5, 1));
    expect(bayes(0, 0)).toBe(4);
  });

  it('the rule is exact: 10 ratings, 5 raters, 4.5 average, no upheld complaint, active store', () => {
    const ok = { ratingCount: 10, distinctRaters: 5, avgRating: 4.5, upheld30d: 0, storeActive: true, vendorActive: true };
    expect(isTopSeller(ok)).toBe(true);
    expect(isTopSeller({ ...ok, ratingCount: 9 })).toBe(false);
    expect(isTopSeller({ ...ok, distinctRaters: 4 })).toBe(false);
    expect(isTopSeller({ ...ok, avgRating: 4.49 })).toBe(false);
    expect(isTopSeller({ ...ok, upheld30d: 1 })).toBe(false);
    expect(isTopSeller({ ...ok, storeActive: false })).toBe(false);
    expect(isTopSeller({ ...ok, vendorActive: false })).toBe(false);
  });

  it('turns on at exactly 10 ratings from 5 buyers at 4.6 and off when a complaint is upheld or a rating is removed', async () => {
    const vendor = await makeVendor();
    const people = await raters(5);
    const stars = [5, 5, 5, 5, 4, 5, 4, 5, 4, 5]; // total 47 over 10 = 4.7
    const rows = [];
    for (let i = 0; i < 9; i++) rows.push(await fakeRating(vendor.storeId!, people[i % 5], stars[i]));
    await recomputeStats(db, vendor.storeId!);
    let st = (await db.select().from(vendorStats))[0];
    expect(st.ratingCount).toBe(9);
    expect(st.topSeller).toBe(false); // 9 ratings is not enough
    rows.push(await fakeRating(vendor.storeId!, people[0], stars[9]));
    await recomputeStats(db, vendor.storeId!);
    st = (await db.select().from(vendorStats))[0];
    expect(st).toMatchObject({ ratingCount: 10, distinctRaters: 5, topSeller: true });
    expect(st.avgRating).toBeCloseTo(4.7, 5);
    expect(st.bayesScore).toBeCloseTo((5 * 4 + 47) / 15, 5);
    // 4 raters only
    const four = await makeVendor();
    const p4 = await raters(4);
    for (let i = 0; i < 10; i++) await fakeRating(four.storeId!, p4[i % 4], 5);
    await recomputeStats(db, four.storeId!);
    expect((await db.select().from(vendorStats).where(eq(vendorStats.storeId, four.storeId!)))[0].topSeller).toBe(false);

    // an upheld complaint switches the tag off
    const { admin } = await adminWith(['ratings.moderate']);
    const buyer = await makeBuyer();
    const done = await completed(vendor, buyer);
    const [c] = await db.insert(complaints).values({ orderId: done.orderId, storeId: vendor.storeId!, buyerUserId: buyer.userId, note: 'Not fresh' }).returning();
    await decideComplaint(admin, c.id, { decision: 'upheld', note: 'Photos show old produce' }, meta());
    st = (await db.select().from(vendorStats).where(eq(vendorStats.storeId, vendor.storeId!)))[0];
    expect(st.upheldComplaints30d).toBe(1);
    expect(st.topSeller).toBe(false);

    // the complaint ages out after 30 days (the hourly job recomputes)
    advanceClock(31 * 86_400_000);
    await runJob('vendor-stats');
    st = (await db.select().from(vendorStats).where(eq(vendorStats.storeId, vendor.storeId!)))[0];
    expect(st.upheldComplaints30d).toBe(0);
    expect(st.topSeller).toBe(true);

    // removing an abusive 5 star leaves 9 ratings: off again
    await removeRating(admin, rows[0].id, 'This rating came from a fake account', meta());
    st = (await db.select().from(vendorStats).where(eq(vendorStats.storeId, vendor.storeId!)))[0];
    expect(st.ratingCount).toBe(9);
    expect(st.topSeller).toBe(false);
  });

  it('flags a burst of 5 star ratings from brand new accounts for admin review', async () => {
    const vendor = await makeVendor();
    for (let i = 0; i < 5; i++) {
      const u = await createUser({ role: 'buyer' }); // created just now: a new account
      await fakeRating(vendor.storeId!, u.userId, 5);
    }
    await recomputeStats(db, vendor.storeId!);
    expect((await db.select().from(vendorStats))[0].burstFlag).toBe(true);
    expect((await flaggedStores()).map((s) => s.storeId)).toEqual([vendor.storeId]);
    const calm = await makeVendor();
    const old = await raters(5);
    for (const u of old) await fakeRating(calm.storeId!, u, 5);
    await recomputeStats(db, calm.storeId!);
    expect((await db.select().from(vendorStats).where(eq(vendorStats.storeId, calm.storeId!)))[0].burstFlag).toBe(false);
  });

  it('ratings and Top Seller change the feed: trust shows in the card and a better store ranks higher', async () => {
    const good = await makeVendor(); const plain = await makeVendor(); const buyer = await makeBuyer();
    const a = await liveListing(good, { crop: 'Cabbage' });
    const b = await liveListing(plain, { crop: 'Cabbage' });
    await db.update(stores).set({ createdAt: new Date('2026-01-01T00:00:00Z') }).where(eq(stores.id, good.storeId!));
    await db.update(stores).set({ createdAt: new Date('2026-01-01T00:00:00Z') }).where(eq(stores.id, plain.storeId!));
    for (const id of [good.storeId!, plain.storeId!]) await refreshBaseScoresForStore(db, id); // no new vendor boost for either
    const people = await raters(5);
    for (let i = 0; i < 10; i++) await fakeRating(good.storeId!, people[i % 5], 5);
    await recomputeStats(db, good.storeId!);
    const res = await getFeed(buyer.user, feedQuery.parse({}));
    const items = res.items.filter((i) => i.type === 'listing');
    expect(items.map((i) => (i.type === 'listing' ? i.id : ''))).toEqual([a.id, b.id]);
    expect(items[0]).toMatchObject({ store: { topSeller: true, rating: { average: 5, count: 10 } } });
    expect(items[1]).toMatchObject({ store: { topSeller: false, rating: null } });
    const [la] = await db.select().from(listings).where(eq(listings.id, a.id));
    const [lb] = await db.select().from(listings).where(eq(listings.id, b.id));
    expect(la.baseScore).toBeGreaterThan(lb.baseScore);
  });
});

describe('admin moderation of ratings (RF-37)', () => {
  it('removal needs a reason, is audited, recomputes the stats, and works once', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    const r = await rateOrder(buyer.user, orderId, { stars: 1, comment: 'Rude abusive revenge text' });
    const { admin, s } = await adminWith(['ratings.moderate']);
    expect((await db.select().from(vendorStats))[0].ratingCount).toBe(1);
    await expect(removeRating(admin, r.id, 'bad', meta())).rejects.toThrow();
    await removeRating(admin, r.id, 'Abusive language, not about the produce', meta());
    expect((await db.select().from(vendorStats))[0]).toMatchObject({ ratingCount: 0, avgRating: 0 });
    expect(await code(removeRating(admin, r.id, 'Trying to remove it again later', meta()))).toBe('ALREADY_REMOVED');
    expect((await listStoreRatings(vendor.storeId!)).items).toHaveLength(0);
    const audit = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'rating.remove'));
    expect(audit).toHaveLength(1);
    expect(audit[0].reason).toContain('Abusive');
    expect(await code(updateRating(buyer.user, r.id, { stars: 5 }))).toBe('NOT_FOUND'); // a removed rating cannot be edited back
    const no = await createAdminUser({ permissions: ['catalog.manage'] });
    expect((await adminComplaints.GET((await adminSession(no, '10.99.0.1')).request('GET'))).status).toBe(403);
    expect((await adminComplaints.GET(s.request('GET'))).status).toBe(200);
  });
});

describe('"not as fresh as said" complaints', () => {
  it('after hand over only, once per order; nothing happens until an admin upholds it', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer(); const other = await makeBuyer();
    const listing = await liveListing(vendor, { qty: 20 });
    await addToCart(buyer.user, { optionId: listing.options[0].id, quantity: 1 });
    const order = await checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'pickup' }, 'complaint-key-0001');
    expect(await code(fileComplaint(buyer.user, order.id, { note: 'Too early' }))).toBe('NOT_HANDED_OVER');
    await db.transaction((tx) => markOrderPaid(tx, order.id));
    await fulfilOrder(vendor.user, order.id);
    expect(await code(fileComplaint(other.user, order.id, {}))).toBe('NOT_FOUND');
    const c = await fileComplaint(buyer.user, order.id, { note: 'The tomatoes were soft' });
    expect(c.status).toBe('open');
    expect(await code(fileComplaint(buyer.user, order.id, {}))).toBe('ALREADY_REPORTED');
    await recomputeStats(db, vendor.storeId!);
    expect((await db.select().from(vendorStats))[0].upheldComplaints30d).toBe(0); // open complaints never punish
    expect((await listComplaints('open')).map((x) => x.id)).toEqual([c.id]);
  });

  it('upheld lowers the vendor feed score; dismissed changes nothing; a complaint is decided once', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const done = await completed(vendor, buyer);
    const second = await completed(vendor, buyer);
    const { admin } = await adminWith(['ratings.moderate']);
    const [before] = await db.select().from(listings).where(eq(listings.id, done.listingId));
    const c1 = await fileComplaint(buyer.user, done.orderId, { note: 'Old produce' });
    const c2 = await fileComplaint(buyer.user, second.orderId, { note: 'Changed my mind' });
    await expect(decideComplaint(admin, c1.id, { decision: 'maybe' }, meta())).rejects.toThrow();
    await decideComplaint(admin, c2.id, { decision: 'dismissed', note: 'Not a freshness issue' }, meta());
    let [after] = await db.select().from(listings).where(eq(listings.id, done.listingId));
    expect(after.baseScore).toBeCloseTo(before.baseScore, 5);
    await decideComplaint(admin, c1.id, { decision: 'upheld', note: 'Confirmed by photos' }, meta());
    [after] = await db.select().from(listings).where(eq(listings.id, done.listingId));
    expect(before.baseScore - after.baseScore).toBeCloseTo(0.05, 5); // penalty 0.05 per upheld complaint
    expect(await code(decideComplaint(admin, c1.id, { decision: 'dismissed' }, meta()))).toBe('ALREADY_DECIDED');
    expect((await db.select().from(notifications)).filter((x) => x.type === 'complaint_upheld')).toHaveLength(1);
    expect((await db.select().from(adminAuditLog)).filter((a) => a.action.startsWith('complaint.'))).toHaveLength(2);
  });
});

describe('reports and blocks (RF-42)', () => {
  it('validates targets and refuses reporting yourself; one open report per target', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const done = await completed(vendor, buyer);
    const rating = await rateOrder(buyer.user, done.orderId, { stars: 1 });
    const stranger = await makeBuyer();
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(await code(createReport(buyer.user, { targetType: 'listing', targetId: missing, reason: 'fake' }))).toBe('NOT_FOUND');
    expect((await createReport(buyer.user, { targetType: 'listing', targetId: done.listingId, reason: 'not_fresh', note: 'Old' })).status).toBe('open');
    expect(await code(createReport(buyer.user, { targetType: 'listing', targetId: done.listingId, reason: 'fake' }))).toBe('ALREADY_REPORTED');
    expect(await code(createReport(vendor.user, { targetType: 'listing', targetId: done.listingId, reason: 'fake' }))).toBe('FORBIDDEN');
    expect(await code(createReport(vendor.user, { targetType: 'vendor', targetId: vendor.storeId!, reason: 'fake' }))).toBe('FORBIDDEN');
    expect(await code(createReport(stranger.user, { targetType: 'vendor', targetId: vendor.storeId!, reason: 'unsafe' }))).toBe('ok');
    expect(await code(createReport(buyer.user, { targetType: 'rating', targetId: rating.id, reason: 'abusive' }))).toBe('FORBIDDEN'); // own rating
    expect(await code(createReport(vendor.user, { targetType: 'rating', targetId: rating.id, reason: 'abusive' }))).toBe('ok');
    // vendors can report a buyer they traded with, nobody else can
    expect(await code(createReport(vendor.user, { targetType: 'buyer', targetId: buyer.userId, reason: 'abusive' }))).toBe('ok');
    expect(await code(createReport(vendor.user, { targetType: 'buyer', targetId: stranger.userId, reason: 'abusive' }))).toBe('NOT_FOUND');
    expect(await code(createReport(buyer.user, { targetType: 'buyer', targetId: stranger.userId, reason: 'abusive' }))).toBe('FORBIDDEN');
    await expect(createReport(buyer.user, { targetType: 'listing', targetId: done.listingId, reason: 'because' })).rejects.toThrow();
  });

  it('admins action or dismiss with an audit row; people who are always dismissed get limited', async () => {
    const vendor = await makeVendor(); const reporter = await makeBuyer();
    const { admin, s } = await adminWith(['ratings.moderate']);
    const listing = await liveListing(vendor, { qty: 5 });
    const r1 = await createReport(reporter.user, { targetType: 'listing', targetId: listing.id, reason: 'fake' });
    expect(await code(resolveReport(admin, r1.id, { status: 'maybe' }, meta()))).toMatch(/other:/);
    await resolveReport(admin, r1.id, { status: 'dismissed', note: 'Looks fine' }, meta());
    expect(await code(resolveReport(admin, r1.id, { status: 'actioned' }, meta()))).toBe('ALREADY_HANDLED');
    expect((await db.select().from(adminAuditLog)).filter((a) => a.action === 'report.dismissed')).toHaveLength(1);
    expect((await listReports('open'))).toHaveLength(0);
    // five dismissed reports in 30 days: only one new report per day
    const targets = [];
    for (let i = 0; i < 5; i++) targets.push(await liveListing(vendor, { crop: ['Mango', 'Okra', 'Onion', 'Lime', 'Guava'][i], qty: 5 }));
    for (let i = 0; i < 4; i++) {
      const r = await createReport(reporter.user, { targetType: 'listing', targetId: targets[i].id, reason: 'fake' });
      await resolveReport(admin, r.id, { status: 'dismissed' }, meta());
    }
    await db.delete(loginAttempts); // a new day for the daily counter
    expect(await code(createReport(reporter.user, { targetType: 'listing', targetId: targets[4].id, reason: 'fake' }))).toBe('ok');
    expect(await code(createReport(reporter.user, { targetType: 'listing', targetId: listing.id, reason: 'fake' }))).toBe('RATE_LIMITED');
    expect((await adminReports.GET(s.request('GET'))).status).toBe(200);
  });

  it('limits reports to 10 per day', async () => {
    const vendor = await makeVendor(); const reporter = await makeBuyer();
    const listing = await liveListing(vendor, { qty: 5 });
    await db.insert(loginAttempts).values(Array.from({ length: 10 }, () => ({ kind: 'report', identifier: reporter.userId, success: true })));
    expect(await code(createReport(reporter.user, { targetType: 'listing', targetId: listing.id, reason: 'fake' }))).toBe('RATE_LIMITED');
  });

  it('a buyer can block a vendor: their produce disappears from the feed and detail; unblock brings it back', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer(); const other = await makeBuyer();
    const listing = await liveListing(vendor);
    const ids = async (b: Buyer) => (await getFeed(b.user, feedQuery.parse({}))).items.map((i) => (i.type === 'listing' ? i.id : ''));
    expect(await ids(buyer)).toContain(listing.id);
    expect(await code(blockStore(vendor.user, vendor.storeId!))).toBe('FORBIDDEN');
    await blockStore(buyer.user, vendor.storeId!);
    expect(await ids(buyer)).not.toContain(listing.id);
    expect(await code(buyerListingDetail(buyer.user, listing.id))).toBe('NOT_FOUND');
    expect(await ids(other)).toContain(listing.id); // only for the buyer who blocked
    await unblockStore(buyer.user, vendor.storeId!);
    expect(await ids(buyer)).toContain(listing.id);
  });
});

describe('store page and routes', () => {
  it('shows the banner for public stores only, with rounded sales and the Top Seller tag', async () => {
    expect(roundedSales(7)).toBe('7');
    expect(roundedSales(52)).toBe('50+');
    expect(roundedSales(130)).toBe('130+');
    const vendor = await makeVendor(); const pending = await makeVendor({ approved: false });
    const people = await raters(5);
    for (let i = 0; i < 10; i++) await fakeRating(vendor.storeId!, people[i % 5], 5);
    await recomputeStats(db, vendor.storeId!);
    const banner = await storeBanner(vendor.storeId!);
    expect(banner).toMatchObject({ name: 'Vee Farm', topSeller: true, rating: { average: 5, count: 10 }, completedSales: '10+', district: 'Kambia' });
    expect(await code(storeBanner(pending.storeId!))).toBe('NOT_FOUND');
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, vendor.userId));
    expect(await code(storeBanner(vendor.storeId!))).toBe('NOT_FOUND');
  });

  it('rating and store routes over HTTP handlers', async () => {
    const vendor = await makeVendor(); const buyer = await makeBuyer();
    const { orderId } = await completed(vendor, buyer);
    const { accessToken } = await login({ identifier: buyer.email!, password: PASSWORD }, meta('10.77.0.1'));
    const auth = { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' };
    const bad = await rateRoute.POST(new Request('http://x/y', { method: 'POST', headers: auth, body: JSON.stringify({ stars: 9 }) }), { params: Promise.resolve({ id: orderId }) });
    expect(bad.status).toBe(422);
    const ok = await rateRoute.POST(new Request('http://x/y', { method: 'POST', headers: auth, body: JSON.stringify({ stars: 5, comment: 'Great' }) }), { params: Promise.resolve({ id: orderId }) });
    expect(ok.status).toBe(201);
    const store = await storeRoute.GET(new Request('http://x/y', { headers: auth }), { params: Promise.resolve({ id: vendor.storeId! }) });
    expect((await store.json()).store.rating).toEqual({ average: 5, count: 1 });
    expect((await storeRoute.GET(new Request('http://x/y'), { params: Promise.resolve({ id: vendor.storeId! }) })).status).toBe(200); // public: a guest may look at a store
  });
});
