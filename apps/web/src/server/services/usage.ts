// server/services/usage.ts
// Study usage events (E3, ptd.md section 11). A pseudonym (sha256 of the user id and STUDY_SALT), the role, the client, the event name and
// a small payload. Never a name, phone number, email or user id. This is NOT the feed table user_events (D33), and the export never joins
// back to identity. Tracking must never break the action it sits next to: every failure is swallowed.
import { and, gte, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { usageEvents } from '@/server/db/schema';
import { sha256Hex } from '@/server/lib/crypto';
import type { ReqMeta } from '@/server/lib/http';
import { addDays, now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { getSettingValues } from './settings';

export const USAGE_EVENTS = [
  'registered', 'login', 'price_viewed', 'price_history_viewed', 'price_alert_created', 'listing_created', 'feed_viewed',
  'order_created', 'order_paid', 'order_completed', 'store_rated', 'report_sent', 'role_added',
] as const;
export type UsageEvent = typeof USAGE_EVENTS[number];

/** Keep the payload small and free of identity: only numbers, booleans and short strings. */
function cleanPayload(p: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(p).slice(0, 10)) {
    if (/name|phone|email|nin|token|password/i.test(k)) continue;
    if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'string') out[k] = v.slice(0, 60);
  }
  return out;
}

export const pseudonymOf = (userId: string) => sha256Hex(`${userId}${process.env.STUDY_SALT ?? ''}`);

/** Record one event. Returns a promise that never rejects; callers do not need to wait for it. */
export function track(who: { id: string; role: string }, event: UsageEvent, payload: Record<string, unknown> = {}, client: 'mobile' | 'web' = 'mobile'): Promise<void> {
  if (!process.env.STUDY_SALT) return Promise.resolve(); // no salt, no study data (never store a weakly hashed id)
  return db.insert(usageEvents).values({ pseudonym: pseudonymOf(who.id), role: who.role, client, event, payload: cleanPayload(payload) })
    .then(() => undefined, () => undefined);
}

/* ---------- the anonymised export (permission data.export) ---------- */
const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? '' : String(v);
  // a cell starting with = + - @ would run as a formula in a spreadsheet
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

const exportQuery = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() });

export async function exportUsageCsv(admin: AdminUser, q: unknown, meta: ReqMeta): Promise<string> {
  const { from, to } = exportQuery.parse(q);
  const start = from ? new Date(`${from}T00:00:00Z`) : addDays(now(), -3650);
  const end = to ? new Date(`${to}T23:59:59.999Z`) : null;
  const rows = await db.select().from(usageEvents).where(and(gte(usageEvents.createdAt, start), end ? lte(usageEvents.createdAt, end) : undefined)).orderBy(usageEvents.createdAt).limit(100_000);
  await db.transaction((tx) => recordAudit(tx, { adminUserId: admin.id, action: 'usage.export', targetType: 'usage_events', after: { rows: rows.length, from: from ?? null, to: to ?? null }, ip: meta.ip, userAgent: meta.userAgent }));
  const lines = ['pseudonym,role,client,event,created_at,payload'];
  for (const r of rows) lines.push([r.pseudonym, r.role, r.client, r.event, r.createdAt.toISOString(), JSON.stringify(r.payload)].map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

/** How many events of each kind (for the admin export page). */
export async function usageSummary() {
  const r = await db.execute<{ event: string; n: number }>(sql`select event, count(*)::int as n from usage_events group by event order by n desc`);
  return r.rows;
}

/** Delete events older than the retention setting (cleanup job). */
export async function purgeOldUsage(batch = 5000): Promise<number> {
  const { usage_retention_days } = await getSettingValues();
  const r = await db.execute(sql`DELETE FROM usage_events WHERE id IN (SELECT id FROM usage_events WHERE created_at < ${addDays(now(), -usage_retention_days)} LIMIT ${batch})`);
  return r.rowCount ?? 0;
}
