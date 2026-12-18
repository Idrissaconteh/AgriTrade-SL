// server/services/feedScore.ts
// listings.base_score = freshness + trust + quality + new-vendor boost - complaint penalty (each already weighted).
// Nearness and interest are added at request time by FeedService. Recomputed hourly by a job and whenever a
// listing, its stock or its vendor's stats change. Never imports ListingService (ListingService calls this).
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import {
  crops, extraFieldDefs, listingExtraValues, listingPhotos, listings, stores, vendorStats,
} from '@/server/db/schema';
import { FEED } from '@/server/feed/config';
import { freshness } from '@/server/lib/freshness';
import { addMinutes, now } from '@/server/lib/time';

const DAY_MS = 86_400_000;

export interface ScoreParts { freshness: number; trust: number; quality: number; boost: number; penalty: number; base: number }

export function combine(parts: Omit<ScoreParts, 'base'>): number {
  const w = FEED.weights;
  return w.freshness * parts.freshness + w.trust * parts.trust + w.quality * parts.quality + parts.boost - parts.penalty;
}

export function newVendorBoost(storeCreatedAt: Date, publishedListings: number, at: Date = now()): number {
  const ageDays = (at.getTime() - storeCreatedAt.getTime()) / DAY_MS;
  if (ageDays >= FEED.newVendor.fadeDays || publishedListings > FEED.newVendor.maxListings) return 0;
  return FEED.newVendor.maxBoost * (1 - Math.max(0, ageDays) / FEED.newVendor.fadeDays);
}

export function complaintPenalty(upheld30d: number): number {
  return Math.min(FEED.complaint.max, FEED.complaint.perUpheld * upheld30d);
}

export function trustScore(stats: { ratingCount: number; bayesScore: number } | null, verified: boolean): number {
  const base = stats && stats.ratingCount > 0 ? stats.bayesScore / 5 : FEED.trust.neutral;
  return Math.min(1, base + (verified ? FEED.trust.verifiedBonus : 0));
}

export async function scorePartsFor(conn: DbOrTx, listingId: string, at: Date = now()): Promise<ScoreParts | null> {
  const [l] = await conn.select().from(listings).where(eq(listings.id, listingId));
  if (!l) return null;
  const [s] = await conn.select().from(stores).where(eq(stores.id, l.storeId));
  const [stats] = await conn.select().from(vendorStats).where(eq(vendorStats.storeId, l.storeId));
  const [photos] = await conn.select({ n: sql<number>`count(*)::int` }).from(listingPhotos).where(eq(listingPhotos.listingId, l.id));
  const [published] = await conn.select({ n: sql<number>`count(*)::int` }).from(listings)
    .where(and(eq(listings.storeId, l.storeId), sql`${listings.publishedAt} IS NOT NULL`));

  // quality: photos 0.4, description 0.2, all applicable dropdown extras chosen 0.2, price in the normal range 0.2
  let categoryId: string | null = null;
  if (l.cropId) {
    const [c] = await conn.select({ categoryId: crops.categoryId }).from(crops).where(eq(crops.id, l.cropId));
    categoryId = c?.categoryId ?? null;
  }
  const defs = await conn.select({ id: extraFieldDefs.id }).from(extraFieldDefs).where(and(
    eq(extraFieldDefs.active, true),
    or(
      and(isNull(extraFieldDefs.appliesToCategoryId), isNull(extraFieldDefs.appliesToCropId)),
      l.cropId ? eq(extraFieldDefs.appliesToCropId, l.cropId) : undefined,
      categoryId ? eq(extraFieldDefs.appliesToCategoryId, categoryId) : undefined,
    ),
  ));
  const filled = defs.length
    ? await conn.select({ d: listingExtraValues.defId }).from(listingExtraValues).where(and(eq(listingExtraValues.listingId, l.id), inArray(listingExtraValues.defId, defs.map((d) => d.id))))
    : [];
  const q = FEED.quality;
  const quality = (photos.n > 0 ? q.photos : 0) + (l.description ? q.description : 0)
    + (filled.length >= defs.length ? q.extras : 0) + (l.priceFlag ? 0 : q.normalPrice);

  const parts = {
    freshness: freshness(l.expiresAt, l.shelfLifeDays, at).ratio,
    trust: trustScore(stats ?? null, !!s?.verified),
    quality,
    boost: s ? newVendorBoost(s.createdAt, published.n, at) : 0,
    penalty: complaintPenalty(stats?.upheldComplaints30d ?? 0),
  };
  return { ...parts, base: combine(parts) };
}

/** Work out and store base_score for one listing. Cheap; called after listing, stock and stats changes. */
export async function refreshBaseScore(conn: DbOrTx, listingId: string) {
  const parts = await scorePartsFor(conn, listingId);
  if (!parts) return;
  await conn.update(listings).set({ baseScore: parts.base, baseScoreAt: now() }).where(eq(listings.id, listingId));
}

export async function refreshBaseScoresForStore(conn: DbOrTx, storeId: string) {
  const rows = await conn.select({ id: listings.id }).from(listings).where(and(eq(listings.storeId, storeId), eq(listings.status, 'active')));
  for (const r of rows) await refreshBaseScore(conn, r.id);
}

/** Job step: recompute base_score for active listings whose score is older than about an hour. */
export async function recomputeBaseScores(limit: number): Promise<number> {
  const stale = await db.select({ id: listings.id }).from(listings)
    .where(and(eq(listings.status, 'active'), or(isNull(listings.baseScoreAt), lt(listings.baseScoreAt, addMinutes(now(), -FEED.baseScoreMaxAgeMinutes)))))
    .orderBy(asc(listings.baseScoreAt)).limit(limit);
  for (const r of stale) await refreshBaseScore(db, r.id);
  return stale.length;
}
