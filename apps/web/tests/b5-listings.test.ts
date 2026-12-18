import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { allowedUnitCodes, cropByName, makeVendor, unitByCode } from './helpers/vendors';
import {
  adminAuditLog, cropPriceRanges, listingEvents, listingOptions, listingPhotos, listings, notifications, stockHolds, stockMovements, stores,
} from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { freshness } from '@/server/lib/freshness';
import { advanceClock, now, setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser, login } from '@/server/services/auth';
import {
  addOption, addPhoto, confirmListing, createListing, duplicateListing, getMine, listMine, markSoldOut, pauseListing, publishListing,
  removeListing, removePhoto, resumeListing, setStock, updateListing, updateOption,
} from '@/server/services/listings';
import { releaseExpiredHolds, releaseHold, reserve, setTotalStock } from '@/server/services/stock';
import { jobStatus, JOBS, runJob, runLocked } from '@/server/services/jobs';
import { mapOtherName, otherNamesReport } from '@/server/services/otherCrops';
import { LocalDiskStorage, setStorage } from '@/server/storage';
import * as jobRoute from '@/app/api/internal/jobs/[name]/route';
import * as adminJobsRoute from '@/app/api/admin/jobs/route';
import * as photoRoute from '@/app/api/v1/photos/[name]/route';
import * as listingsRoute from '@/app/api/v1/listings/route';
import * as photosUploadRoute from '@/app/api/v1/listings/[id]/photos/route';
import * as otherNamesRoute from '@/app/api/admin/catalog/other-names/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 100)}`; }
};

async function tomatoListing(v: Awaited<ReturnType<typeof makeVendor>>, extra: Record<string, unknown> = {}) {
  const tomato = await cropByName('Tomato');
  const bag = await unitByCode('bag');
  const kg = await unitByCode('kg');
  return createListing(v.user, {
    cropId: tomato.id, harvestedDaysAgo: 1, description: 'Fresh tomatoes',
    options: [{ unitId: bag.id, priceMinor: 50000, quantity: 10 }, { unitId: kg.id, priceMinor: 1200, quantity: 20.5, minOrderQty: 0.5 }],
    ...extra,
  });
}

async function assertLedger(listingId: string) {
  const opts = await db.select().from(listingOptions).where(eq(listingOptions.listingId, listingId));
  for (const o of opts) {
    const [r] = await db.select({ s: sql<number>`coalesce(sum(${stockMovements.change}), 0)::int` }).from(stockMovements).where(eq(stockMovements.optionId, o.id));
    expect(r.s).toBe(o.quantityAvailable); // available always equals the sum of its movements
  }
}

