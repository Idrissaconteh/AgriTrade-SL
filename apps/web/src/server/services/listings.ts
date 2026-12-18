// server/services/listings.ts
// Vendor side of listings: one crop, one to four sell options (bag, kg, lb, set), each with its OWN price and
// stock (no conversion). Design: content/feed-workflow/02 and 03. The feed and buyer detail come in B6.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import {
  cropCategories, cropPriceRanges, cropUnits, crops, extraFieldDefs, extraFieldOptions, listingEvents, listingExtraValues,
  listingOptions, listingPhotos, listings, locations, profiles, stores, units, vendorProfiles,
} from '@/server/db/schema';
import { AppError, Conflict, Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import { freshness, OTHER_CROP_SHELF_LIFE_DAYS } from '@/server/lib/freshness';
import { fromStored, toStored } from '@/server/lib/quantity';
import { idSchema, moneyMinor } from '@/server/lib/schemas';
import { addHours, expiryFromHarvest, harvestDateFromDaysAgo, now } from '@/server/lib/time';
import { getStorage } from '@/server/storage';
import { MAX_PHOTOS_PER_LISTING, processPhoto } from '@/server/storage/images';
import type { AuthUser } from '@/server/auth/types';
import { recomputePriceFlag } from './priceFlags';
import { refreshBaseScore } from './feedScore';
import { listingHasOpenOrders } from './orders';
import { setTotalStock, addMovement, syncAvailability, heldQuantity, releaseExpiredHoldsForOption } from './stock';
import { track } from './usage';

export const HARVEST_EDIT_HOURS = 1;
const MAX_SHOWN_QTY = 100_000;

/* ---------- inputs ---------- */
const optionInput = z.object({
  unitId: idSchema,
  priceMinor: moneyMinor,
  quantity: z.number().min(0).max(MAX_SHOWN_QTY),            // shown quantity; kg and lb may have 2 decimals
  minOrderQty: z.number().positive().max(MAX_SHOWN_QTY).optional(),
  piecesPerSet: z.number().int().min(1).max(1000).optional(),
  note: z.string().trim().max(60).optional(),
}).strict();

const extraValue = z.object({ defId: idSchema, optionId: idSchema }).strict();

export const createListingInput = z.object({
  cropId: idSchema.optional(),
  customCropName: z.string().trim().min(2).max(60).optional(),
  districtId: idSchema.optional(),
  harvestedDaysAgo: z.number().int().min(0).max(365),
  description: z.string().trim().max(1000).optional(),
  options: z.array(optionInput).min(1).max(4),
  extras: z.array(extraValue).max(10).default([]),
}).strict().refine((v) => !!v.cropId !== !!v.customCropName, { message: 'Choose a crop, or type the name of another crop', path: ['cropId'] });

export const updateListingInput = z.object({
  description: z.string().trim().max(1000).nullable().optional(),
  districtId: idSchema.optional(),
  harvestedDaysAgo: z.number().int().min(0).max(365).optional(),
  extras: z.array(extraValue).max(10).optional(),
}).strict();

export const updateOptionInput = z.object({
  priceMinor: moneyMinor.optional(),
  minOrderQty: z.number().positive().max(MAX_SHOWN_QTY).optional(),
  note: z.string().trim().max(60).nullable().optional(),
  hidden: z.boolean().optional(),
}).strict();

export const stockInput = z.object({ total: z.number().min(0).max(MAX_SHOWN_QTY) }).strict();

/* ---------- loading and ownership ---------- */
async function vendorStore(user: AuthUser) {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors can do this.');
  const [row] = await db.select({
    storeId: stores.id, storeStatus: stores.status, districtId: stores.districtId, vendorProfileId: vendorProfiles.profileId,
  }).from(profiles)
    .innerJoin(vendorProfiles, eq(vendorProfiles.profileId, profiles.id))
    .innerJoin(stores, eq(stores.vendorProfileId, vendorProfiles.profileId))
    .where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!row) throw Forbidden('Finish vendor sign up first.');
  return row;
}

