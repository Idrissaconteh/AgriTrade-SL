// server/services/retention.ts
// Data retention (B11, Q25). Short-lived technical records are deleted on a fixed schedule so the database does not grow
// without limit and old secrets do not linger. Nothing here touches money, orders, ratings, audit logs or the ledger:
// those are kept (the ledger and the audit log are append-only by design).
//   login_attempts            14 days     (rate limit windows are at most 24 hours)
//   refresh_tokens            30 days after they expired or were revoked
//   sessions (web admin)      30 days after they expired or were revoked
//   password reset / verify   7 days after they expired or were used
//   notifications (read)      180 days
//   job_runs                  90 days
// Feed events (90 days) and study usage events (a setting) are removed by their own functions.
import { sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { addDays, now } from '@/server/lib/time';

export const RETENTION = { loginAttemptDays: 14, tokenGraceDays: 30, resetTokenDays: 7, readNoticeDays: 180, jobRunDays: 90 } as const;

export async function purgeExpiredRecords(batch = 5000): Promise<number> {
  const t = now();
  const cut = (days: number) => addDays(t, -days);
  const run = async (q: ReturnType<typeof sql>) => (await db.execute(q)).rowCount ?? 0;
  let n = 0;
  n += await run(sql`DELETE FROM login_attempts WHERE id IN (SELECT id FROM login_attempts WHERE created_at < ${cut(RETENTION.loginAttemptDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM refresh_tokens WHERE id IN (SELECT id FROM refresh_tokens WHERE least(expires_at, coalesce(revoked_at, expires_at)) < ${cut(RETENTION.tokenGraceDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM sessions WHERE id IN (SELECT id FROM sessions WHERE least(expires_at, coalesce(revoked_at, expires_at)) < ${cut(RETENTION.tokenGraceDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM password_reset_tokens WHERE id IN (SELECT id FROM password_reset_tokens WHERE least(expires_at, coalesce(used_at, expires_at)) < ${cut(RETENTION.resetTokenDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM email_verification_tokens WHERE id IN (SELECT id FROM email_verification_tokens WHERE least(expires_at, coalesce(used_at, expires_at)) < ${cut(RETENTION.resetTokenDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM notifications WHERE id IN (SELECT id FROM notifications WHERE read_at IS NOT NULL AND read_at < ${cut(RETENTION.readNoticeDays)} LIMIT ${batch})`);
  n += await run(sql`DELETE FROM job_runs WHERE id IN (SELECT id FROM job_runs WHERE started_at < ${cut(RETENTION.jobRunDays)} AND name <> 'cleanup' LIMIT ${batch})`);
  return n;
}