let storageDir: string;
beforeAll(() => { storageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agri-photos-')); setStorage(new LocalDiskStorage(storageDir)); });
afterAll(() => { setStorage(null); fs.rmSync(storageDir, { recursive: true, force: true }); });
beforeEach(resetAndSeed);

describe('creating listings, units and money (RF-28, RF-29, RF-44)', () => {
  it('creates a draft with two sell options, each with its own price and stock; kg is stored in hundredths', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    expect(l.status).toBe('draft');
    const bag = l.options.find((o) => o.unit.code === 'bag')!;
    const kg = l.options.find((o) => o.unit.code === 'kg')!;
    expect(bag.priceMinor).toBe(50000);
    expect(kg.priceMinor).toBe(1200);
    expect(bag.quantityAvailable).toBe(10);
    expect(kg.quantityAvailable).toBe(20.5);
    expect(kg.minOrderQty).toBe(0.5);
    const rows = await db.select().from(listingOptions).where(eq(listingOptions.listingId, l.id));
    expect(rows.find((r) => r.id === kg.id)!.quantityAvailable).toBe(2050);
    expect(rows.find((r) => r.id === bag.id)!.minOrderQty).toBe(1);
    await assertLedger(l.id);
  });

  it('enforces unit rules: sets need pieces, bags are whole, units must be allowed for the crop and used once', async () => {
    const v = await makeVendor();
    const tomato = await cropByName('Tomato');
    const onion = await cropByName('Onion');
    const [bag, kg, set] = [await unitByCode('bag'), await unitByCode('kg'), await unitByCode('set')];
    const base = { harvestedDaysAgo: 0 };
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: set.id, priceMinor: 100, quantity: 5 }] }))).toBe('VALIDATION_ERROR'); // set without pieces
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: bag.id, priceMinor: 100, quantity: 5, piecesPerSet: 12 }] }))).toBe('VALIDATION_ERROR'); // pieces on a bag
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: bag.id, priceMinor: 100, quantity: 2.5 }] }))).toBe('VALIDATION_ERROR'); // decimal bags
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: kg.id, priceMinor: 100, quantity: 2.505 }] }))).toBe('VALIDATION_ERROR');
    expect(await allowedUnitCodes(onion.id)).not.toContain('set');
    expect(await code(createListing(v.user, { ...base, cropId: onion.id, options: [{ unitId: set.id, priceMinor: 100, quantity: 5, piecesPerSet: 12 }] }))).toBe('VALIDATION_ERROR'); // not allowed for onion
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: bag.id, priceMinor: 100, quantity: 1 }, { unitId: bag.id, priceMinor: 200, quantity: 1 }] }))).toBe('VALIDATION_ERROR');
    expect(await code(createListing(v.user, { ...base, cropId: tomato.id, options: [{ unitId: set.id, priceMinor: 100, quantity: 5, piecesPerSet: 12 }] }))).toBe('ok');
  });

  it('rejects decimal or non-positive money and negative quantities (Zod)', async () => {
    const v = await makeVendor();
    const tomato = await cropByName('Tomato');
    const bag = await unitByCode('bag');
    for (const price of [100.5, 0, -5]) {
      await expect(createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: price, quantity: 1 }] })).rejects.toThrow();
    }
    await expect(createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 100, quantity: -1 }] })).rejects.toThrow();
    await expect(createListing(v.user, { harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 100, quantity: 1 }] })).rejects.toThrow(); // no crop
    expect(await db.select().from(listings)).toHaveLength(0);
  });

  it('checks the harvest days against shelf life; "Other" crops use 3 days', async () => {
    const v = await makeVendor();
    const tomato = await cropByName('Tomato'); // 5 days in the seed
    const bag = await unitByCode('bag');
    const opt = [{ unitId: bag.id, priceMinor: 100, quantity: 1 }];
    expect(await code(createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: tomato.shelfLifeDays, options: opt }))).toBe('VALIDATION_ERROR');
    expect(await code(createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: tomato.shelfLifeDays - 1, options: opt }))).toBe('ok');
    expect(await code(createListing(v.user, { customCropName: 'Bambara nut', harvestedDaysAgo: 3, options: opt }))).toBe('VALIDATION_ERROR');
    const other = await createListing(v.user, { customCropName: 'Bambara nut', harvestedDaysAgo: 2, options: opt });
    expect(other.customCropName).toBe('Bambara nut');
    const [row] = await db.select().from(listings).where(eq(listings.id, other.id));
    expect(row.shelfLifeDays).toBe(3);
  });

  it('only approved-or-pending vendors with a store can create; buyers and others are refused; other vendors cannot see it', async () => {
    const buyer = await createUser({ role: 'buyer' });
    const tomato = await cropByName('Tomato');
    const bag = await unitByCode('bag');
    const payload = { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 100, quantity: 1 }] };
    expect(await code(createListing((await loadAuthUser(buyer.userId))!, payload))).toBe('FORBIDDEN');
    const notOnboarded = await makeVendor({ onboard: false });
    expect(await code(createListing(notOnboarded.user, payload))).toBe('FORBIDDEN');
    const a = await makeVendor();
    const b = await makeVendor();
    const l = await tomatoListing(a);
    expect(await code(getMine(b.user, l.id))).toBe('NOT_FOUND');
    expect(await code(updateListing(b.user, l.id, { description: 'hijack' }))).toBe('NOT_FOUND');
    expect(await code(publishListing(b.user, l.id))).toBe('NOT_FOUND');
    expect((await listMine(b.user))).toHaveLength(0);
    expect((await listMine(a.user))).toHaveLength(1);
  });
});

describe('freshness labels (fake clock)', () => {
  it('changes at the right boundaries', () => {
    const expires = new Date('2026-10-07T00:00:00Z'); // 6 day shelf life
    const at = (iso: string) => freshness(expires, 6, new Date(iso)).label;
    expect(at('2026-10-01T00:00:00Z')).toBe('fresh');       // ratio 1.0
    expect(at('2026-10-03T00:00:00Z')).toBe('fresh');       // 4 of 6 days = 0.667
    expect(at('2026-10-03T01:00:00Z')).toBe('good');        // just under 0.66
    expect(at('2026-10-05T00:00:00Z')).toBe('good');        // 2 of 6 = 0.3333, above 0.33
    expect(at('2026-10-05T01:00:00Z')).toBe('sell_soon');   // 0.326
    expect(at('2026-10-04T23:00:00Z')).toBe('good');
    expect(at('2026-10-06T23:59:00Z')).toBe('sell_soon');
    expect(at('2026-10-07T00:00:00Z')).toBe('expired');
    expect(at('2026-10-09T00:00:00Z')).toBe('expired');
    expect(freshness(expires, 6, new Date('2026-10-05T12:00:00Z')).daysLeft).toBe(2);
    expect(freshness(expires, 6, new Date('2026-10-08T00:00:00Z')).daysLeft).toBe(0);
  });
});