async function ownedListing(user: AuthUser, listingId: string, conn: DbOrTx = db) {
  idSchema.parse(listingId);
  const store = await vendorStore(user);
  const [l] = await conn.select().from(listings).where(and(eq(listings.id, listingId), eq(listings.storeId, store.storeId)));
  if (!l) throw NotFound('Listing not found.'); // also for other vendors' listings: no hint that it exists
  return { listing: l, store };
}

export async function vendorUserIdOfStore(conn: DbOrTx, storeId: string): Promise<string | null> {
  const [r] = await conn.select({ userId: profiles.userId }).from(stores)
    .innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(stores.id, storeId));
  return r?.userId ?? null;
}

async function logEvent(tx: DbOrTx, listingId: string, userId: string | null, type: string, detail?: unknown) {
  await tx.insert(listingEvents).values({ listingId, actorUserId: userId, type, detail: (detail ?? null) as object | null });
}

/* ---------- validation helpers ---------- */
interface CropInfo { id: string; shelfLifeDays: number; categoryId: string; active: boolean }

async function loadCrop(conn: DbOrTx, cropId: string): Promise<CropInfo> {
  const [c] = await conn.select({ id: crops.id, shelfLifeDays: crops.shelfLifeDays, categoryId: crops.categoryId, active: crops.active }).from(crops).where(eq(crops.id, cropId));
  if (!c || !c.active) throw Invalid('That crop is not available.');
  return c;
}

function harvest(daysAgo: number, shelfLifeDays: number) {
  if (daysAgo >= shelfLifeDays) throw Invalid('This crop usually does not last that long.');
  const harvestedOn = harvestDateFromDaysAgo(daysAgo);
  return { harvestedOn, expiresAt: expiryFromHarvest(harvestedOn, shelfLifeDays) };
}

interface PreparedOption {
  unitId: string; priceMinor: number; quantityAvailable: number; minOrderQty: number;
  piecesPerSet: number | null; note: string | null; outOfRange: boolean;
}

function stored(shown: number, scale: number, label: string): number {
  try { return toStored(shown, scale); } catch { throw Invalid(`${label} has too many decimal places for this unit.`); }
}

async function prepareOption(conn: DbOrTx, cropId: string | null, input: z.infer<typeof optionInput>): Promise<PreparedOption> {
  const [unit] = await conn.select().from(units).where(eq(units.id, input.unitId));
  if (!unit) throw Invalid('That unit does not exist.');
  if (cropId) {
    const [ok] = await conn.select({ u: cropUnits.unitId }).from(cropUnits).where(and(eq(cropUnits.cropId, cropId), eq(cropUnits.unitId, unit.id)));
    if (!ok) throw Invalid(`This crop cannot be sold per ${unit.name.toLowerCase()}.`); // RF-28
  }
  if (unit.requiresPieces && !input.piecesPerSet) throw Invalid('Say how many pieces are in one set.');
  if (!unit.requiresPieces && input.piecesPerSet) throw Invalid('Pieces per set only applies to sets.');
  const quantityAvailable = stored(input.quantity, unit.scale, 'The quantity');
  const minOrderQty = input.minOrderQty === undefined ? unit.scale : stored(input.minOrderQty, unit.scale, 'The minimum order');
  if (minOrderQty < 1) throw Invalid('The minimum order must be at least the smallest amount for this unit.');
  let outOfRange = false;
  if (cropId) {
    const [r] = await conn.select().from(cropPriceRanges).where(and(eq(cropPriceRanges.cropId, cropId), eq(cropPriceRanges.unitId, unit.id)));
    if (r && (input.priceMinor < r.minMinor || input.priceMinor > r.maxMinor)) outOfRange = true; // RF-06: flag, do not block
  }
  return { unitId: unit.id, priceMinor: input.priceMinor, quantityAvailable, minOrderQty, piecesPerSet: input.piecesPerSet ?? null, note: input.note ?? null, outOfRange };
}

