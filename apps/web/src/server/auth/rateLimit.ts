// server/auth/rateLimit.ts
// Rate limits stored in the database (login_attempts). No Redis needed.
import { and, eq, gt, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { loginAttempts } from '@/server/db/schema';
import { TooMany } from '@/server/lib/errors';
import { addMinutes, now } from '@/server/lib/time';

export type AttemptKind = 'login' | 'admin_login' | 'signup' | 'forgot' | 'verify' | 'refresh' | 'discount' | 'rating' | 'report' | 'guest_cart' | 'google' | 'communication_write' | 'communication_assist';

export async function recordAttempt(
  kind: AttemptKind, opts: { ip?: string; identifier?: string; success?: boolean }, conn: DbOrTx = db,
) {
  await conn.insert(loginAttempts).values({
    kind, ip: opts.ip ?? null, identifier: opts.identifier?.toLowerCase() ?? null, success: opts.success ?? false,
  });
}

async function count(kind: AttemptKind, col: 'ip' | 'identifier', value: string, windowMinutes: number, failuresOnly: boolean) {
  const since = addMinutes(now(), -windowMinutes);
  const c = col === 'ip' ? loginAttempts.ip : loginAttempts.identifier;
  const conds = [eq(loginAttempts.kind, kind), eq(c, value), gt(loginAttempts.createdAt, since)];
  if (failuresOnly) conds.push(eq(loginAttempts.success, false));
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(loginAttempts).where(and(...conds));
  return row.n;
}

/** Throw 429 when too many attempts came from this IP or for this identifier in the window. */
export async function assertRate(
  kind: AttemptKind,
  opts: { ip?: string; identifier?: string; maxPerIp?: number; maxPerIdentifier?: number; windowMinutes: number; failuresOnly?: boolean },
) {
  const fo = opts.failuresOnly ?? false;
  if (opts.ip && opts.maxPerIp !== undefined && (await count(kind, 'ip', opts.ip, opts.windowMinutes, fo)) >= opts.maxPerIp) throw TooMany();
  if (opts.identifier && opts.maxPerIdentifier !== undefined &&
      (await count(kind, 'identifier', opts.identifier.toLowerCase(), opts.windowMinutes, fo)) >= opts.maxPerIdentifier) throw TooMany();
}