describe('publishing, harvest lock and price flag (RF-04, RF-06)', () => {
  it('publish needs an approved store and stock; it goes live once', async () => {
    const pending = await makeVendor({ approved: false });
    const l0 = await tomatoListing(pending);
    expect(await code(publishListing(pending.user, l0.id))).toBe('NOT_APPROVED'); // can prepare drafts, cannot publish
    const v = await makeVendor();
    const empty = await createListing(v.user, { cropId: (await cropByName('Tomato')).id, harvestedDaysAgo: 0, options: [{ unitId: (await unitByCode('bag')).id, priceMinor: 100, quantity: 0 }] });
    expect(await code(publishListing(v.user, empty.id))).toBe('NO_STOCK');
    const l = await tomatoListing(v);
    const live = await publishListing(v.user, l.id);
    expect(live.status).toBe('active');
    expect(live.publishedAt).not.toBeNull();
    expect(await code(publishListing(v.user, l.id))).toBe('NOT_DRAFT');
    await db.update(stores).set({ status: 'suspended' }).where(eq(stores.id, v.storeId!));
  });

  it('the harvest date can change in the first hour after publishing, then it is locked and every edit is logged', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const l = await tomatoListing(v);
    await updateListing(v.user, l.id, { harvestedDaysAgo: 0 }); // draft: free
    await publishListing(v.user, l.id);
    advanceClock(30 * 60_000);
    const moved = await updateListing(v.user, l.id, { harvestedDaysAgo: 2 });
    expect(moved.harvestedOn).toBe('2026-09-29');
    advanceClock(31 * 60_000); // 61 minutes after publishing
    expect(await code(updateListing(v.user, l.id, { harvestedDaysAgo: 0 }))).toBe('HARVEST_LOCKED');
    expect(await code(updateListing(v.user, l.id, { description: 'Still editable' }))).toBe('ok');
    const events = (await db.select().from(listingEvents).where(eq(listingEvents.listingId, l.id))).map((e) => e.type);
    expect(events.filter((t) => t === 'harvest_edit')).toHaveLength(2);
  });

  it('flags a price far from the usual range for admin review but never blocks it', async () => {
    const v = await makeVendor();
    const tomato = await cropByName('Tomato');
    const bag = await unitByCode('bag');
    await db.insert(cropPriceRanges).values({ cropId: tomato.id, unitId: bag.id, minMinor: 20000, maxMinor: 80000 });
    const normal = await createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 50000, quantity: 3 }] });
    expect(normal.priceFlag).toBe(false);
    const crazy = await createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 5_000_000, quantity: 3 }] });
    expect(crazy.priceFlag).toBe(true);
    const fixed = await updateOption(v.user, crazy.id, crazy.options[0].id, { priceMinor: 60000 });
    expect(fixed.priceFlag).toBe(false);
  });
});