async function otherCategoryId(conn: DbOrTx): Promise<string | null> {
  const [c] = await conn.select({ id: cropCategories.id }).from(cropCategories).where(eq(cropCategories.key, 'other'));
  return c?.id ?? null;
}

async function validateExtras(conn: DbOrTx, categoryId: string | null, cropId: string | null, extras: z.infer<typeof extraValue>[]) {
  if (new Set(extras.map((e) => e.defId)).size !== extras.length) throw Invalid('Each extra can only be chosen once.');
  if (!extras.length) return;
  const defs = await conn.select().from(extraFieldDefs).where(inArray(extraFieldDefs.id, extras.map((e) => e.defId)));
  const opts = await conn.select().from(extraFieldOptions).where(inArray(extraFieldOptions.id, extras.map((e) => e.optionId)));
  for (const e of extras) {
    const def = defs.find((d) => d.id === e.defId);
    const opt = opts.find((o) => o.id === e.optionId);
    if (!def || !def.active || !opt || !opt.active || opt.defId !== def.id) throw Invalid('One of the extras is not available.');
    const generic = !def.appliesToCategoryId && !def.appliesToCropId;
    const matches = (def.appliesToCropId && def.appliesToCropId === cropId) || (def.appliesToCategoryId && def.appliesToCategoryId === categoryId);
    if (!generic && !matches) throw Invalid('One of the extras does not apply to this crop.');
  }
}

async function replaceExtras(tx: DbOrTx, listingId: string, extras: z.infer<typeof extraValue>[]) {
  await tx.delete(listingExtraValues).where(eq(listingExtraValues.listingId, listingId));
  if (extras.length) await tx.insert(listingExtraValues).values(extras.map((e) => ({ listingId, defId: e.defId, optionId: e.optionId })));
}

/* ---------- view ---------- */
export async function listingView(listingId: string, conn: DbOrTx = db) {
  const [l] = await conn.select().from(listings).where(eq(listings.id, listingId));
  if (!l) throw NotFound('Listing not found.');
  const [crop] = l.cropId ? await conn.select({ id: crops.id, name: crops.nameEn }).from(crops).where(eq(crops.id, l.cropId)) : [];
  const [district] = await conn.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.id, l.districtId));
  const opts = await conn.select({ o: listingOptions, unit: units }).from(listingOptions)
    .innerJoin(units, eq(units.id, listingOptions.unitId)).where(eq(listingOptions.listingId, listingId)).orderBy(asc(units.code));
  const options = [];
  for (const { o, unit } of opts) {
    const held = await heldQuantity(conn, o.id);
    options.push({
      id: o.id, unit: { id: unit.id, code: unit.code, name: unit.name, scale: unit.scale }, priceMinor: o.priceMinor,
      quantityAvailable: fromStored(o.quantityAvailable, unit.scale), quantityHeld: fromStored(held, unit.scale),
      quantityTotal: fromStored(o.quantityAvailable + held, unit.scale),
      minOrderQty: fromStored(o.minOrderQty, unit.scale), piecesPerSet: o.piecesPerSet, note: o.note, status: o.status,
    });
  }
  const photos = await conn.select().from(listingPhotos).where(eq(listingPhotos.listingId, listingId)).orderBy(asc(listingPhotos.sortOrder));
  const extras = await conn.select().from(listingExtraValues).where(eq(listingExtraValues.listingId, listingId));
  const fr = freshness(l.expiresAt, l.shelfLifeDays);
  return {
    id: l.id, storeId: l.storeId, status: l.status, crop: crop ?? null, customCropName: l.customCropName, district,
    harvestedOn: l.harvestedOn, expiresAt: l.expiresAt, freshness: { label: fr.label, daysLeft: fr.daysLeft },
    description: l.description, priceFlag: l.priceFlag, publishedAt: l.publishedAt, lastConfirmedAt: l.lastConfirmedAt,
    options, extras: extras.map((e) => ({ defId: e.defId, optionId: e.optionId })),
    photos: photos.map((p) => ({ id: p.id, url: photoUrl(p.storageKey, p.externalUrl), thumbUrl: photoUrl(p.thumbKey, p.externalUrl), sortOrder: p.sortOrder, external: !!p.externalUrl })),
  };
}

