import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, meta } from './helpers/factories';
import { cropByName, makeVendor, unitByCode } from './helpers/vendors';
import { adminAuditLog, cropPriceRanges, crops, listings } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { getAdminUser } from '@/server/auth/guards';
import { createListing, publishListing, updateOption } from '@/server/services/listings';
import { listListingsAdmin } from '@/server/services/listingModeration';
import { listLimits, setLimit } from '@/server/services/priceControl';
import { updateCrop } from '@/server/services/catalog';
import * as route from '@/app/api/admin/price-control/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : e instanceof ZodError ? 'VALIDATION_ERROR' : `other:${(e as Error).message.slice(0, 120)}`; }
};

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const s = await adminSession(a, `10.40.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`);
  return { a, s, user: await getAdminUser(s.request('GET')) };
}

async function world() {
  const admin = await adminWith(['prices.manage', 'listings.moderate', 'catalog.manage']);
  const tomato = await cropByName('Tomato');
  const bag = await unitByCode('bag');
  const kg = await unitByCode('kg');
  const v = await makeVendor();
  return { admin, tomato, bag, kg, v };
}
const limit = (w: Awaited<ReturnType<typeof world>>, over: Record<string, unknown> = {}) => ({ cropId: w.tomato.id, unitId: w.bag.id, minMinor: 20000, maxMinor: 80000, ...over });
const listing = async (w: Awaited<ReturnType<typeof world>>, bagPrice: number, kgPrice = 1200) => {
  const l = await createListing(w.v.user, { cropId: w.tomato.id, harvestedDaysAgo: 0, options: [{ unitId: w.bag.id, priceMinor: bagPrice, quantity: 5 }, { unitId: w.kg.id, priceMinor: kgPrice, quantity: 9 }] });
  await publishListing(w.v.user, l.id);
  return l;
};
const flag = async (id: string) => (await db.select({ f: listings.priceFlag }).from(listings).where(eq(listings.id, id)))[0].f;

beforeEach(resetAndSeed);