describe('stock: ledger, race, holds (RF-02, RF-19, RF-41)', () => {
  async function liveListing(v: Awaited<ReturnType<typeof makeVendor>>) {
    const bag = await unitByCode('bag');
    const l = await createListing(v.user, { cropId: (await cropByName('Tomato')).id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 50000, quantity: 5 }] });
    await publishListing(v.user, l.id);
    return { id: l.id, optionId: l.options[0].id };
  }

  it('two buyers race for the last 5 bags: exactly one wins, the option and listing become sold out', async () => {
    const v = await makeVendor();
    const { id, optionId } = await liveListing(v);
    const results = await Promise.allSettled([
      db.transaction((tx) => reserve(tx, optionId, 5)),
      db.transaction((tx) => reserve(tx, optionId, 5)),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect((lost.reason as AppError).code).toBe('NOT_ENOUGH_STOCK');
    const view = await getMine(v.user, id);
    expect(view.options[0].quantityAvailable).toBe(0);
    expect(view.options[0].quantityHeld).toBe(5);
    expect(view.options[0].status).toBe('sold_out');
    expect(view.status).toBe('sold_out');
    await assertLedger(id);
    // the vendor adds stock: option and listing come back
    const more = await setStock(v.user, id, optionId, { total: 8 });
    expect(more.options[0].quantityAvailable).toBe(3);
    expect(more.status).toBe('active');
    await assertLedger(id);
  });

  it('a failed reserve leaves nothing behind', async () => {
    const v = await makeVendor();
    const { id, optionId } = await liveListing(v);
    expect(await code(db.transaction((tx) => reserve(tx, optionId, 9)))).toBe('NOT_ENOUGH_STOCK');
    expect(await db.select().from(stockHolds)).toHaveLength(0);
    await assertLedger(id);
    expect((await getMine(v.user, id)).options[0].quantityAvailable).toBe(5);
  });

  it('a vendor cannot lower the total below what buyers are holding (RF-41)', async () => {
    const v = await makeVendor();
    const { id, optionId } = await liveListing(v);
    await db.transaction((tx) => reserve(tx, optionId, 3));
    expect(await code(setStock(v.user, id, optionId, { total: 2 }))).toBe('BELOW_HELD');
    const ok = await setStock(v.user, id, optionId, { total: 3 });
    expect(ok.options[0].quantityAvailable).toBe(0);
    expect(ok.options[0].quantityHeld).toBe(3);
    expect(ok.options[0].quantityTotal).toBe(3);
    await assertLedger(id);
  });

  it('releases a hold exactly once, by job or lazily, even if run twice (RF-19)', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const { id, optionId } = await liveListing(v);
    const hold = await db.transaction((tx) => reserve(tx, optionId, 2));
    expect(await releaseExpiredHolds()).toBe(0); // not expired yet
    advanceClock(16 * 60_000);
    expect(await releaseExpiredHolds()).toBe(1);
    expect(await releaseExpiredHolds()).toBe(0); // second run changes nothing
    expect(await db.transaction((tx) => releaseHold(tx, hold.id))).toBe(false);
    expect((await getMine(v.user, id)).options[0].quantityAvailable).toBe(5);
    await assertLedger(id);
    // lazy release: another hold expires and is freed when the option is touched
    await db.transaction((tx) => reserve(tx, optionId, 4));
    advanceClock(16 * 60_000);
    const again = await db.transaction((tx) => reserve(tx, optionId, 5)); // needs the expired 4 back
    expect(again.quantity).toBe(5);
    await assertLedger(id);
  });

  it('the batch limit is respected', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const { optionId } = await liveListing(v);
    for (let i = 0; i < 3; i++) await db.transaction((tx) => reserve(tx, optionId, 1));
    advanceClock(16 * 60_000);
    expect(await releaseExpiredHolds(2)).toBe(2);
    expect(await releaseExpiredHolds(2)).toBe(1);
  });

  it('setTotalStock refuses nonsense numbers', async () => {
    const v = await makeVendor();
    const { optionId } = await liveListing(v);
    expect(await code(db.transaction((tx) => setTotalStock(tx, optionId, -1, v.userId)))).toBe('BAD_QUANTITY');
    expect(await code(db.transaction((tx) => setTotalStock(tx, optionId, 2.5, v.userId)))).toBe('BAD_QUANTITY');
  });
});

