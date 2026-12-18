// server/services/events.ts
// Buyer events feed the "interest" part of the ranking. Kept 90 days, never shown to vendors per person,
// and kept apart from the study table (usage_events) on purpose (D33).
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { buyerCropAffinity, listings, stores, userEvents } from '@/server/db/schema';
import { FEED, type EventType } from '@/server/feed/config';
import { NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';

export const eventInput = z.object({
  listingId: idSchema,
  type: z.enum(['view', 'save', 'cart_add', 'contact', 'share']), // purchase is written by the order service, never by the app
}).strict();

/** Add an event and nudge the buyer's interest in that crop (capped at 1). */
export async function recordEventFor(conn: DbOrTx, buyerUserId: string, listingId: string, type: EventType) {
  const [l] = await conn.select({ cropId: listings.cropId, storeId: listings.storeId }).from(listings).where(eq(listings.id, listingId));
  if (!l) return;
  await conn.insert(userEvents).values({ buyerUserId, listingId, cropId: l.cropId, storeId: l.storeId, eventType: type });
  if (l.cropId) {
    const w = FEED.eventWeights[type] / FEED.eventScoreDivisor;
    await conn.insert(buyerCropAffinity).values({ buyerUserId, cropId: l.cropId, score: Math.min(1, w) })
      .onConflictDoUpdate({
        target: [buyerCropAffinity.buyerUserId, buyerCropAffinity.cropId],
        set: { score: sql`least(1, ${buyerCropAffinity.score} + ${w})`, updatedAt: now() },
      });
  }
}

/** POST /events. Only for listings that are visible to the public. */
export async function recordEvent(user: AuthUser, raw: unknown) {
  const input = eventInput.parse(raw);
  const [l] = await db.select({ id: listings.id }).from(listings)
    .innerJoin(stores, eq(stores.id, listings.storeId))
    .where(and(eq(listings.id, input.listingId), eq(listings.status, 'active'), eq(stores.status, 'active')));
  if (!l) throw NotFound('Listing not found.');
  await recordEventFor(db, user.id, input.listingId, input.type);
}

const WEIGHT_CASE = sql.raw(`CASE event_type ${Object.entries(FEED.eventWeights).map(([k, v]) => `WHEN '${k}' THEN ${v}`).join(' ')} ELSE 0 END`);

/**
 * Job `affinity-refresh`: rebuild each buyer's crop interest from the last 30 days of events, and the 7-day
 * popularity used for new buyers. Whole-table rebuild in one transaction (small tables at pilot size).
 */
export async function refreshAffinity(): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`DELETE FROM buyer_crop_affinity`);
    const inserted = await tx.execute(sql`
      INSERT INTO buyer_crop_affinity (buyer_user_id, crop_id, score, updated_at)
      SELECT buyer_user_id, crop_id, LEAST(1, SUM(${WEIGHT_CASE})::float8 / ${FEED.eventScoreDivisor}), ${now()}
      FROM user_events WHERE crop_id IS NOT NULL AND created_at > ${addDays(now(), -FEED.affinityWindowDays)}
      GROUP BY buyer_user_id, crop_id HAVING SUM(${WEIGHT_CASE}) > 0`);
    await tx.execute(sql`DELETE FROM crop_popularity`);
    await tx.execute(sql`
      INSERT INTO crop_popularity (crop_id, score, updated_at)
      SELECT crop_id, SUM(${WEIGHT_CASE})::float8 / NULLIF(MAX(SUM(${WEIGHT_CASE})) OVER (), 0), ${now()}
      FROM user_events WHERE crop_id IS NOT NULL AND created_at > ${addDays(now(), -FEED.popularityWindowDays)}
      GROUP BY crop_id HAVING SUM(${WEIGHT_CASE}) > 0`);
    return inserted.rowCount ?? 0;
  });
}

/** Job `cleanup` (events part): delete events older than 90 days, in batches. */
export async function cleanupEvents(batch = 5000): Promise<number> {
  const r = await db.execute(sql`
    DELETE FROM user_events WHERE id IN (SELECT id FROM user_events WHERE created_at < ${addDays(now(), -FEED.eventKeepDays)} LIMIT ${batch})`);
  return r.rowCount ?? 0;
}