describe('Price control: the limit for each crop and unit of sale', () => {
  it('lists every crop with its units of sale, with no limit set to start with', async () => {
    await world();
    const rows = await listLimits();
    const tomatoBag = rows.find((r) => r.cropName === 'Tomato' && r.unitName.toLowerCase().includes('bag'))!;
    expect(tomatoBag.minMinor).toBeNull();
    expect(tomatoBag.maxMinor).toBeNull();
    expect(tomatoBag.flaggedListings).toBe(0);
    expect(rows.every((r) => r.minMinor === null)).toBe(true);
  });

  it('refuses bad limits and units the crop is not sold in', async () => {
    const w = await world();
    const set = (over: Record<string, unknown>) => setLimit(w.admin.user, limit(w, over), meta());
    expect(await code(set({ minMinor: 90000, maxMinor: 80000 }))).toBe('VALIDATION_ERROR');
    expect(await code(set({ minMinor: 20000, maxMinor: null }))).toBe('VALIDATION_ERROR'); // both or neither
    expect(await code(set({ minMinor: 0 }))).toBe('VALIDATION_ERROR');
    expect(await code(set({ cropId: '00000000-0000-4000-8000-000000000000' }))).toBe('NOT_FOUND');
    const other = await cropByName('Cassava');
    const unitNotForCrop = (await db.select().from(crops).where(eq(crops.id, other.id)), await unitByCode('set'));
    expect(await code(set({ cropId: other.id, unitId: unitNotForCrop.id }))).toBe('VALIDATION_ERROR');
  });

  it('saves a limit, audits the old and new values, and shows it in the list', async () => {
    const w = await world();
    await setLimit(w.admin.user, limit(w, { reason: 'First limit from the market survey' }), meta());
    await setLimit(w.admin.user, limit(w, { minMinor: 25000, maxMinor: 90000 }), meta());
    const row = (await listLimits()).find((r) => r.cropId === w.tomato.id && r.unitId === w.bag.id)!;
    expect([row.minMinor, row.maxMinor, row.needsReview]).toEqual([25000, 90000, false]);
    const audits = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'price_limit.set'));
    expect(audits).toHaveLength(2);
    const second = audits.find((a) => (a.after as { minMinor: number }).minMinor === 25000)!;
    expect((second.before as { minMinor: number }).minMinor).toBe(20000);
  });

  it('re-checks existing listings at once: tightening flags them, loosening and removing clear them', async () => {
    const w = await world();
    const ok = await listing(w, 50000);
    const dear = await listing(w, 150000);
    expect(await flag(ok.id)).toBe(false); // no limit yet, so nothing is flagged
    expect(await flag(dear.id)).toBe(false);

    const first = await setLimit(w.admin.user, limit(w), meta());
    expect(first).toMatchObject({ flagged: 1, cleared: 0 });
    expect(await flag(ok.id)).toBe(false);
    expect(await flag(dear.id)).toBe(true);
    expect((await listLimits()).find((r) => r.cropId === w.tomato.id && r.unitId === w.bag.id)!.flaggedListings).toBe(1);

    const loosened = await setLimit(w.admin.user, limit(w, { maxMinor: 200000 }), meta());
    expect(loosened).toMatchObject({ flagged: 0, cleared: 1 });
    expect(await flag(dear.id)).toBe(false);

    await setLimit(w.admin.user, limit(w, { minMinor: 60000 }), meta()); // 60 000 to 80 000: 50 000 is below, 150 000 is above
    expect(await flag(ok.id)).toBe(true);
    expect(await flag(dear.id)).toBe(true);
    const removed = await setLimit(w.admin.user, limit(w, { minMinor: null, maxMinor: null }), meta());
    expect(removed.cleared).toBe(2);
    expect(await flag(ok.id)).toBe(false);
    expect(await flag(dear.id)).toBe(false);
    expect((await db.select().from(cropPriceRanges).where(and(eq(cropPriceRanges.cropId, w.tomato.id)))).length).toBe(0);
    expect(await code(setLimit(w.admin.user, limit(w, { minMinor: null, maxMinor: null }), meta()))).toBe('ok'); // removing nothing is harmless
  });

  it('a vendor price change is checked against the limit, and the admin sees which option and why', async () => {
    const w = await world();
    await setLimit(w.admin.user, limit(w), meta());
    const l = await listing(w, 50000, 1200);
    expect(await flag(l.id)).toBe(false);
    await updateOption(w.v.user, l.id, l.options.find((o) => o.unit.id === w.bag.id)!.id, { priceMinor: 5_000_000 });
    expect(await flag(l.id)).toBe(true);
    const { items } = await listListingsAdmin(w.admin.user, { filter: 'flagged' });
    expect(items).toHaveLength(1);
    expect(items[0].flagDetails).toEqual([expect.objectContaining({ priceMinor: 5_000_000, minMinor: 20000, maxMinor: 80000, direction: 'above' })]);
    expect(await listListingsAdmin(w.admin.user, { filter: 'all' })).toMatchObject({ items: [expect.objectContaining({ flagDetails: expect.any(Array) })] });
  });

  it('the crop editor keeps limits it was not sent, drops the limit of a unit that is removed, and re-checks listings', async () => {
    const w = await world();
    await setLimit(w.admin.user, limit(w), meta());
    await setLimit(w.admin.user, limit(w, { unitId: w.kg.id, minMinor: 500, maxMinor: 2000 }), meta());
    const ctx = { admin: w.admin.user, meta: meta() };
    await updateCrop(ctx, w.tomato.id, { shelfLifeDays: 6 });
    expect((await db.select().from(cropPriceRanges).where(eq(cropPriceRanges.cropId, w.tomato.id)))).toHaveLength(2);
    const [{ id: unitIdsFor }] = [{ id: w.tomato.id }];
    const current = (await listLimits()).filter((r) => r.cropId === unitIdsFor).map((r) => r.unitId);
    expect(current).toContain(w.kg.id);
    const l = await listing(w, 150000);
    expect(await flag(l.id)).toBe(true);
    // kg is removed from the crop: its limit goes with it, no error, the bag limit stays
    await updateCrop(ctx, w.tomato.id, { unitIds: current.filter((u) => u !== w.kg.id), ...(w.tomato.defaultUnitId === w.kg.id ? { defaultUnitId: w.bag.id } : {}) });
    const left = await db.select().from(cropPriceRanges).where(eq(cropPriceRanges.cropId, w.tomato.id));
    expect(left.map((r) => r.unitId)).toEqual([w.bag.id]);
    expect(await flag(l.id)).toBe(true);
  });

  it('only an admin with prices.manage can read or change limits (the route says 403 to others)', async () => {
    const w = await world();
    const none = await adminWith(['catalog.manage']);
    expect((await route.GET(none.s.request('GET'))).status).toBe(403);
    expect((await route.PUT(none.s.request('PUT', limit(w)))).status).toBe(403);
    expect((await route.GET(w.admin.s.request('GET'))).status).toBe(200);
    expect((await route.PUT(w.admin.s.request('PUT', limit(w)))).status).toBe(200);
  });
});