describe('life cycle: pause, resume, confirm, duplicate, sold out, remove', () => {
  it('works end to end', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    const live = await publishListing(v.user, l.id);
    expect((await pauseListing(v.user, live.id)).status).toBe('paused');
    expect(await code(pauseListing(v.user, live.id))).toBe('NOT_ACTIVE');
    expect((await resumeListing(v.user, live.id)).status).toBe('active');
    expect(await code(resumeListing(v.user, live.id))).toBe('NOT_PAUSED');
    expect((await confirmListing(v.user, live.id)).status).toBe('active');
    const copy = await duplicateListing(v.user, live.id);
    expect(copy.status).toBe('draft');
    expect(copy.options.map((o) => o.priceMinor).sort()).toEqual([1200, 50000]);
    expect(copy.options.every((o) => o.quantityAvailable === 0)).toBe(true); // stock starts fresh
    const sold = await markSoldOut(v.user, live.id);
    expect(sold.status).toBe('sold_out');
    expect(sold.options.every((o) => o.quantityAvailable === 0)).toBe(true);
    await assertLedger(live.id);
    await removeListing(v.user, live.id);
    expect((await getMine(v.user, live.id)).status).toBe('removed');
  });

  it('cannot remove a listing while buyers are paying', async () => {
    const v = await makeVendor();
    const l = await publishListing(v.user, (await tomatoListing(v)).id);
    await db.transaction((tx) => reserve(tx, l.options[0].id, 1));
    expect(await code(removeListing(v.user, l.id))).toBe('HAS_OPEN_ORDERS');
  });

  it('extras must be active options that apply to the crop', async () => {
    const v = await makeVendor();
    const { extraFieldDefs, extraFieldOptions, cropCategories } = await import('@/server/db/schema');
    const [veg] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'vegetable'));
    const [fruit] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'fruit'));
    const [grade] = await db.insert(extraFieldDefs).values({ key: 'grade', label: 'Grade', appliesToCategoryId: veg.id }).returning();
    const [a] = await db.insert(extraFieldOptions).values({ defId: grade.id, value: 'a', label: 'A' }).returning();
    const [fv] = await db.insert(extraFieldDefs).values({ key: 'fvar', label: 'Fruit variety', appliesToCategoryId: fruit.id }).returning();
    const [fo] = await db.insert(extraFieldOptions).values({ defId: fv.id, value: 'x', label: 'X' }).returning();
    const l = await tomatoListing(v, { extras: [{ defId: grade.id, optionId: a.id }] });
    expect(l.extras).toEqual([{ defId: grade.id, optionId: a.id }]);
    expect(await code(tomatoListing(v, { extras: [{ defId: fv.id, optionId: fo.id }] }))).toBe('VALIDATION_ERROR'); // fruit field on a vegetable
    await db.update(extraFieldOptions).set({ active: false }).where(eq(extraFieldOptions.id, a.id));
    expect(await code(tomatoListing(v, { extras: [{ defId: grade.id, optionId: a.id }] }))).toBe('VALIDATION_ERROR'); // hidden option
    expect((await getMine(v.user, l.id)).extras).toHaveLength(1); // old listing keeps its value
  });

  it('adding a sell option works and is checked like the first ones', async () => {
    const v = await makeVendor();
    const tomato = await cropByName('Tomato');
    const bag = await unitByCode('bag');
    const lb = await unitByCode('lb');
    const l = await createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 100, quantity: 1 }] });
    expect(await code(addOption(v.user, l.id, { unitId: bag.id, priceMinor: 100, quantity: 1 }))).toBe('VALIDATION_ERROR');
    const more = await addOption(v.user, l.id, { unitId: lb.id, priceMinor: 300, quantity: 4.25 });
    expect(more.options).toHaveLength(2);
    await assertLedger(l.id);
  });
});

async function jpeg(width = 800, height = 600) {
  return sharp({ create: { width, height, channels: 3, background: '#2f8f3a' } }).jpeg().toBuffer();
}

