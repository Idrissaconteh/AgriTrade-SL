// server/services/vendorStats.ts
// One row per store: rating numbers, completed orders, upheld complaints, Top Seller and the burst flag.
// Worked out by the server, never set by hand. Thresholds live in feed/config.ts (RATINGS).
import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { complaints, orders, profiles, ratings, stores, users, vendorProfiles, vendorStats } from '@/server/db/schema';
import { RATINGS } from '@/server/feed/config';
import { addDays, addHours, now } from '@/server/lib/time';
import { refreshBaseScoresForStore } from './feedScore';

/** Bayesian score: one lucky 5 star must not beat fifty 4.8s. (C * m + sum) / (C + count). */
export function bayes(sum: number, count: number): number {
  return (RATINGS.priorWeight * RATINGS.priorMean + sum) / (RATINGS.priorWeight + count);
}

/** The Top Seller rule. All parts must hold; it turns off by itself when one stops holding. */
export function isTopSeller(s: { ratingCount: number; distinctRaters: number; avgRating: number; upheld30d: number; storeActive: boolean; vendorActive: boolean }): boolean {
  const t = RATINGS.topSeller;
  return s.ratingCount >= t.minRatings && s.distinctRaters >= t.minRaters && s.avgRating >= t.minAverage
    && s.upheld30d === 0 && s.storeActive && s.vendorActive;
}

export async function recomputeStats(conn: DbOrTx, storeId: string) {
  const [agg] = await conn.select({
    count: sql<number>`count(*)::int`,
    sum: sql<number>`coalesce(sum(${ratings.stars}), 0)::int`,
    raters: sql<number>`count(distinct ${ratings.buyerUserId})::int`,
  }).from(ratings).where(and(eq(ratings.storeId, storeId), isNull(ratings.removedAt)));
  const [completed] = await conn.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.storeId, storeId), eq(orders.status, 'completed')));
  const [upheld] = await conn.select({ n: sql<number>`count(*)::int` }).from(complaints)
    .where(and(eq(complaints.storeId, storeId), eq(complaints.status, 'upheld'), gt(complaints.decidedAt, addDays(now(), -RATINGS.topSeller.noUpheldDays))));
  const [info] = await conn.select({ storeStatus: stores.status, userStatus: users.status, review: vendorProfiles.reviewStatus }).from(stores)
    .innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).innerJoin(users, eq(users.id, profiles.userId)).where(eq(stores.id, storeId));
  if (!info) return null;

  // a sudden burst of 5 star ratings from brand new accounts is flagged for an admin to look at
  const [burst] = await conn.select({ n: sql<number>`count(*)::int` }).from(ratings).innerJoin(users, eq(users.id, ratings.buyerUserId))
    .where(and(
      eq(ratings.storeId, storeId), isNull(ratings.removedAt), eq(ratings.stars, 5),
      gt(ratings.createdAt, addHours(now(), -RATINGS.burst.windowHours)), gt(users.createdAt, addDays(now(), -RATINGS.burst.accountAgeDays)),
    ));

  const avg = agg.count ? agg.sum / agg.count : 0;
  const values = {
    ratingCount: agg.count, ratingSum: agg.sum, avgRating: avg, distinctRaters: agg.raters,
    bayesScore: agg.count ? bayes(agg.sum, agg.count) : RATINGS.priorMean,
    completedOrders: completed.n, upheldComplaints30d: upheld.n,
    topSeller: isTopSeller({ ratingCount: agg.count, distinctRaters: agg.raters, avgRating: avg, upheld30d: upheld.n, storeActive: info.storeStatus === 'active', vendorActive: info.userStatus === 'active' && info.review === 'approved' }),
    burstFlag: burst.n >= RATINGS.burst.fiveStar, updatedAt: now(),
  };
  const [before] = await conn.select().from(vendorStats).where(eq(vendorStats.storeId, storeId));
  await conn.insert(vendorStats).values({ storeId, ...values }).onConflictDoUpdate({ target: vendorStats.storeId, set: values });
  // listings of this store get a new feed score when anything the score uses changed
  if (!before || before.bayesScore !== values.bayesScore || before.topSeller !== values.topSeller || before.upheldComplaints30d !== values.upheldComplaints30d || before.ratingCount !== values.ratingCount) {
    await refreshBaseScoresForStore(conn, storeId);
  }
  return values;
}

/** Job `vendor-stats` (hourly): recompute every store that has any activity. Also lets old complaints age out of the 30 days. */
export async function recomputeAllStats(limit = 500): Promise<number> {
  const rows = await db.execute<{ id: string }>(sql`
    SELECT s.id FROM stores s
    WHERE EXISTS (SELECT 1 FROM vendor_stats v WHERE v.store_id = s.id)
       OR EXISTS (SELECT 1 FROM ratings r WHERE r.store_id = s.id)
       OR EXISTS (SELECT 1 FROM complaints c WHERE c.store_id = s.id)
       OR EXISTS (SELECT 1 FROM orders o WHERE o.store_id = s.id AND o.status = 'completed')
    LIMIT ${limit}`);
  for (const r of rows.rows) await recomputeStats(db, r.id);
  return rows.rows.length;
}
