import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, meta, PASSWORD, createUser } from './helpers/factories';
import { cropByName, districtId, liveListing, makeBuyer, makeVendor, unitByCode } from './helpers/vendors';
import {
  buyerBlocks, buyerCropAffinity, cropCategories, cropPopularity, listings, locations, promotions, stores, userEvents, users, vendorStats,
} from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { advanceClock, setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { login } from '@/server/services/auth';
import { buyerListingDetail, diversify, feedQuery, getFeed, paramsFromSearch } from '@/server/services/feed';
import { complaintPenalty, newVendorBoost, recomputeBaseScores, trustScore } from '@/server/services/feedScore';
import { cleanupEvents, recordEvent, refreshAffinity } from '@/server/services/events';
import { createPromotion, listPromotions, promoLifecycle, updatePromotion } from '@/server/services/promotions';
import { markSoldOut, pauseListing } from '@/server/services/listings';
import { runJob } from '@/server/services/jobs';
import * as feedRoute from '@/app/api/v1/feed/route';
import * as adminPromos from '@/app/api/admin/promotions/route';

type Buyer = Awaited<ReturnType<typeof makeBuyer>>;
// Like the route: list filters (category, crop, freshness) are always lists
const LISTS = ['category', 'crop', 'freshness'];
const feed = (b: Buyer, params: Record<string, unknown> = {}) => {
  const p = { ...params };
  for (const k of LISTS) if (typeof p[k] === 'string') p[k] = [p[k]];
  return getFeed(b.user, feedQuery.parse(p));
};
const listingIds = (r: Awaited<ReturnType<typeof getFeed>>) => r.items.filter((i) => i.type === 'listing').map((i) => i.id);
const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 120)}`; }
};
let adminIp = 0;
async function promoAdmin() {
  const a = await createAdminUser({ permissions: ['promos.manage'] });
  const s = await adminSession(a, `10.90.0.${++adminIp}`);
  return { admin: await getAdminUser(s.request('GET')), s };
}
const inDays = (n: number) => new Date(Date.now() + n * 86_400_000);

beforeEach(async () => { await resetAndSeed(); adminIp = 0; });

describe('hard filters: only things a buyer may really buy', () => {
  it('hides sold out, expired (even if the job did not run), paused, draft, suspended, blocked and hidden stores', async () => {
    setClock('2026-10-01T10:00:00Z');
    const buyer = await makeBuyer();
    const a = await makeVendor();
    const ok = await liveListing(a);
    const soldOut = await liveListing(a, { crop: 'Mango' });
    await markSoldOut(a.user, soldOut.id);
    const paused = await liveListing(a, { crop: 'Okra' });
    await pauseListing(a.user, paused.id);
    await liveListing(a, { crop: 'Cabbage', publish: false }); // draft
    const expiring = await liveListing(a, { crop: 'Guava', daysAgo: 0 }); // 4 day shelf life
    const suspendedStore = await makeVendor();
    await liveListing(suspendedStore, { crop: 'Lime' });
    await db.update(stores).set({ status: 'suspended' }).where(eq(stores.id, suspendedStore.storeId!));
    const blockedUser = await makeVendor();
    await liveListing(blockedUser, { crop: 'Carrot' });
    await db.update(users).set({ status: 'blocked' }).where(eq(users.id, blockedUser.userId));
    const buyerBlocked = await makeVendor();
    await liveListing(buyerBlocked, { crop: 'Onion' });
    await db.insert(buyerBlocks).values({ buyerUserId: buyer.userId, storeId: buyerBlocked.storeId! });

    expect(listingIds(await feed(buyer)).sort()).toEqual([ok.id, expiring.id].sort());
    setClock('2026-10-06T10:00:00Z'); // guava (4 days) and tomato (5 days) are past their shelf life; no job has run
    expect(listingIds(await feed(buyer))).toEqual([]);
  });
});

describe('ranking', () => {
  it('fresher beats older, closer beats farther (district, then province), all else equal', async () => {
    const buyer = await makeBuyer('Kambia');
    const v1 = await makeVendor(); const v2 = await makeVendor(); const v3 = await makeVendor();
    const old = await liveListing(v1, { crop: 'Cabbage', daysAgo: 6 }); // 10 day shelf life
    const fresh = await liveListing(v2, { crop: 'Cabbage', daysAgo: 0 });
    expect(listingIds(await feed(buyer))).toEqual([fresh.id, old.id]);

    const near = await liveListing(v1, { crop: 'Yam', district: 'Kambia' });
    const sameProvince = await liveListing(v2, { crop: 'Yam', district: 'Port Loko' });
    const far = await liveListing(v3, { crop: 'Yam', district: 'Bo' });
    const yam = listingIds(await feed(buyer, { crop: (await cropByName('Yam')).id })).filter((id) => [near.id, sameProvince.id, far.id].includes(id));
    expect(yam).toEqual([near.id, sameProvince.id, far.id]);
  });

  it('interest: a buyer who looked at a crop sees more of it; a new buyer gets the popular crops', async () => {
    const v = await makeVendor();
    const mango = await liveListing(v, { crop: 'Mango' });
    const orange = await liveListing(v, { crop: 'Orange' });
    const buyer = await makeBuyer();
    const before = listingIds(await feed(buyer));
    const winnerFirst = before[0] === mango.id ? orange.id : mango.id; // look at the one currently second
    for (let i = 0; i < 3; i++) await recordEvent(buyer.user, { listingId: winnerFirst, type: 'view' });
    expect(listingIds(await feed(buyer))[0]).toBe(winnerFirst);

    // a brand new buyer with no history follows what everyone else looks at (7 day popularity)
    const others = [await makeBuyer(), await makeBuyer()];
    for (const o of others) for (let i = 0; i < 4; i++) await recordEvent(o.user, { listingId: orange.id, type: 'cart_add' });
    await db.delete(buyerCropAffinity);
    await refreshAffinity();
    const newcomer = await makeBuyer();
    expect(listingIds(await feed(newcomer))[0]).toBe(orange.id);
  });

  it('new vendor boost fades over 14 days or after 5 listings; complaints and trust change the score', () => {
    const created = new Date('2026-10-01T00:00:00Z');
    const at = (days: number) => new Date(created.getTime() + days * 86_400_000);
    expect(newVendorBoost(created, 1, at(0))).toBeCloseTo(0.05, 5);
    expect(newVendorBoost(created, 1, at(7))).toBeCloseTo(0.025, 5);
    expect(newVendorBoost(created, 1, at(14))).toBe(0);
    expect(newVendorBoost(created, 6, at(1))).toBe(0);
    expect(complaintPenalty(1)).toBeCloseTo(0.05, 5);
    expect(complaintPenalty(9)).toBeCloseTo(0.15, 5);
    expect(trustScore(null, false)).toBe(0.5);
    expect(trustScore(null, true)).toBeCloseTo(0.55, 5);
    expect(trustScore({ ratingCount: 50, bayesScore: 4.8 }, false)).toBeCloseTo(0.96, 5);
    expect(trustScore({ ratingCount: 50, bayesScore: 4.99 }, true)).toBe(1);
  });

  it('a better vendor outranks a worse one with the same produce (rating, complaints)', async () => {
    const buyer = await makeBuyer();
    const good = await makeVendor(); const bad = await makeVendor();
    const g = await liveListing(good, { crop: 'Cabbage' });
    const b = await liveListing(bad, { crop: 'Cabbage' });
    await db.update(stores).set({ createdAt: new Date('2026-01-01T00:00:00Z') }).where(sql`true`); // no new vendor boost for either
    await db.insert(vendorStats).values([
      { storeId: good.storeId!, ratingCount: 50, ratingSum: 240, avgRating: 4.8, distinctRaters: 40, bayesScore: 4.8 },
      { storeId: bad.storeId!, ratingCount: 10, ratingSum: 30, avgRating: 3, distinctRaters: 8, bayesScore: 3.6, upheldComplaints30d: 3 },
    ]);
    await recomputeBaseScoresNow();
    expect(listingIds(await feed(buyer))).toEqual([g.id, b.id]);
  });

  it('a brand new vendor outranks an old vendor with the same produce, and loses the lead after 14 days (RF-05)', async () => {
    setClock('2026-10-01T10:00:00Z');
    const buyer = await makeBuyer();
    const old = await makeVendor(); const fresh = await makeVendor();
    const o = await liveListing(old, { crop: 'Cabbage' });
    const n = await liveListing(fresh, { crop: 'Cabbage' });
    await db.update(stores).set({ createdAt: new Date('2026-01-01T00:00:00Z') }).where(eq(stores.id, old.storeId!));
    await db.update(stores).set({ createdAt: new Date('2026-10-01T10:00:00Z') }).where(eq(stores.id, fresh.storeId!));
    await recomputeBaseScoresNow();
    expect(listingIds(await feed(buyer))).toEqual([n.id, o.id]); // the boost puts the new vendor first
    const [oldRow] = await db.select().from(listings).where(eq(listings.id, o.id));
    const [newRow] = await db.select().from(listings).where(eq(listings.id, n.id));
    expect(newRow.baseScore - oldRow.baseScore).toBeCloseTo(0.05, 3);
    setClock('2026-10-16T10:00:00Z'); // 15 days later: the boost is gone
    await db.update(listings).set({ baseScoreAt: null }).where(sql`true`);
    await recomputeBaseScoresNow();
    const [oldAfter] = await db.select().from(listings).where(eq(listings.id, o.id));
    const [newAfter] = await db.select().from(listings).where(eq(listings.id, n.id));
    expect(Math.abs(newAfter.baseScore - oldAfter.baseScore)).toBeLessThan(0.001);
  });

  it('base_score is stored on publish and refreshed by the job when it is old', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const l = await liveListing(v);
    const [row] = await db.select().from(listings).where(eq(listings.id, l.id));
    expect(row.baseScore).toBeGreaterThan(0.3);
    expect(row.baseScoreAt).not.toBeNull();
    advanceClock(2 * 3_600_000);
    expect(await recomputeBaseScores(500)).toBe(1);
    const [row2] = await db.select().from(listings).where(eq(listings.id, l.id));
    expect(row2.baseScore).toBeLessThan(row.baseScore); // two hours fresher-lost
    expect(await recomputeBaseScores(500)).toBe(0);
  });
});

async function recomputeBaseScoresNow() {
  const { refreshBaseScoresForStore } = await import('@/server/services/feedScore');
  for (const s of await db.select().from(stores)) await refreshBaseScoresForStore(db, s.id);
}

describe('diversity (RF-23)', () => {
  type R = { id: number; store_id: string; crop_id: string | null };
  const rows = (spec: Array<[string, string | null]>): R[] => spec.map(([s, c], i) => ({ id: i, store_id: s, crop_id: c }));

  it('never puts more than 2 from one vendor in a row, and keeps every item', () => {
    const input = rows([['A', 'x1'], ['A', 'x2'], ['A', 'x3'], ['A', 'x4'], ['A', 'x5'], ['B', 'y1'], ['C', 'z1'], ['B', 'y2'], ['C', 'z2'], ['B', 'y3'], ['C', 'z3']]);
    const out = diversify(input);
    expect(out).toHaveLength(input.length);
    expect(new Set(out.map((r) => r.id)).size).toBe(input.length);
    for (let i = 2; i < out.length; i++) {
      const run = out[i].store_id === out[i - 1].store_id && out[i].store_id === out[i - 2].store_id;
      if (run) expect(out.slice(i).every((r) => r.store_id === out[i].store_id)).toBe(true); // only allowed when nothing else is left
    }
    expect(out.slice(0, 8).filter((r, i, a) => i >= 2 && r.store_id === a[i - 1].store_id && r.store_id === a[i - 2].store_id)).toHaveLength(0);
  });

  it('limits the same crop to 3 in 10, and skips the rules with fewer than 10 candidates', () => {
    const many = rows(Array.from({ length: 12 }, (_, i): [string, string] => [i % 2 ? 'B' : 'C', i < 5 ? 'tomato' : `crop${i}`]));
    const out = diversify(many);
    expect(out.slice(0, 10).filter((r) => r.crop_id === 'tomato').length).toBeLessThanOrEqual(3);
    const few = rows([['A', 'x'], ['A', 'x'], ['A', 'x'], ['B', 'y']]);
    expect(diversify(few)).toEqual(few); // fewer than 10: untouched
  });

  it('the feed itself spreads one busy vendor out', async () => {
    const buyer = await makeBuyer();
    const busy = await makeVendor(); const b = await makeVendor(); const c = await makeVendor();
    const crops = ['Tomato', 'Mango', 'Okra', 'Onion', 'Cabbage', 'Cucumber'];
    const vendorOf = new Map<string, string>();
    for (const cr of crops) vendorOf.set((await liveListing(busy, { crop: cr })).id, 'busy');
    for (const cr of ['Lime', 'Guava', 'Avocado']) vendorOf.set((await liveListing(b, { crop: cr })).id, 'b');
    for (const cr of ['Carrot', 'Lettuce', 'Pumpkin']) vendorOf.set((await liveListing(c, { crop: cr })).id, 'c');
    const ids = listingIds(await feed(buyer));
    expect(ids).toHaveLength(12);
    for (let i = 2; i < 8; i++) expect(!(vendorOf.get(ids[i]) === vendorOf.get(ids[i - 1]) && vendorOf.get(ids[i]) === vendorOf.get(ids[i - 2]))).toBe(true);
  });
});

describe('promo slots (RF-27)', () => {
  async function organic(n: number) {
    const crops = ['Tomato', 'Mango', 'Okra', 'Onion', 'Cabbage', 'Cucumber', 'Lime', 'Guava', 'Avocado', 'Carrot', 'Lettuce', 'Pumpkin', 'Banana', 'Orange'];
    const vendors = [await makeVendor(), await makeVendor(), await makeVendor(), await makeVendor()];
    const out = [];
    for (let i = 0; i < n; i++) out.push(await liveListing(vendors[i % 4], { crop: crops[i % crops.length] }));
    return { vendors, out };
  }
  const startNow = () => ({ startsAt: new Date(Date.now() - 3_600_000), endsAt: inDays(7) });

  it('puts labelled promo cards at positions 3 and 10, never the same one twice, and fills the slot with organic items if none qualifies', async () => {
    const buyer = await makeBuyer();
    const { vendors } = await organic(12);
    const { admin } = await promoAdmin();
    const sponsoredVendor = await makeVendor();
    const target = await liveListing(sponsoredVendor, { crop: 'Watermelon' });
    const p3 = await createPromotion(admin, { type: 'sponsored_listing', title: 'Big melons', placement: 'feed_slot_3', targetListingId: target.id, ...startNow() }, meta());
    const p10 = await createPromotion(admin, { type: 'store_spotlight', title: 'Visit this store', placement: 'feed_slot_10', targetStoreId: vendors[0].storeId!, ...startNow() }, meta());
    expect(await promoLifecycle()).toBe(0); // both are live from the moment they are created: no job is needed

    const res = await feed(buyer);
    expect(res.items[2]).toMatchObject({ type: 'promo', sponsored: true, promoId: p3.id, promoType: 'sponsored_listing' });
    expect(res.items[9]).toMatchObject({ type: 'promo', sponsored: true, promoId: p10.id, promoType: 'store_spotlight' });
    expect(res.items.filter((i) => i.type === 'promo')).toHaveLength(2);
    const [shown] = await db.select().from(promotions).where(eq(promotions.id, p3.id));
    expect(shown.impressions).toBe(1);

    await updatePromotion(admin, p3.id, { action: 'pause' }, meta());
    const without = await feed(buyer);
    expect(without.items[2].type).toBe('listing'); // slot falls back to the next organic item
    expect(without.items.filter((i) => i.type === 'promo')).toHaveLength(1);
  });

  it('a promotion is live as soon as its dates fit, with no job: now at once, later when its time comes', async () => {
    const buyer = await makeBuyer();
    await organic(4);
    const { admin } = await promoAdmin();
    const vendor = await makeVendor();
    const listing = await liveListing(vendor, { crop: 'Cassava' });
    const now = await createPromotion(admin, { type: 'sponsored_listing', title: 'Live now', placement: 'feed_slot_3', targetListingId: listing.id, ...startNow() }, meta());
    expect(now.status).toBe('active');
    expect((await feed(buyer)).items[2]).toMatchObject({ type: 'promo', promoId: now.id });
    await updatePromotion(admin, now.id, { action: 'end' }, meta());

    const later = await createPromotion(admin, { type: 'sponsored_listing', title: 'Starts tomorrow', placement: 'feed_slot_3', targetListingId: listing.id, startsAt: inDays(1), endsAt: inDays(8) }, meta());
    expect(later.status).toBe('scheduled');
    expect((await feed(buyer)).items.filter((i) => i.type === 'promo')).toHaveLength(0);
    // its start time arrives; the lifecycle job never runs, yet the promotion shows
    await db.update(promotions).set({ startsAt: new Date(Date.now() - 60_000) }).where(eq(promotions.id, later.id));
    expect((await feed(buyer)).items[2]).toMatchObject({ type: 'promo', promoId: later.id });
    expect((await listPromotions()).find((p) => p.id === later.id)?.status).toBe('active'); // and the admin list catches up by itself
  });

  it('hides promos for suspended vendors, sold out or expired listings, ended dates and filter mismatches', async () => {
    const buyer = await makeBuyer();
    await organic(4);
    const { admin } = await promoAdmin();
    const dates = { startsAt: new Date(Date.now() - 3_600_000), endsAt: inDays(7) };
    const vendor = await makeVendor();
    const listing = await liveListing(vendor, { crop: 'Cassava' });
    const promo = await createPromotion(admin, { type: 'sponsored_listing', title: 'Cassava deal', placement: 'feed_slot_3', targetListingId: listing.id, ...dates }, meta());
    await promoLifecycle();
    expect((await feed(buyer)).items[2]).toMatchObject({ type: 'promo', promoId: promo.id });

    // a Fruit filter never shows a cassava ad
    const [fruit] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'fruit'));
    expect((await feed(buyer, { category: fruit.id })).items.some((i) => i.type === 'promo')).toBe(false);

    await db.update(stores).set({ status: 'suspended' }).where(eq(stores.id, vendor.storeId!));
    expect((await feed(buyer)).items.some((i) => i.type === 'promo')).toBe(false);
    await db.update(stores).set({ status: 'active' }).where(eq(stores.id, vendor.storeId!));
    expect((await feed(buyer)).items.some((i) => i.type === 'promo')).toBe(true);
    await markSoldOut(vendor.user, listing.id);
    expect((await feed(buyer)).items.some((i) => i.type === 'promo')).toBe(false);

    // dates: scheduled in the future never shows, an ended promo disappears
    const future = await createPromotion(admin, { type: 'store_spotlight', title: 'Soon', placement: 'feed_slot_10', targetStoreId: vendor.storeId!, startsAt: inDays(2), endsAt: inDays(3) }, meta());
    await promoLifecycle();
    expect((await db.select().from(promotions).where(eq(promotions.id, future.id)))[0].status).toBe('scheduled');
    expect((await feed(buyer)).items.some((i) => i.type === 'promo' && i.promoId === future.id)).toBe(false);
    await db.update(promotions).set({ endsAt: new Date(Date.now() - 1000) }).where(eq(promotions.id, promo.id));
    await promoLifecycle();
    expect((await db.select().from(promotions).where(eq(promotions.id, promo.id)))[0].status).toBe('ended');
  });

  it('admin rules: permission, banner and target checks', async () => {
    const { admin, s } = await promoAdmin();
    const dates = { startsAt: new Date(Date.now() - 1000), endsAt: inDays(1) };
    await expect(createPromotion(admin, { type: 'banner', title: 'Banner', placement: 'feed_slot_3', imageUrl: 'https://example.com/a.png', ...dates }, meta())).rejects.toThrow();
    await expect(createPromotion(admin, { type: 'banner', title: 'Banner', placement: 'home_top', ...dates }, meta())).rejects.toThrow(); // no image
    await expect(createPromotion(admin, { type: 'sponsored_listing', title: 'Ad', placement: 'feed_slot_3', ...dates }, meta())).rejects.toThrow(); // no target
    await expect(createPromotion(admin, { type: 'banner', title: 'Banner', placement: 'home_top', imageUrl: 'https://example.com/a.png', startsAt: inDays(2), endsAt: inDays(1) }, meta())).rejects.toThrow();
    expect(await code(createPromotion(admin, { type: 'banner', title: 'Banner', placement: 'home_top', imageUrl: 'https://example.com/a.png', ...dates }, meta()))).toBe('ok');
    expect((await adminPromos.GET(s.request('GET'))).status).toBe(200);
    const no = await createAdminUser({ permissions: ['catalog.manage'] });
    expect((await adminPromos.GET((await adminSession(no, '10.91.0.1')).request('GET'))).status).toBe(403);
  });
});

describe('paging with a signed cursor (RF-24)', () => {
  it('no duplicates or gaps even when new listings arrive between pages', async () => {
    setClock('2026-10-01T10:00:00Z');
    const buyer = await makeBuyer();
    const vendors = [await makeVendor(), await makeVendor(), await makeVendor()];
    const crops = ['Tomato', 'Mango', 'Okra', 'Onion', 'Cabbage', 'Cucumber', 'Lime', 'Guava', 'Avocado', 'Carrot', 'Lettuce', 'Pumpkin'];
    const original: string[] = [];
    for (let i = 0; i < crops.length; i++) original.push((await liveListing(vendors[i % 3], { crop: crops[i], daysAgo: i % 3 })).id);
    const seen: string[] = [];
    const page1 = await feed(buyer, { limit: 5 });
    seen.push(...listingIds(page1));
    expect(page1.nextCursor).not.toBeNull();
    advanceClock(60_000);
    const late = await liveListing(vendors[0], { crop: 'Banana' }); // arrives after the first page
    let cursor = page1.nextCursor;
    while (cursor) {
      const next = await feed(buyer, { limit: 5, cursor });
      seen.push(...listingIds(next));
      cursor = next.nextCursor;
    }
    expect(new Set(seen).size).toBe(seen.length);          // no duplicates
    expect(seen.sort()).toEqual([...original].sort());      // nothing missing
    expect(seen).not.toContain(late.id);                    // the new one waits for the next pull-to-refresh
    expect(listingIds(await feed(buyer, { limit: 30 }))).toContain(late.id);
  });

  it('refuses a tampered cursor and a cursor used with other filters', async () => {
    const buyer = await makeBuyer();
    const v = await makeVendor();
    for (const c of ['Tomato', 'Mango', 'Okra']) await liveListing(v, { crop: c });
    const page = await feed(buyer, { limit: 2 });
    expect(page.nextCursor).not.toBeNull();
    const [payload, signature] = page.nextCursor!.split('.');
    expect(await code(feed(buyer, { limit: 2, cursor: `${payload}.${signature.slice(0, -2)}aa` }))).toBe('INVALID_CURSOR');
    expect(await code(feed(buyer, { limit: 2, cursor: 'garbage' }))).toBe('INVALID_CURSOR');
    expect(await code(feed(buyer, { limit: 2, cursor: page.nextCursor!, q: 'mango' }))).toBe('INVALID_CURSOR');
    expect(await code(feed(buyer, { limit: 2, cursor: page.nextCursor! }))).toBe('ok');
  });
});

describe('filters (05)', () => {
  async function market() {
    const buyer = await makeBuyer('Kambia');
    const a = await makeVendor(); const b = await makeVendor(); const c = await makeVendor();
    const tomato = await liveListing(a, { crop: 'Tomato', unit: 'bag', price: 50000, qty: 10, extraUnits: [{ unit: 'kg', price: 1000, qty: 30 }], district: 'Kambia' });
    const mango = await liveListing(b, { crop: 'Mango', unit: 'kg', price: 800, qty: 40, district: 'Port Loko' });
    const rice = await liveListing(c, { crop: 'Rice (local)', unit: 'bag', price: 300000, qty: 5, district: 'Bo' });
    return { buyer, a, b, c, tomato, mango, rice };
  }

  it('category, crop, unit and district/province, alone and combined', async () => {
    const { buyer, tomato, mango, rice } = await market();
    const [fruit] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'fruit'));
    const [veg] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'vegetable'));
    expect(listingIds(await feed(buyer, { category: fruit.id }))).toEqual([mango.id]);
    expect(listingIds(await feed(buyer, { category: `${fruit.id}` }))).toEqual([mango.id]);
    expect(listingIds(await feed(buyer, { category: [fruit.id, veg.id] })).sort()).toEqual([mango.id, tomato.id].sort());
    expect(listingIds(await feed(buyer, { crop: [(await cropByName('Rice (local)')).id] }))).toEqual([rice.id]);
    expect(listingIds(await feed(buyer, { unit: 'kg' })).sort()).toEqual([mango.id, tomato.id].sort()); // tomato has a kg option
    expect(listingIds(await feed(buyer, { unit: 'bag' })).sort()).toEqual([rice.id, tomato.id].sort());
    expect(listingIds(await feed(buyer, { province: 'North West' })).sort()).toEqual([mango.id, tomato.id].sort());
    expect(listingIds(await feed(buyer, { province: 'Southern' }))).toEqual([rice.id]);
    expect(listingIds(await feed(buyer, { district: await districtId('Bo') }))).toEqual([rice.id]);
    expect(listingIds(await feed(buyer, { unit: 'kg', province: 'North West', category: fruit.id }))).toEqual([mango.id]);
  });

  it('price needs a unit; without one the crop default unit is used', async () => {
    const { buyer, tomato, mango, rice } = await market();
    // with the unit: only that option's price counts (tomato kg 1000, bag 50000)
    expect(listingIds(await feed(buyer, { unit: 'kg', minPrice: 500, maxPrice: 900 }))).toEqual([mango.id]);
    expect(listingIds(await feed(buyer, { unit: 'kg', minPrice: 900, maxPrice: 1200 }))).toEqual([tomato.id]);
    expect(listingIds(await feed(buyer, { unit: 'bag', maxPrice: 100000 }))).toEqual([tomato.id]);
    // without a unit: tomato default is bag, mango default is bag (it has only kg stock, so no match), rice default bag
    expect(listingIds(await feed(buyer, { maxPrice: 100000 }))).toEqual([tomato.id]);
    expect(listingIds(await feed(buyer, { minPrice: 100000 }))).toEqual([rice.id]);
  });

  it('freshness, rating, top seller, verified and text search', async () => {
    const { buyer, a, b, c, tomato, mango, rice } = await market();
    const day = 86_400_000;
    // make freshness differ: rice has a 180 day shelf life and was harvested today, so it is fresh; tomato 5 days
    await db.update(listings).set({ expiresAt: new Date(Date.now() + 0.2 * 5 * day), harvestedOn: new Date(Date.now() - 4 * day).toISOString().slice(0, 10) }).where(eq(listings.id, tomato.id));
    expect(listingIds(await feed(buyer, { freshness: 'sell_soon' }))).toEqual([tomato.id]);
    expect(listingIds(await feed(buyer, { freshness: ['fresh'] })).sort()).toEqual([mango.id, rice.id].sort());
    expect(listingIds(await feed(buyer, { freshness: 'good' }))).toEqual([]);

    await db.insert(vendorStats).values([
      { storeId: a.storeId!, ratingCount: 12, ratingSum: 56, avgRating: 4.7, distinctRaters: 8, bayesScore: 4.5, topSeller: true },
      { storeId: b.storeId!, ratingCount: 4, ratingSum: 16, avgRating: 4.0, distinctRaters: 4, bayesScore: 4.0 },
    ]);
    await db.update(stores).set({ verified: true }).where(eq(stores.id, c.storeId!));
    expect(listingIds(await feed(buyer, { minRating: 4.5 }))).toEqual([tomato.id]);
    expect(listingIds(await feed(buyer, { minRating: 4 })).sort()).toEqual([mango.id, tomato.id].sort());
    expect(listingIds(await feed(buyer, { topSeller: true }))).toEqual([tomato.id]);
    expect(listingIds(await feed(buyer, { verified: true }))).toEqual([rice.id]);

    expect(listingIds(await feed(buyer, { q: 'mang' }))).toEqual([mango.id]);
    expect(listingIds(await feed(buyer, { q: 'RICE' }))).toEqual([rice.id]);
    expect(listingIds(await feed(buyer, { q: 'vee farm' })).length).toBe(3); // store name
    expect(listingIds(await feed(buyer, { q: '100%_' }))).toEqual([]);       // wildcard characters are plain text
  });

  it('finds "Other" crops by name and under the Other category', async () => {
    const buyer = await makeBuyer();
    const v = await makeVendor();
    const bag = await unitByCode('bag');
    const { createListing, publishListing } = await import('@/server/services/listings');
    const other = await createListing(v.user, { customCropName: 'Bambara nut', harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 9000, quantity: 3 }] });
    await publishListing(v.user, other.id);
    const [otherCat] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'other'));
    expect(listingIds(await feed(buyer, { q: 'bambara' }))).toEqual([other.id]);
    expect(listingIds(await feed(buyer, { category: otherCat.id }))).toEqual([other.id]);
  });

  it('invalid values are refused with the field name (400)', async () => {
    const bad: Array<[Record<string, unknown>, string]> = [
      [{ foo: 'bar' }, 'foo'], [{ minRating: 3 }, 'minRating'], [{ province: 'Mars' }, 'province'], [{ minPrice: 100, maxPrice: 50 }, 'minPrice'],
      [{ minPrice: 10.5 }, 'minPrice'], [{ sort: 'price_low' }, 'unit'], [{ q: 'x'.repeat(61) }, 'q'], [{ crop: Array(11).fill('00000000-0000-4000-8000-000000000000') }, 'crop'],
      [{ freshness: ['stale'] }, 'freshness.0'], [{ limit: 500 }, 'limit'],
    ];
    for (const [params, field] of bad) {
      const r = feedQuery.safeParse(params);
      expect(r.success, JSON.stringify(params)).toBe(false);
      if (!r.success) {
        const names = r.error.issues.flatMap((i) => (i.code === 'unrecognized_keys' ? i.keys : [i.path.join('.')]));
        expect(names, JSON.stringify(params)).toContain(field);
      }
    }
    const u = await makeBuyer();
    const { accessToken } = await login({ identifier: u.email!, password: PASSWORD }, meta('10.92.0.1'));
    const res = await feedRoute.GET(new Request('http://localhost/api/v1/feed?minRating=3&nope=1', { headers: { authorization: `Bearer ${accessToken}` } }));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('INVALID_FILTER');
    expect(Object.keys(body.error.fields).sort()).toEqual(['minRating', 'nope']);
    expect((await feedRoute.GET(new Request('http://localhost/api/v1/feed'))).status).toBe(200); // a guest may browse (see guest-browsing.test.ts)
    expect((await feedRoute.GET(new Request('http://localhost/api/v1/feed?unit=zzz', { headers: { authorization: `Bearer ${accessToken}` } }))).status).toBe(400);
  });

  it('comma lists and repeated keys are understood', () => {
    expect(paramsFromSearch(new URLSearchParams('category=a,b&category=c&q=x'))).toEqual({ category: ['a', 'b', 'c'], q: 'x' });
  });

  it('suggests removing a filter when nothing matches', async () => {
    const { buyer } = await market();
    const res = await feed(buyer, { crop: [(await cropByName('Mango')).id], province: 'Southern' });
    expect(res.items).toHaveLength(0);
    expect(res.suggestions).toEqual(expect.arrayContaining([{ remove: 'province', count: 1 }]));
  });
});

describe('sorting', () => {
  it('price_low and price_high use the chosen unit; newest, freshest, nearest, top_rated work', async () => {
    const buyer = await makeBuyer('Kambia');
    const a = await makeVendor(); const b = await makeVendor(); const c = await makeVendor();
    const l1 = await liveListing(a, { crop: 'Tomato', unit: 'bag', price: 50000, qty: 10, extraUnits: [{ unit: 'kg', price: 900, qty: 10 }], district: 'Bo' });
    const l2 = await liveListing(b, { crop: 'Tomato', unit: 'bag', price: 60000, qty: 10, extraUnits: [{ unit: 'kg', price: 100, qty: 10 }], district: 'Kambia', daysAgo: 3 });
    const l3 = await liveListing(c, { crop: 'Tomato', unit: 'bag', price: 40000, qty: 10, district: 'Port Loko', daysAgo: 1 });
    const tomatoIds = [l1.id, l2.id, l3.id];
    const only = (r: Awaited<ReturnType<typeof getFeed>>) => listingIds(r).filter((i) => tomatoIds.includes(i));
    expect(only(await feed(buyer, { sort: 'price_low', unit: 'kg' }))).toEqual([l2.id, l1.id]);    // l3 has no kg: not listed
    expect(only(await feed(buyer, { sort: 'price_high', unit: 'kg' }))).toEqual([l1.id, l2.id]);
    expect(only(await feed(buyer, { sort: 'price_low', unit: 'bag' }))).toEqual([l3.id, l1.id, l2.id]);
    expect(only(await feed(buyer, { sort: 'newest' }))).toEqual([l3.id, l2.id, l1.id]);
    expect(only(await feed(buyer, { sort: 'freshest' }))).toEqual([l1.id, l3.id, l2.id]);
    expect(only(await feed(buyer, { sort: 'nearest' }))).toEqual([l2.id, l3.id, l1.id]);           // Kambia, Port Loko (same province), Bo
    await db.insert(vendorStats).values([
      { storeId: a.storeId!, ratingCount: 10, ratingSum: 30, avgRating: 3, distinctRaters: 5, bayesScore: 3.5 },
      { storeId: c.storeId!, ratingCount: 30, ratingSum: 140, avgRating: 4.7, distinctRaters: 20, bayesScore: 4.6 },
    ]);
    expect(only(await feed(buyer, { sort: 'top_rated' }))).toEqual([l3.id, l2.id, l1.id]);          // no ratings counts as 4.0
  });
});

describe('events (D33) and cleanup', () => {
  it('records views for public listings only, refuses purchase from the app, keeps 90 days', async () => {
    setClock('2026-10-01T10:00:00Z');
    const buyer = await makeBuyer();
    const v = await makeVendor();
    const live = await liveListing(v);
    const draft = await liveListing(v, { crop: 'Mango', publish: false });
    await recordEvent(buyer.user, { listingId: live.id, type: 'view' });
    await recordEvent(buyer.user, { listingId: live.id, type: 'cart_add' });
    expect(await code(recordEvent(buyer.user, { listingId: draft.id, type: 'view' }))).toBe('NOT_FOUND');
    await expect(recordEvent(buyer.user, { listingId: live.id, type: 'purchase' })).rejects.toThrow();
    const [aff] = await db.select().from(buyerCropAffinity).where(eq(buyerCropAffinity.buyerUserId, buyer.userId));
    expect(aff.score).toBeCloseTo(0.5, 5); // (1 + 4) / 10

    await db.update(userEvents).set({ createdAt: new Date('2026-06-01T00:00:00Z') }).where(eq(userEvents.eventType, 'view'));
    expect(await cleanupEvents()).toBe(1);
    expect((await db.select().from(userEvents)).map((e) => e.eventType)).toEqual(['cart_add']);
    expect((await runJob('cleanup')).status).toBe('ok');
  });

  it('affinity-refresh rebuilds interest from the last 30 days and popularity from 7', async () => {
    setClock('2026-10-01T10:00:00Z');
    const buyer = await makeBuyer();
    const v = await makeVendor();
    const mango = await liveListing(v, { crop: 'Mango' });
    for (let i = 0; i < 12; i++) await recordEvent(buyer.user, { listingId: mango.id, type: 'view' });
    await db.update(userEvents).set({ createdAt: new Date('2026-08-01T00:00:00Z') }).where(sql`true`);
    expect((await runJob('affinity-refresh')).status).toBe('ok');
    expect(await db.select().from(buyerCropAffinity)).toHaveLength(0); // everything is older than 30 days
    await recordEvent(buyer.user, { listingId: mango.id, type: 'purchase' } as never).catch(() => undefined);
    const { recordEventFor } = await import('@/server/services/events');
    await recordEventFor(db, buyer.userId, mango.id, 'purchase');
    await runJob('affinity-refresh');
    expect((await db.select().from(buyerCropAffinity))[0].score).toBeCloseTo(0.8, 5); // purchase weight 8 / 10
    expect((await db.select().from(cropPopularity))[0].score).toBe(1);
  });
});

describe('buyer view of a listing and the feed route', () => {
  it('buyers see a buyer view without held stock or flags; vendors see their own in full; hidden listings are 404', async () => {
    const buyer = await makeBuyer();
    const v = await makeVendor();
    const other = await makeVendor();
    const l = await liveListing(v, { extraUnits: [{ unit: 'kg', price: 900, qty: 2 }] });
    const detail = await buyerListingDetail(buyer.user, l.id);
    expect(detail.crop.name).toBe('Tomato');
    expect(detail.harvestedDaysAgo).toBe(0);
    expect(detail.options.map((o) => o.stockState).sort()).toEqual(['few_left', 'in_stock']);
    expect(JSON.stringify(detail)).not.toMatch(/quantityHeld|priceFlag|quantityAvailable|quantityTotal/);
    expect(detail.store.name).toBe('Vee Farm');
    // the route: vendors get the owner view of their own listing and the buyer view of someone else's
    const route = await import('@/app/api/v1/listings/[id]/route');
    const token = async (u: { email: string | null }) => (await login({ identifier: u.email!, password: PASSWORD }, meta(`10.93.0.${Math.floor(Math.random() * 250)}`))).accessToken;
    const own = await route.GET(new Request('http://x/y', { headers: { authorization: `Bearer ${await token(v)}` } }), { params: Promise.resolve({ id: l.id }) });
    expect((await own.json()).view).toBe('owner');
    const theirs = await route.GET(new Request('http://x/y', { headers: { authorization: `Bearer ${await token(other)}` } }), { params: Promise.resolve({ id: l.id }) });
    expect((await theirs.json()).view).toBe('buyer');
    await pauseListing(v.user, l.id);
    expect(await code(buyerListingDetail(buyer.user, l.id))).toBe('NOT_FOUND');
    const nobody = await createUser({ role: 'buyer' });
    expect(nobody.email).toBeTruthy();
  });

  it('the feed route answers a signed-in buyer with items and a cursor', async () => {
    const buyer = await makeBuyer();
    const v = await makeVendor();
    for (const c of ['Tomato', 'Mango', 'Okra']) await liveListing(v, { crop: c });
    const { accessToken } = await login({ identifier: buyer.email!, password: PASSWORD }, meta('10.94.0.1'));
    const res = await feedRoute.GET(new Request('http://localhost/api/v1/feed?limit=2', { headers: { authorization: `Bearer ${accessToken}` } }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.items).toHaveLength(2);
    expect(body.nextCursor).toBeTruthy();
    expect(body.items[0]).toMatchObject({ type: 'listing', store: { name: 'Vee Farm' }, cheapest: { unit: 'bag', priceMinor: 50000 } });
    expect(await db.select({ n: sql<number>`count(*)::int` }).from(locations)).toBeTruthy();
  });

  it('hides a price-flagged listing from the buyer feed and direct buyer detail', async () => {
    const buyer = await makeBuyer();
    const vendor = await makeVendor();
    const listing = await liveListing(vendor);
    await db.update(listings).set({ priceFlag: true }).where(eq(listings.id, listing.id));

    const items = (await getFeed(buyer.user, feedQuery.parse({}))).items;
    expect(items.some((item) => item.type === 'listing' && item.id === listing.id)).toBe(false);
    await expect(buyerListingDetail(buyer.user, listing.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});