describe('photos (RF-08, RF-36)', () => {
  it('re-encodes, makes a thumbnail, uses random names and limits the size to 1280 px', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    const withPhoto = await addPhoto(v.user, l.id, await jpeg(3000, 2000));
    const [row] = await db.select().from(listingPhotos).where(eq(listingPhotos.listingId, l.id));
    expect(row.width).toBeLessThanOrEqual(1280);
    expect(row.storageKey).toMatch(/^[A-Za-z0-9_-]{24}\.jpg$/);
    expect(fs.existsSync(path.join(storageDir, row.storageKey!))).toBe(true);
    const thumb = await sharp(fs.readFileSync(path.join(storageDir, row.thumbKey!))).metadata();
    expect(Math.max(thumb.width!, thumb.height!)).toBeLessThanOrEqual(320);
    expect(withPhoto.photos[0].url).toBe(`/api/v1/photos/${row.storageKey}`);
    const two = await addPhoto(v.user, l.id, await jpeg());
    expect(new Set(two.photos.map((p) => p.url)).size).toBe(2);
  });

  it('refuses wrong types, hidden scripts, empty and oversize files', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    const filesBefore = fs.readdirSync(storageDir).length;
    expect(await code(addPhoto(v.user, l.id, Buffer.from('<?php echo 1; ?>')))).toBe('VALIDATION_ERROR');
    expect(await code(addPhoto(v.user, l.id, Buffer.from('GIF89a' + 'x'.repeat(50))))).toBe('VALIDATION_ERROR');
    expect(await code(addPhoto(v.user, l.id, Buffer.alloc(0)))).toBe('VALIDATION_ERROR');
    expect(await code(addPhoto(v.user, l.id, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(3 * 1024 * 1024)])))).toBe('VALIDATION_ERROR');
    expect(await code(addPhoto(v.user, l.id, Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), crypto.randomBytes(500)])))).toBe('VALIDATION_ERROR'); // signature ok but not an image
    expect(await db.select().from(listingPhotos)).toHaveLength(0);
    expect(fs.readdirSync(storageDir)).toHaveLength(filesBefore); // nothing was written for the refused files
  });

  it('allows at most 5 photos, only for the owner, and removing compacts the order', async () => {
    const v = await makeVendor();
    const other = await makeVendor();
    const l = await tomatoListing(v);
    for (let i = 0; i < 5; i++) await addPhoto(v.user, l.id, await jpeg(100 + i, 100));
    expect(await code(addPhoto(v.user, l.id, await jpeg()))).toBe('TOO_MANY_PHOTOS');
    expect(await code(addPhoto(other.user, l.id, await jpeg()))).toBe('NOT_FOUND');
    const view = await getMine(v.user, l.id);
    const left = await removePhoto(v.user, l.id, view.photos[0].id);
    expect(left.photos.map((p) => p.sortOrder)).toEqual([0, 1, 2, 3]);
    expect(fs.existsSync(path.join(storageDir, view.photos[0].url.split('/').pop()!))).toBe(false);
  });

  it('serves photos by random name only; odd names are refused', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    const view = await addPhoto(v.user, l.id, await jpeg());
    const name = view.photos[0].url.split('/').pop()!;
    const ok = await photoRoute.GET(new Request('http://localhost/x'), { params: Promise.resolve({ name }) });
    expect(ok.status).toBe(200);
    expect(ok.headers.get('content-type')).toBe('image/jpeg');
    for (const bad of ['..%2F..%2F.env', '../../.env', 'short.jpg', `${name}.php`, 'evil.svg']) {
      const res = await photoRoute.GET(new Request('http://localhost/x'), { params: Promise.resolve({ name: bad }) });
      expect(res.status).toBe(404);
    }
  });

  it('the upload route takes multipart form data from a signed-in vendor', async () => {
    const v = await makeVendor();
    const l = await tomatoListing(v);
    const { accessToken } = await login({ identifier: v.email!, password: PASSWORD }, meta('10.50.0.1'));
    const form = new FormData();
    form.set('file', new File([new Uint8Array(await jpeg())], 'my cat.png', { type: 'image/png' }));
    const res = await photosUploadRoute.POST(new Request('http://localhost/x', { method: 'POST', headers: { authorization: `Bearer ${accessToken}` }, body: form }), { params: Promise.resolve({ id: l.id }) });
    expect(res.status).toBe(201);
    const noFile = await photosUploadRoute.POST(new Request('http://localhost/x', { method: 'POST', headers: { authorization: `Bearer ${accessToken}` }, body: new FormData() }), { params: Promise.resolve({ id: l.id }) });
    expect(noFile.status).toBe(422);
  });
});

