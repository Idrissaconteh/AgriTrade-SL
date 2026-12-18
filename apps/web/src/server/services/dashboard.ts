// server/services/dashboard.ts
// The counts on the admin home page. Each count is only included when the admin has the permission to act on it,
// so the page never shows a number the admin cannot open.
import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { complaints, cropRequests, listings, orders, payments, payoutRequests, platformWithdrawals, refundRecords, reports, stores, users, vendorProfiles, vendorStats } from '@/server/db/schema';
import type { DashboardOverview } from '@/app/admin/_lib/dashboard';
import type { AdminUser } from '@/server/auth/types';
import { jobStatus } from './jobs';
import { stalePriceCount } from './prices';
import { addDays, now, startOfUtcDay, toDateString } from '@/server/lib/time';

const has = (a: AdminUser, p: string) => a.adminLevel === 'super_admin' || a.permissions.includes(p);
const count = async (q: Promise<Array<{ n: number }>>) => (await q)[0].n;
const n = sql<number>`count(*)::int`;

/** Read-only summaries for the admin workspace; permissions match the underlying pages. */
export async function dashboardOverview(admin: AdminUser): Promise<DashboardOverview> {
  const out: DashboardOverview = {};
  if (has(admin, 'orders.manage')) {
    const [summary] = await db.select({
      totalOrders: n,
      completedOrders: sql<number>`count(*) filter (where ${orders.status} = 'completed')::int`,
      activeOrders: sql<number>`count(*) filter (where ${orders.status} in ('paid', 'fulfilled'))::int`,
      paidVolumeMinor: sql`coalesce(sum(${orders.totalMinor}) filter (where ${orders.paidAt} is not null), 0)`.mapWith(Number),
    }).from(orders);
    Object.assign(out, summary);
    // Explicit UTC boundaries, including empty days. Never infer activity from sample data.
    const today = startOfUtcDay(now());
    const daily = await db.select({
      day: sql<string>`to_char(${orders.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`, count: n,
    }).from(orders).where(and(sql`${orders.createdAt} >= ${addDays(today, -6)}`, sql`${orders.createdAt} < ${addDays(today, 1)}`))
      .groupBy(sql`to_char(${orders.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`);
    out.dailyOrders = Array.from({ length: 7 }, (_, i) => {
      const day = toDateString(addDays(today, -6 + i));
      return { day, count: daily.find((row) => row.day === day)?.count ?? 0 };
    });
  }
  if (has(admin, 'listings.moderate')) out.activeListings = await count(db.select({ n }).from(listings).where(eq(listings.status, 'active')));
  if (has(admin, 'vendors.review')) out.approvedVendors = await count(db.select({ n }).from(vendorProfiles).where(eq(vendorProfiles.reviewStatus, 'approved')));
  if (has(admin, 'users.manage')) out.totalUsers = await count(db.select({ n }).from(users));
  return out;
}

export async function dashboardCounts(admin: AdminUser) {
  const out: Record<string, number | string[]> = {};
  if (has(admin, 'vendors.review')) {
    out.pendingVendors = await count(db.select({ n }).from(vendorProfiles).where(eq(vendorProfiles.reviewStatus, 'pending_review')));
  }
  if (has(admin, 'orders.manage')) {
    out.openDisputes = await count(db.select({ n }).from(orders).where(eq(orders.status, 'disputed')));
    out.paymentsNeedingReview = await count(db.select({ n }).from(payments).where(inArray(payments.status, ['needs_review', 'mismatch'])));
    out.refundsOwed = await count(db.select({ n }).from(refundRecords).where(eq(refundRecords.status, 'owed')));
    out.withdrawalsInProgress = (await count(db.select({ n }).from(payoutRequests).where(inArray(payoutRequests.status, ['requested', 'processing']))))
      + (await count(db.select({ n }).from(platformWithdrawals).where(inArray(platformWithdrawals.status, ['requested', 'processing']))));
    const [q] = await db.select({ n }).from(orders)
      .innerJoin(stores, eq(stores.id, orders.storeId))
      .where(and(inArray(orders.status, ['paid', 'fulfilled']), sql`exists (select 1 from profiles p join users u on u.id = p.user_id where p.id = ${stores.vendorProfileId} and u.status <> 'active')`));
    out.ordersOfInactiveVendors = q.n;
  }
  if (has(admin, 'catalog.manage')) {
    out.pendingCropRequests = await count(db.select({ n }).from(cropRequests).where(eq(cropRequests.status, 'pending')));
  }
  if (has(admin, 'ratings.moderate')) {
    out.openReports = await count(db.select({ n }).from(reports).where(eq(reports.status, 'open')));
    out.openComplaints = await count(db.select({ n }).from(complaints).where(eq(complaints.status, 'open')));
    out.flaggedStores = await count(db.select({ n }).from(vendorStats).where(eq(vendorStats.burstFlag, true)));
  }
  if (has(admin, 'prices.manage')) {
    out.stalePrices = await stalePriceCount();
  }
  if (has(admin, 'listings.moderate')) {
    out.priceFlaggedListings = await count(db.select({ n }).from(listings).where(and(eq(listings.priceFlag, true), inArray(listings.status, ['active', 'paused', 'sold_out']))));
  }
  if (has(admin, 'settings.manage')) {
    out.jobsNeedingAttention = (await jobStatus()).filter((j) => j.state === 'red').map((j) => j.name);
  }
  return out;
}
