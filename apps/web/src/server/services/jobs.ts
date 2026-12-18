// server/services/jobs.ts
// Background jobs are plain functions. They run through `npm run jobs`, `npm run jobs:tick` or
// POST /api/internal/jobs/:name. Rules (content/platform/jobs-and-scheduler.md):
// - idempotent, batch-limited, one run at a time per job (advisory lock), every run recorded in job_runs (RF-40, RF-43)
// - the app stays correct if a job is late (the feed filters expired items itself, holds are released lazily)
import { and, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db, pool } from '@/server/db';
import { jobRuns, listings } from '@/server/db/schema';
import { addDays, addMinutes, now } from '@/server/lib/time';
import { refreshAffinity, cleanupEvents } from './events';
import { recomputeBaseScores } from './feedScore';
import { vendorUserIdOfStore } from './listings';
import { autoCompleteOrders, expireUnpaidOrders } from './orders';
import { promoLifecycle } from './promotions';
import { reconcilePayments } from './payments';
import { reactivateEndedSuspensions } from './users';
import { reconcileWithdrawals } from './withdrawals';
import { syncWallets } from './wallets';
import { reconcilePlatformWithdrawals } from './platformMoney';
import { runLedgerCheck } from './ledgerAdmin';
import { recomputeAllStats } from './vendorStats';
import { notify } from './notifications';
import { sendPendingPushes } from './push';
import { purgeExpiredRecords } from './retention';
import { purgeOldUsage } from './usage';
import { JOB_BATCH, releaseExpiredHolds, writeOffListing } from './stock';

export interface JobResult { status: 'ok' | 'skipped' | 'error'; rows: number; message?: string }

/* ---------- the jobs ---------- */
async function expireHolds(): Promise<number> {
  const orders = await expireUnpaidOrders(JOB_BATCH); // closes unpaid orders and frees their stock
  return orders + (await releaseExpiredHolds(JOB_BATCH)); // anything left over
}

/** Expire listings past their shelf life (writing the stock off) and send one "Sell soon" notice per listing. */
async function freshnessSweep(): Promise<number> {
  let rows = 0;
  const t = now();
  const due = await db.select({ id: listings.id, storeId: listings.storeId }).from(listings)
    .where(and(inArray(listings.status, ['active', 'sold_out', 'paused', 'hidden_by_admin']), lte(listings.expiresAt, t)))
    .limit(JOB_BATCH);
  for (const l of due) {
    await db.transaction(async (tx) => {
      await writeOffListing(tx, l.id);
      const done = await tx.update(listings).set({ status: 'expired', updatedAt: now() })
        .where(and(eq(listings.id, l.id), inArray(listings.status, ['active', 'sold_out', 'paused', 'hidden_by_admin']))).returning({ id: listings.id });
      if (!done.length) return;
      const uid = await vendorUserIdOfStore(tx, l.storeId);
      if (uid) await notify(tx, uid, 'listing_expired', { listingId: l.id });
      rows++;
    });
  }
  // "Sell soon" = 33% or less of the shelf life left (content/feed-workflow/03-freshness.md)
  const soon = await db.select({ id: listings.id, storeId: listings.storeId }).from(listings)
    .where(and(
      eq(listings.status, 'active'), isNull(listings.sellSoonNoticeAt),
      sql`${listings.expiresAt} - (${listings.shelfLifeDays} * 0.33 * interval '1 day') <= ${t}`, sql`${listings.expiresAt} > ${t}`,
    )).limit(JOB_BATCH);
  for (const l of soon) {
    await db.transaction(async (tx) => {
      const marked = await tx.update(listings).set({ sellSoonNoticeAt: now() })
        .where(and(eq(listings.id, l.id), isNull(listings.sellSoonNoticeAt))).returning({ id: listings.id });
      if (!marked.length) return;
      const uid = await vendorUserIdOfStore(tx, l.storeId);
      if (uid) await notify(tx, uid, 'listing_sell_soon', { listingId: l.id });
      rows++;
    });
  }
  rows += await recomputeBaseScores(JOB_BATCH); // feed score for active listings (B6)
  return rows;
}

/**
 * "Still available?" (RF-01). 3 days after the last confirmation the vendor gets a prompt. If it is still not
 * answered 6 days after the last confirmation (two missed prompts), the listing is paused. One tap resumes it.
 */
async function stockConfirmPrompts(): Promise<number> {
  let rows = 0;
  const t = now();
  const stale = await db.select({ id: listings.id, storeId: listings.storeId, last: listings.lastConfirmedAt, count: listings.promptCount })
    .from(listings)
    .where(and(inArray(listings.status, ['active', 'sold_out']), lte(listings.lastConfirmedAt, addDays(t, -3))))
    .limit(JOB_BATCH);
  for (const l of stale) {
    if (!l.last) continue;
    const sixDaysPassed = l.last <= addDays(t, -6);
    await db.transaction(async (tx) => {
      const uid = await vendorUserIdOfStore(tx, l.storeId);
      if (sixDaysPassed && l.count >= 1) {
        const paused = await tx.update(listings).set({ status: 'paused', promptCount: 2, lastPromptAt: now(), updatedAt: now() })
          .where(and(eq(listings.id, l.id), inArray(listings.status, ['active', 'sold_out']), eq(listings.promptCount, l.count))).returning({ id: listings.id });
        if (paused.length && uid) await notify(tx, uid, 'listing_auto_paused', { listingId: l.id });
        if (paused.length) rows++;
      } else if (l.count === 0) {
        const prompted = await tx.update(listings).set({ promptCount: 1, lastPromptAt: now() })
          .where(and(eq(listings.id, l.id), eq(listings.promptCount, 0))).returning({ id: listings.id });
        if (prompted.length && uid) await notify(tx, uid, 'stock_confirm_prompt', { listingId: l.id });
        if (prompted.length) rows++;
      }
    });
  }
  return rows;
}