/* ---------- create and edit ---------- */
export async function createListing(user: AuthUser, raw: unknown) {
  const input = createListingInput.parse(raw);
  const store = await vendorStore(user);
  const id = await db.transaction(async (tx) => {
    const crop = input.cropId ? await loadCrop(tx, input.cropId) : null;
    const shelf = crop?.shelfLifeDays ?? OTHER_CROP_SHELF_LIFE_DAYS;
    const { harvestedOn, expiresAt } = harvest(input.harvestedDaysAgo, shelf);
    const districtId = input.districtId ?? store.districtId;
    const [d] = await tx.select({ id: locations.id }).from(locations).where(and(eq(locations.id, districtId), eq(locations.type, 'district')));
    if (!d) throw Invalid('Choose a district from the list.');

    const unitSeen = new Set<string>();
    const prepared: PreparedOption[] = [];
    for (const o of input.options) {
      if (unitSeen.has(o.unitId)) throw Invalid('Each unit can only be added once.');
      unitSeen.add(o.unitId);
      prepared.push(await prepareOption(tx, crop?.id ?? null, o));
    }
    const categoryId = crop?.categoryId ?? (await otherCategoryId(tx));
    await validateExtras(tx, categoryId, crop?.id ?? null, input.extras);

    const [l] = await tx.insert(listings).values({
      storeId: store.storeId, cropId: crop?.id ?? null, customCropName: crop ? null : input.customCropName!, districtId,
      shelfLifeDays: shelf, harvestedOn, expiresAt, description: input.description ?? null, status: 'draft',
      priceFlag: prepared.some((p) => p.outOfRange),
    }).returning({ id: listings.id });
    for (const p of prepared) {
      const { outOfRange: _ignored, ...cols } = p;
      void _ignored;
      const [o] = await tx.insert(listingOptions).values({ listingId: l.id, ...cols, quantityAvailable: cols.quantityAvailable, status: cols.quantityAvailable > 0 ? 'active' : 'sold_out' }).returning({ id: listingOptions.id });
      if (cols.quantityAvailable > 0) await addMovement(tx, o.id, cols.quantityAvailable, 'initial', null, user.id);
    }
    await replaceExtras(tx, l.id, input.extras);
    await logEvent(tx, l.id, user.id, 'created', { cropId: crop?.id ?? null, custom: input.customCropName ?? null });
    return l.id;
  });
  void track({ id: user.id, role: 'vendor' }, 'listing_created');
  return listingView(id);
}

