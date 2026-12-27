// server/services/priceFlags.ts
// The price flag on a listing (RF-06). A listing is flagged when the price of any of its sell options is outside the
// price limit (lowest and highest allowed price) that an admin set for that crop and unit of sale in Price Control.
// A flag blocks buyer visibility and checkout until an admin clears it, while the vendor can still edit the listing.
// Listings with an "Other" crop have no limit, so they are never flagged. This file holds the one rule, so listings,
// the catalog and Price Control agree.
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { DbOrTx } from '@/server/db';
import { cropPriceRanges, listingOptions, listings, units } from '@/server/db/schema';
import { now } from '@/server/lib/time';

/** Work out the flag for one listing from its options and the limits, and store it. */
export async function recomputePriceFlag(tx: DbOrTx, listingId: string) {
  const [l] = await tx.select({ cropId: listings.cropId }).from(listings).where(eq(listings.id, listingId));
  let flag = false;
  if (l?.cropId) {
    const rows = await tx.select({ price: listingOptions.priceMinor, min: cropPriceRanges.minMinor, max: cropPriceRanges.maxMinor })
      .from(listingOptions)
      .innerJoin(cropPriceRanges, and(eq(cropPriceRanges.cropId, l.cropId), eq(cropPriceRanges.unitId, listingOptions.unitId)))
      .where(eq(listingOptions.listingId, listingId));
    flag = rows.some((r) => r.price < r.min || r.price > r.max);
  }
  await tx.update(listings).set({ priceFlag: flag, updatedAt: now() }).where(eq(listings.id, listingId));
  return flag;
}

/**
 * Re-check every listing of one crop after its limits changed, so the flags are right straight away and not only when a
 * vendor next edits. Only listings whose flag changes are touched. Removed listings are left alone.
 */
export async function recomputeFlagsForCrop(tx: DbOrTx, cropId: string): Promise<{ flagged: number; cleared: number }> {
  const r = await tx.execute<{ price_flag: boolean }>(sql`
    update listings l set price_flag = x.flag, updated_at = ${now()}
    from (
      select li.id, exists (
        select 1 from listing_options o
        join crop_price_ranges r on r.crop_id = li.crop_id and r.unit_id = o.unit_id
        where o.listing_id = li.id and (o.price_minor < r.min_minor or o.price_minor > r.max_minor)
      ) as flag
      from listings li where li.crop_id = ${cropId} and li.status <> 'removed'
    ) x
    where l.id = x.id and l.price_flag <> x.flag
    returning l.price_flag`);
  const flagged = r.rows.filter((x) => x.price_flag).length;
  return { flagged, cleared: r.rows.length - flagged };
}

export interface FlagDetail { unitName: string; priceMinor: number; minMinor: number; maxMinor: number; direction: 'below' | 'above' }

/** Why each of these listings is flagged: the sell options that are outside the limit, with the limit they broke. */
export async function flagDetails(conn: DbOrTx, listingIds: string[]): Promise<Map<string, FlagDetail[]>> {
  const out = new Map<string, FlagDetail[]>();
  if (!listingIds.length) return out;
  const rows = await conn.select({
    listingId: listingOptions.listingId, unitName: units.name, price: listingOptions.priceMinor, min: cropPriceRanges.minMinor, max: cropPriceRanges.maxMinor,
  }).from(listingOptions)
    .innerJoin(listings, eq(listings.id, listingOptions.listingId))
    .innerJoin(cropPriceRanges, and(eq(cropPriceRanges.cropId, listings.cropId), eq(cropPriceRanges.unitId, listingOptions.unitId)))
    .innerJoin(units, eq(units.id, listingOptions.unitId))
    .where(and(inArray(listingOptions.listingId, listingIds), sql`(${listingOptions.priceMinor} < ${cropPriceRanges.minMinor} or ${listingOptions.priceMinor} > ${cropPriceRanges.maxMinor})`));
  for (const r of rows) {
    const list = out.get(r.listingId) ?? [];
    list.push({ unitName: r.unitName, priceMinor: r.price, minMinor: r.min, maxMinor: r.max, direction: r.price < r.min ? 'below' : 'above' });
    out.set(r.listingId, list);
  }
  return out;
}