export const JOBS: Record<string, { intervalMinutes: number; run: () => Promise<number> }> = {
  'expire-holds': { intervalMinutes: 5, run: expireHolds },
  'freshness-sweep': { intervalMinutes: 60, run: freshnessSweep },
  'stock-confirm-prompts': { intervalMinutes: 24 * 60, run: stockConfirmPrompts },
  'vendor-stats': { intervalMinutes: 60, run: () => recomputeAllStats(JOB_BATCH) },
  'auto-complete-orders': { intervalMinutes: 24 * 60, run: () => autoCompleteOrders(JOB_BATCH) },
  'affinity-refresh': { intervalMinutes: 60, run: refreshAffinity },
  'promo-lifecycle': { intervalMinutes: 60, run: promoLifecycle },
  'cleanup': { intervalMinutes: 24 * 60, run: async () => (await cleanupEvents()) + (await purgeOldUsage()) + (await purgeExpiredRecords()) },
  'push-send': { intervalMinutes: 1, run: () => sendPendingPushes() },                    // phone push notices (needs a registered token)
  'reactivate-suspended': { intervalMinutes: 15, run: () => reactivateEndedSuspensions(JOB_BATCH) }, // a suspension that has ended returns the account and the store
  'wallet-sync': { intervalMinutes: 5, run: () => syncWallets(JOB_BATCH) },                // makes vendor wallets and settles the platform share
  'payment-reconcile': { intervalMinutes: 5, run: () => reconcilePayments(JOB_BATCH) },    // asks Monime about open payments (no webhook)
  'payout-reconcile': { intervalMinutes: 5, run: async () => (await reconcileWithdrawals(JOB_BATCH)) + (await reconcilePlatformWithdrawals(JOB_BATCH)) }, // vendor and platform withdrawals
  'ledger-check': { intervalMinutes: 24 * 60, run: runLedgerCheck },                       // books balance; cash matches Monime
};

export const jobNames = () => Object.keys(JOBS);

/* ---------- running ---------- */
/** Run `fn` under a per-name advisory lock. A second run at the same time is skipped, never doubled (RF-40). */
export async function runLocked(name: string, fn: () => Promise<number>): Promise<JobResult> {
  const client = await pool.connect();
  let locked = false;
  try {
    const r = await client.query<{ ok: boolean }>('select pg_try_advisory_lock(hashtext($1)) as ok', [`job:${name}`]);
    locked = r.rows[0].ok;
    if (!locked) {
      await db.insert(jobRuns).values({ name, status: 'skipped', finishedAt: now(), error: 'already running' });
      return { status: 'skipped', rows: 0, message: 'already running' };
    }
    const [run] = await db.insert(jobRuns).values({ name, startedAt: now(), status: 'running' }).returning({ id: jobRuns.id });
    try {
      const rows = await fn();
      await db.update(jobRuns).set({ status: 'ok', finishedAt: now(), rowsAffected: rows }).where(eq(jobRuns.id, run.id));
      return { status: 'ok', rows };
    } catch (err) {
      const message = err instanceof Error ? err.message.slice(0, 500) : 'unknown error'; // never log secrets
      await db.update(jobRuns).set({ status: 'error', finishedAt: now(), error: message }).where(eq(jobRuns.id, run.id));
      return { status: 'error', rows: 0, message };
    }
  } finally {
    if (locked) await client.query('select pg_advisory_unlock(hashtext($1))', [`job:${name}`]);
    client.release();
  }
}

/** Run a named job. With ifDue, skip when it finished OK within its interval (used by the tick scripts). */
export async function runJob(name: string, opts: { ifDue?: boolean } = {}): Promise<JobResult> {
  const job = JOBS[name];
  if (!job) throw new Error(`Unknown job ${name}`);
  if (opts.ifDue) {
    const [last] = await db.select({ at: jobRuns.finishedAt }).from(jobRuns)
      .where(and(eq(jobRuns.name, name), eq(jobRuns.status, 'ok'))).orderBy(desc(jobRuns.finishedAt)).limit(1);
    if (last?.at && last.at > addMinutes(now(), -job.intervalMinutes)) return { status: 'skipped', rows: 0, message: 'not due' };
  }
  return runLocked(name, job.run);
}

/** For the admin dashboard: red when a job has not finished OK for 3 times its interval (RF-43). */
export async function jobStatus() {
  const out = [];
  for (const [name, job] of Object.entries(JOBS)) {
    const [lastOk] = await db.select({ at: jobRuns.finishedAt, rows: jobRuns.rowsAffected }).from(jobRuns)
      .where(and(eq(jobRuns.name, name), eq(jobRuns.status, 'ok'))).orderBy(desc(jobRuns.finishedAt)).limit(1);
    const [last] = await db.select({ status: jobRuns.status, at: jobRuns.startedAt, error: jobRuns.error }).from(jobRuns)
      .where(eq(jobRuns.name, name)).orderBy(desc(jobRuns.startedAt)).limit(1);
    const stale = !!lastOk?.at && lastOk.at < addMinutes(now(), -3 * job.intervalMinutes);
    out.push({
      name, intervalMinutes: job.intervalMinutes, lastOkAt: lastOk?.at ?? null, lastRows: lastOk?.rows ?? null,
      lastStatus: last?.status ?? null, lastError: last?.status === 'error' ? last.error : null,
      state: !lastOk ? 'never_run' : stale || last?.status === 'error' ? 'red' : 'ok',
    });
  }
  return out;
}