export async function updateListing(user: AuthUser, listingId: string, raw: unknown) {
  const input = updateListingInput.parse(raw);
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    if (listing.status === 'removed' || listing.status === 'expired') throw Conflict('NOT_EDITABLE', 'This listing can no longer be edited. Use Re-list.');
    const set: Partial<typeof listings.$inferInsert> = { updatedAt: now() };

    if (input.description !== undefined) set.description = input.description;
    if (input.districtId) {
      const [d] = await tx.select({ id: locations.id }).from(locations).where(and(eq(locations.id, input.districtId), eq(locations.type, 'district')));
      if (!d) throw Invalid('Choose a district from the list.');
      set.districtId = input.districtId;
    }
    if (input.harvestedDaysAgo !== undefined) {
      // After publishing, the harvest date is locked after 1 hour so old produce cannot be made to look fresh (RF-04).
      if (listing.publishedAt && now() > addHours(listing.publishedAt, HARVEST_EDIT_HOURS)) {
        throw new AppError('HARVEST_LOCKED', 403, 'The harvest date is locked after the first hour. Use Re-list for a new harvest.');
      }
      const { harvestedOn, expiresAt } = harvest(input.harvestedDaysAgo, listing.shelfLifeDays);
      set.harvestedOn = harvestedOn;
      set.expiresAt = expiresAt;
      await logEvent(tx, listing.id, user.id, 'harvest_edit', { from: listing.harvestedOn, to: harvestedOn });
    }
    if (input.extras) {
      const [crop] = listing.cropId ? await tx.select({ categoryId: crops.categoryId }).from(crops).where(eq(crops.id, listing.cropId)) : [];
      await validateExtras(tx, crop?.categoryId ?? (await otherCategoryId(tx)), listing.cropId, input.extras);
      await replaceExtras(tx, listing.id, input.extras);
    }
    await tx.update(listings).set(set).where(eq(listings.id, listing.id));
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/* ---------- sell options and stock ---------- */
export async function addOption(user: AuthUser, listingId: string, raw: unknown) {
  const input = optionInput.parse(raw);
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    if (listing.status === 'removed' || listing.status === 'expired') throw Conflict('NOT_EDITABLE', 'This listing can no longer be edited.');
    const [dup] = await tx.select({ id: listingOptions.id }).from(listingOptions).where(and(eq(listingOptions.listingId, listing.id), eq(listingOptions.unitId, input.unitId)));
    if (dup) throw Invalid('This unit is already on the listing.');
    const p = await prepareOption(tx, listing.cropId, input);
    const { outOfRange: _ignored, ...cols } = p;
    void _ignored;
    const [o] = await tx.insert(listingOptions).values({ listingId: listing.id, ...cols, status: cols.quantityAvailable > 0 ? 'active' : 'sold_out' }).returning({ id: listingOptions.id });
    if (cols.quantityAvailable > 0) await addMovement(tx, o.id, cols.quantityAvailable, 'initial', null, user.id);
    await recomputePriceFlag(tx, listing.id);
    await syncAvailability(tx, listing.id);
    await logEvent(tx, listing.id, user.id, 'option_added', { unitId: input.unitId });
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

async function ownedOption(tx: DbOrTx, user: AuthUser, listingId: string, optionId: string) {
  const { listing } = await ownedListing(user, listingId, tx);
  idSchema.parse(optionId);
  const [row] = await tx.select({ o: listingOptions, unit: units }).from(listingOptions)
    .innerJoin(units, eq(units.id, listingOptions.unitId))
    .where(and(eq(listingOptions.id, optionId), eq(listingOptions.listingId, listing.id)));
  if (!row) throw NotFound('Sell option not found.');
  return { listing, option: row.o, unit: row.unit };
}

export async function updateOption(user: AuthUser, listingId: string, optionId: string, raw: unknown) {
  const input = updateOptionInput.parse(raw);
  await db.transaction(async (tx) => {
    const { listing, option, unit } = await ownedOption(tx, user, listingId, optionId);
    const set: Partial<typeof listingOptions.$inferInsert> = { updatedAt: now() };
    if (input.priceMinor !== undefined) set.priceMinor = input.priceMinor; // price changes only affect NEW orders
    if (input.minOrderQty !== undefined) set.minOrderQty = stored(input.minOrderQty, unit.scale, 'The minimum order');
    if (input.note !== undefined) set.note = input.note;
    if (input.hidden === true) set.status = 'hidden';
    if (input.hidden === false && option.status === 'hidden') set.status = option.quantityAvailable > 0 ? 'active' : 'sold_out';
    await tx.update(listingOptions).set(set).where(eq(listingOptions.id, option.id));
    await recomputePriceFlag(tx, listing.id);
    await syncAvailability(tx, listing.id);
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** The vendor says how much they have in total for one option. Also counts as "still available" (RF-01). */
export async function setStock(user: AuthUser, listingId: string, optionId: string, raw: unknown) {
  const { total } = stockInput.parse(raw);
  await db.transaction(async (tx) => {
    const { listing, unit } = await ownedOption(tx, user, listingId, optionId);
    if (listing.status === 'removed' || listing.status === 'expired') throw Conflict('NOT_EDITABLE', 'This listing can no longer be edited.');
    await setTotalStock(tx, optionId, stored(total, unit.scale, 'The quantity'), user.id);
    await tx.update(listings).set({ lastConfirmedAt: now(), promptCount: 0, updatedAt: now() }).where(eq(listings.id, listing.id));
    await logEvent(tx, listing.id, user.id, 'stock_edit', { optionId, total });
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/* ---------- life cycle ---------- */
export async function publishListing(user: AuthUser, listingId: string) {
  await db.transaction(async (tx) => {
    const { listing, store } = await ownedListing(user, listingId, tx);
    if (listing.status !== 'draft') throw Conflict('NOT_DRAFT', 'This listing is already published.');
    if (store.storeStatus !== 'active') throw Conflict('NOT_APPROVED', 'Your store is not approved yet. You can keep preparing listings.');
    if (listing.expiresAt <= now()) throw Conflict('EXPIRED', 'The harvest is too old to sell.');
    const usable = await tx.select({ id: listingOptions.id }).from(listingOptions)
      .where(and(eq(listingOptions.listingId, listing.id), eq(listingOptions.status, 'active'), sql`${listingOptions.quantityAvailable} > 0`));
    if (!usable.length) throw Conflict('NO_STOCK', 'Add at least one sell option with stock first.');
    await tx.update(listings).set({ status: 'active', publishedAt: now(), lastConfirmedAt: now(), promptCount: 0, updatedAt: now() }).where(eq(listings.id, listing.id));
    await logEvent(tx, listing.id, user.id, 'published');
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

export async function pauseListing(user: AuthUser, listingId: string) {
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    if (listing.status !== 'active' && listing.status !== 'sold_out') throw Conflict('NOT_ACTIVE', 'Only a live listing can be paused.');
    await tx.update(listings).set({ status: 'paused', updatedAt: now() }).where(eq(listings.id, listing.id));
    await logEvent(tx, listing.id, user.id, 'paused');
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** One tap: back in the feed if the harvest is still fresh. Counts as "still available". */
export async function resumeListing(user: AuthUser, listingId: string) {
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    if (listing.status !== 'paused') throw Conflict('NOT_PAUSED', 'This listing is not paused.');
    if (listing.expiresAt <= now()) throw Conflict('EXPIRED', 'The harvest is too old to sell. Use Re-list.');
    await tx.update(listings).set({ status: 'active', lastConfirmedAt: now(), promptCount: 0, updatedAt: now() }).where(eq(listings.id, listing.id));
    await syncAvailability(tx, listing.id);
    await logEvent(tx, listing.id, user.id, 'resumed');
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** "Yes, still available" on the prompt. A paused listing is resumed. */
export async function confirmListing(user: AuthUser, listingId: string) {
  const { listing } = await ownedListing(user, listingId);
  if (listing.status === 'paused') return resumeListing(user, listingId);
  if (listing.status !== 'active' && listing.status !== 'sold_out') throw Conflict('NOT_ACTIVE', 'Only a live listing can be confirmed.');
  await db.update(listings).set({ lastConfirmedAt: now(), promptCount: 0, updatedAt: now() }).where(eq(listings.id, listing.id));
  await logEvent(db, listing.id, user.id, 'confirmed');
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** "Sold out": everything on hand is gone (units held for paying buyers stay held). */
export async function markSoldOut(user: AuthUser, listingId: string) {
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    const opts = await tx.select({ id: listingOptions.id }).from(listingOptions).where(eq(listingOptions.listingId, listing.id));
    for (const o of opts) {
      await releaseExpiredHoldsForOption(tx, o.id);
      await setTotalStock(tx, o.id, await heldQuantity(tx, o.id), user.id);
    }
    await tx.update(listings).set({ lastConfirmedAt: now(), promptCount: 0, updatedAt: now() }).where(eq(listings.id, listing.id));
    await logEvent(tx, listing.id, user.id, 'sold_out_by_vendor');
  });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** Remove a listing from sale. Refused while buyers are paying for it. */
export async function removeListing(user: AuthUser, listingId: string) {
  await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    const opts = await tx.select({ id: listingOptions.id }).from(listingOptions).where(eq(listingOptions.listingId, listing.id));
    for (const o of opts) {
      await releaseExpiredHoldsForOption(tx, o.id);
      if ((await heldQuantity(tx, o.id)) > 0) throw Conflict('HAS_OPEN_ORDERS', 'Buyers are paying for this listing. Pause it instead.');
    }
    if (await listingHasOpenOrders(tx, listing.id)) throw Conflict('HAS_OPEN_ORDERS', 'This listing has open orders. Pause it instead.');
    await tx.update(listings).set({ status: 'removed', updatedAt: now() }).where(eq(listings.id, listing.id));
    await logEvent(tx, listing.id, user.id, 'removed');
  });
}

/** Re-list / duplicate: a new draft with the same crop, prices, units, description and extras. Stock and harvest start fresh. */
export async function duplicateListing(user: AuthUser, listingId: string) {
  const id = await db.transaction(async (tx) => {
    const { listing } = await ownedListing(user, listingId, tx);
    const shelf = listing.shelfLifeDays;
    const harvestedOn = harvestDateFromDaysAgo(0);
    const [copy] = await tx.insert(listings).values({
      storeId: listing.storeId, cropId: listing.cropId, customCropName: listing.customCropName, districtId: listing.districtId,
      shelfLifeDays: shelf, harvestedOn, expiresAt: expiryFromHarvest(harvestedOn, shelf), description: listing.description, status: 'draft',
      priceFlag: listing.priceFlag,
    }).returning({ id: listings.id });
    const opts = await tx.select().from(listingOptions).where(eq(listingOptions.listingId, listing.id));
    for (const o of opts) {
      await tx.insert(listingOptions).values({
        listingId: copy.id, unitId: o.unitId, priceMinor: o.priceMinor, quantityAvailable: 0, minOrderQty: o.minOrderQty,
        piecesPerSet: o.piecesPerSet, note: o.note, status: 'sold_out',
      });
    }
    const extras = await tx.select().from(listingExtraValues).where(eq(listingExtraValues.listingId, listing.id));
    if (extras.length) await tx.insert(listingExtraValues).values(extras.map((e) => ({ listingId: copy.id, defId: e.defId, optionId: e.optionId })));
    await logEvent(tx, copy.id, user.id, 'duplicated', { from: listing.id });
    return copy.id;
  });
  return listingView(id);
}

/* ---------- reading (vendor) ---------- */
export async function listMine(user: AuthUser, status?: string) {
  const store = await vendorStore(user);
  const rows = await db.select({ id: listings.id }).from(listings)
    .where(and(eq(listings.storeId, store.storeId), status ? eq(listings.status, status as typeof listings.$inferSelect.status) : undefined))
    .orderBy(desc(listings.createdAt)).limit(100);
  const out = [];
  for (const r of rows) out.push(await listingView(r.id));
  return out;
}

export async function getMine(user: AuthUser, listingId: string) {
  await ownedListing(user, listingId);
  return listingView(listingId);
}

/* ---------- photos ---------- */
export async function addPhoto(user: AuthUser, listingId: string, file: Buffer) {
  const { listing } = await ownedListing(user, listingId);
  if (listing.status === 'removed') throw Conflict('NOT_EDITABLE', 'This listing can no longer be edited.');
  const existing = await db.select({ id: listingPhotos.id }).from(listingPhotos).where(eq(listingPhotos.listingId, listing.id));
  if (existing.length >= MAX_PHOTOS_PER_LISTING) throw Conflict('TOO_MANY_PHOTOS', `A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`);
  const p = await processPhoto(file);
  const storage = getStorage();
  await storage.put(p.key, p.main, 'image/jpeg');
  await storage.put(p.thumbKey, p.thumb, 'image/jpeg');
  try {
    await db.insert(listingPhotos).values({
      listingId: listing.id, storageKey: p.key, thumbKey: p.thumbKey, sortOrder: existing.length, bytes: p.main.length, width: p.width, height: p.height,
    });
  } catch (err) {
    await storage.delete(p.key);
    await storage.delete(p.thumbKey);
    throw err;
  }
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

/** The address a phone uses to show a photo: our own file, or the link the vendor gave. */
export const photoUrl = (key: string | null, externalUrl: string | null): string => (externalUrl ?? `/api/v1/photos/${key}`);

export const photoLinkInput = z.object({ url: z.string().trim().max(500) }).strict();

/** Only a plain https link to a public website: no passwords in it, no raw IP addresses, no local names. The server never opens it. */
export function checkPhotoLink(raw: string): string {
  let u: URL;
  try { u = new URL(raw); } catch { throw Invalid('That does not look like a web address.'); }
  const host = u.hostname.toLowerCase();
  const isIp = /^[0-9.]+$/.test(host) || host.includes(':') || host.startsWith('[');
  if (u.protocol !== 'https:') throw Invalid('The link must start with https://');
  if (u.username || u.password) throw Invalid('The link must not contain a password.');
  if (isIp || host === 'localhost' || !host.includes('.') || host.endsWith('.local') || host.endsWith('.internal')) throw Invalid('Use a link to a public website, not an address on a private network.');
  return u.toString();
}

/** Add a photo by link instead of uploading a file. The phone shows it straight from that website. */
export async function addPhotoLink(user: AuthUser, listingId: string, raw: unknown) {
  const { url } = photoLinkInput.parse(raw);
  const clean = checkPhotoLink(url);
  const { listing } = await ownedListing(user, listingId);
  if (listing.status === 'removed') throw Conflict('NOT_EDITABLE', 'This listing can no longer be edited.');
  const existing = await db.select({ id: listingPhotos.id }).from(listingPhotos).where(eq(listingPhotos.listingId, listing.id));
  if (existing.length >= MAX_PHOTOS_PER_LISTING) throw Conflict('TOO_MANY_PHOTOS', `A listing can have at most ${MAX_PHOTOS_PER_LISTING} photos.`);
  await db.insert(listingPhotos).values({ listingId: listing.id, externalUrl: clean, sortOrder: existing.length });
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}

export async function removePhoto(user: AuthUser, listingId: string, photoId: string) {
  const { listing } = await ownedListing(user, listingId);
  idSchema.parse(photoId);
  const [photo] = await db.select().from(listingPhotos).where(and(eq(listingPhotos.id, photoId), eq(listingPhotos.listingId, listing.id)));
  if (!photo) throw NotFound('Photo not found.');
  await db.transaction(async (tx) => {
    await tx.delete(listingPhotos).where(eq(listingPhotos.id, photo.id));
    const rest = await tx.select().from(listingPhotos).where(eq(listingPhotos.listingId, listing.id)).orderBy(asc(listingPhotos.sortOrder));
    for (let i = 0; i < rest.length; i++) if (rest[i].sortOrder !== i) await tx.update(listingPhotos).set({ sortOrder: i }).where(eq(listingPhotos.id, rest[i].id));
  });
  if (photo.storageKey) await getStorage().delete(photo.storageKey);
  if (photo.thumbKey) await getStorage().delete(photo.thumbKey);
  await refreshBaseScore(db, listingId);
  return listingView(listingId);
}