describe('jobs (RF-18, RF-40, RF-43, RF-01)', () => {
  const callJob = (name: string, token?: string, query = '') =>
    jobRoute.POST(new Request(`http://localhost/api/internal/jobs/${name}${query}`, { method: 'POST', headers: token ? { authorization: `Bearer ${token}` } : {} }), { params: Promise.resolve({ name }) });

  it('the job endpoint refuses a missing or wrong secret and unknown jobs', async () => {
    expect((await callJob('expire-holds')).status).toBe(401);
    expect((await callJob('expire-holds', 'wrong-secret')).status).toBe(401);
    expect((await callJob('expire-holds', process.env.CRON_SECRET + 'x')).status).toBe(401);
    expect((await callJob('nope', process.env.CRON_SECRET)).status).toBe(404);
    const ok = await callJob('expire-holds', process.env.CRON_SECRET);
    expect(ok.status).toBe(200);
    expect((await ok.json()).status).toBe('ok');
    const skipped = await (await callJob('expire-holds', process.env.CRON_SECRET, '?ifDue=1')).json();
    expect(skipped.status).toBe('skipped');
    expect(skipped.message).toBe('not due');
  });

  it('two runs at the same time never both work (advisory lock)', async () => {
    let started = 0;
    const slow = async () => { started++; await new Promise((r) => setTimeout(r, 300)); return 1; };
    const [a, b] = await Promise.all([runLocked('test-job', slow), runLocked('test-job', slow)]);
    expect([a.status, b.status].sort()).toEqual(['ok', 'skipped']);
    expect(started).toBe(1);
    // the lock is free again afterwards
    expect((await runLocked('test-job', async () => 0)).status).toBe('ok');
  });

  it('records errors without crashing and shows a stale job in red', async () => {
    setClock('2026-10-01T10:00:00Z');
    expect((await runJob('expire-holds')).status).toBe('ok');
    let status = (await jobStatus()).find((j) => j.name === 'expire-holds')!;
    expect(status.state).toBe('ok');
    expect((await jobStatus()).find((j) => j.name === 'freshness-sweep')!.state).toBe('never_run');
    advanceClock(16 * 60_000); // 3 x 5 minutes = 15
    status = (await jobStatus()).find((j) => j.name === 'expire-holds')!;
    expect(status.state).toBe('red');
    const failed = await runLocked('test-fail', async () => { throw new Error('boom'); });
    expect(failed.status).toBe('error');
    expect(failed.message).toBe('boom');
  });

  it('the admin job status route needs settings.manage', async () => {
    const no = await createAdminUser({ permissions: ['catalog.manage'] });
    const yes = await createAdminUser({ permissions: ['settings.manage'] });
    expect((await adminJobsRoute.GET((await adminSession(no, '10.60.0.1')).request('GET'))).status).toBe(403);
    const res = await adminJobsRoute.GET((await adminSession(yes, '10.60.0.2')).request('GET'));
    expect(res.status).toBe(200);
    expect((await res.json()).items.map((j: { name: string }) => j.name).sort()).toEqual(Object.keys(JOBS).sort());
  });

  it('expire-holds job frees stock', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const l = await publishListing(v.user, (await tomatoListing(v)).id);
    await db.transaction((tx) => reserve(tx, l.options[0].id, 4));
    advanceClock(16 * 60_000);
    expect((await runJob('expire-holds')).rows).toBe(1);
    expect((await runJob('expire-holds')).rows).toBe(0); // safe to run twice
    expect((await getMine(v.user, l.id)).options[0].quantityHeld).toBe(0);
    await assertLedger(l.id);
  });

  it('freshness-sweep expires old listings, writes the stock off, frees holds and sends one notice; running twice is safe', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const l = await publishListing(v.user, (await tomatoListing(v)).id); // harvested yesterday, 5 day shelf life: expires 2026-10-05
    await db.transaction((tx) => reserve(tx, l.options[0].id, 2));
    setClock('2026-10-04T12:00:00Z'); // under 33% left: Sell soon
    expect((await runJob('freshness-sweep')).rows).toBe(2); // 1 "Sell soon" notice + 1 feed score recalculation (B6)
    expect((await runJob('freshness-sweep')).rows).toBe(0); // one notice only
    expect((await db.select().from(notifications)).filter((n) => n.type === 'listing_sell_soon')).toHaveLength(1);
    setClock('2026-10-06T00:00:00Z');
    expect((await runJob('freshness-sweep')).rows).toBe(1);
    expect((await runJob('freshness-sweep')).rows).toBe(0);
    const view = await getMine(v.user, l.id);
    expect(view.status).toBe('expired');
    expect(view.options.every((o) => o.quantityAvailable === 0 && o.quantityHeld === 0)).toBe(true);
    const movements = await db.select().from(stockMovements);
    expect(movements.some((m) => m.reason === 'expiry_writeoff')).toBe(true);
    await assertLedger(l.id);
    expect(await code(resumeListing(v.user, l.id))).toBe('NOT_PAUSED');
    expect(await code(updateListing(v.user, l.id, { description: 'late' }))).toBe('NOT_EDITABLE');
  });

  it('stock-confirm-prompts: prompt after 3 days, pause after 6, one-tap resume, answering resets the count (RF-01)', async () => {
    setClock('2026-10-01T10:00:00Z');
    const v = await makeVendor();
    const tomato = await cropByName('Rice (local)'); // long shelf life
    const bag = await unitByCode('bag');
    const l0 = await createListing(v.user, { cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 100, quantity: 10 }] });
    const l = await publishListing(v.user, l0.id);
    const types = async () => (await db.select().from(notifications)).map((n) => n.type);

    advanceClock(2 * 86_400_000);
    expect((await runJob('stock-confirm-prompts')).rows).toBe(0); // 2 days: nothing yet
    advanceClock(1 * 86_400_000 + 60_000); // just over 3 days
    expect((await runJob('stock-confirm-prompts')).rows).toBe(1);
    expect((await runJob('stock-confirm-prompts')).rows).toBe(0); // no second prompt the same day
    expect(await types()).toEqual(['stock_confirm_prompt']);
    expect((await getMine(v.user, l.id)).status).toBe('active');

    advanceClock(3 * 86_400_000); // just over 6 days
    expect((await runJob('stock-confirm-prompts')).rows).toBe(1);
    expect((await getMine(v.user, l.id)).status).toBe('paused');
    expect(await types()).toContain('listing_auto_paused');
    expect((await runJob('stock-confirm-prompts')).rows).toBe(0);

    const back = await resumeListing(v.user, l.id); // one tap
    expect(back.status).toBe('active');
    const [row] = await db.select().from(listings).where(eq(listings.id, l.id));
    expect(row.promptCount).toBe(0);
    expect(row.lastConfirmedAt!.getTime()).toBe(now().getTime());

    // answering "yes" or editing stock keeps it alive
    advanceClock(3 * 86_400_000 + 60_000);
    await runJob('stock-confirm-prompts');
    await confirmListing(v.user, l.id);
    advanceClock(2 * 86_400_000);
    expect((await runJob('stock-confirm-prompts')).rows).toBe(0);
  });
});

describe('Other crops: report and mapping (RF-11)', () => {
  it('shows the most used custom names and maps them to a real crop, fixing shelf life and expiry', async () => {
    setClock('2026-10-01T10:00:00Z');
    const a = await makeVendor();
    const b = await makeVendor();
    const bag = await unitByCode('bag');
    const opt = [{ unitId: bag.id, priceMinor: 100, quantity: 5 }];
    await createListing(a.user, { customCropName: 'Bambara nut', harvestedDaysAgo: 1, options: opt });
    await createListing(b.user, { customCropName: 'bambara NUT', harvestedDaysAgo: 0, options: opt });
    await createListing(b.user, { customCropName: 'Sweet corn', harvestedDaysAgo: 0, options: opt });
    const report = await otherNamesReport();
    expect(report[0].listings).toBe(2);
    expect(report[0].stores).toBe(2);
    expect(report[0].name.toLowerCase()).toBe('bambara nut');
    expect(report).toHaveLength(2);

    const admin = await createAdminUser({ permissions: ['catalog.manage'] });
    const adminUser = await getAdminUser((await adminSession(admin, '10.70.0.1')).request('GET'));
    const groundnut = await cropByName('Groundnut'); // 120 days
    await expect(mapOtherName(adminUser, { name: 'No such name', cropId: groundnut.id }, meta())).rejects.toThrow();
    expect((await mapOtherName(adminUser, { name: 'Bambara Nut', cropId: groundnut.id }, meta())).mapped).toBe(2);
    const rows = await db.select().from(listings).where(eq(listings.cropId, groundnut.id));
    expect(rows).toHaveLength(2);
    for (const r of rows) {
      expect(r.customCropName).toBeNull();
      expect(r.shelfLifeDays).toBe(120);
      expect(r.expiresAt.getTime()).toBe(new Date(`${r.harvestedOn}T00:00:00Z`).getTime() + 120 * 86_400_000);
    }
    expect((await otherNamesReport()).map((r) => r.name)).toEqual(['Sweet corn']);
    expect((await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'catalog.other_name.map')))).toHaveLength(1);
  });

  it('the report route needs catalog.manage', async () => {
    const no = await createAdminUser({ permissions: ['vendors.review'] });
    expect((await otherNamesRoute.GET((await adminSession(no, '10.70.0.2')).request('GET'))).status).toBe(403);
  });
});

describe('listing routes', () => {
  it('create through the route with a bearer token', async () => {
    const v = await makeVendor();
    const { accessToken } = await login({ identifier: v.email!, password: PASSWORD }, meta('10.80.0.1'));
    const tomato = await cropByName('Tomato');
    const bag = await unitByCode('bag');
    const res = await listingsRoute.POST(new Request('http://localhost/api/v1/listings', {
      method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 12.5, quantity: 1 }] }),
    }));
    expect(res.status).toBe(422); // decimal money is refused
    const ok = await listingsRoute.POST(new Request('http://localhost/api/v1/listings', {
      method: 'POST', headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ cropId: tomato.id, harvestedDaysAgo: 0, options: [{ unitId: bag.id, priceMinor: 1250, quantity: 1 }] }),
    }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).listing.status).toBe('draft');
    expect((await listingsRoute.POST(new Request('http://localhost/api/v1/listings', { method: 'POST', body: '{}' }))).status).toBe(401);
  });
});
