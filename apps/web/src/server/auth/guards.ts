// server/auth/guards.ts
// Mobile: Bearer access token. Admin web: session cookie + CSRF + permission. Status is checked on every request.
import { and, eq } from 'drizzle-orm';
import { db } from '@/server/db';
import { adminProfiles, profiles, sessions, users } from '@/server/db/schema';
import { AppError, Forbidden, Unauthorized } from '@/server/lib/errors';
import { hmacHex, requireEnv, safeEqual, sha256Hex } from '@/server/lib/crypto';
import { getCookie } from '@/server/lib/http';
import { addHours, now } from '@/server/lib/time';
import { ADMIN_IDLE_HOURS, loadAuthUser } from '@/server/services/auth';
import { verifyAccessToken } from './tokens';
import type { AdminUser, AuthUser, Permission } from './types';

export const ADMIN_COOKIE = 'agri_admin_session';

const UNAVAILABLE = () => new AppError('ACCOUNT_UNAVAILABLE', 403, 'This account cannot be used right now. Please contact support.');

/** Signed-in mobile user from the Authorization header. Throws 401 / 403. */
export async function getAuthUser(req: Request): Promise<AuthUser> {
  const header = req.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) throw Unauthorized('Please sign in.');
  const claims = await verifyAccessToken(token);
  if (!claims) throw Unauthorized('Please sign in.');
  const [u] = await db.select({ status: users.status }).from(users).where(eq(users.id, claims.userId));
  if (!u) throw Unauthorized('Please sign in.');
  if (u.status !== 'active') throw UNAVAILABLE(); // suspended, blocked, deactivated: tokens stop working at once
  const user = await loadAuthUser(claims.userId, claims.role);
  if (!user || user.roles.every((r) => r === 'admin')) throw Unauthorized('Please sign in.');
  return user;
}

/**
 * For public browsing (feed, produce, stores, prices): no Authorization header means a guest (null). A header that is
 * present must be valid, exactly as for getAuthUser, so an expired token still answers 401 and the phone refreshes it
 * instead of silently turning into a guest.
 */
export async function getOptionalAuthUser(req: Request): Promise<AuthUser | null> {
  if (!(req.headers.get('authorization') ?? '').trim()) return null;
  return getAuthUser(req);
}

export function requireRole(user: AuthUser, ...roles: Array<'buyer' | 'vendor'>) {
  if (!roles.includes(user.activeRole as 'buyer' | 'vendor')) throw Forbidden('You cannot do this with your current role.');
}

/** CSRF token for an admin session: HMAC of the session id. Sent in the `x-csrf-token` header on changes. */
export const csrfTokenFor = (sessionId: string) => hmacHex(requireEnv('SESSION_SECRET'), `csrf:${sessionId}`);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

function checkCsrf(req: Request, sessionId: string) {
  if (SAFE_METHODS.has(req.method)) return;
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(requireEnv('APP_URL')).origin) throw Forbidden('Request origin is not allowed.');
  const sent = req.headers.get('x-csrf-token') ?? '';
  if (!sent || !safeEqual(sent, csrfTokenFor(sessionId))) throw Forbidden('Missing or wrong CSRF token.');
}

interface AdminGuardOptions {
  permission?: Permission;
  /** Only the password change, logout and "who am I" routes set this. */
  allowPasswordChangePending?: boolean;
}

/** One shared guard for /api/admin/*: session, admin active, permission, CSRF. */
export async function getAdminUser(req: Request, opts: AdminGuardOptions = {}): Promise<AdminUser> {
  const cookie = getCookie(req, ADMIN_COOKIE);
  if (!cookie) throw Unauthorized('Please sign in.');
  const [s] = await db.select().from(sessions).where(eq(sessions.tokenHash, sha256Hex(cookie)));
  if (!s || s.revokedAt || s.expiresAt <= now() || addHours(s.lastSeenAt, ADMIN_IDLE_HOURS) <= now()) throw Unauthorized('Please sign in.');

  const [row] = await db.select({ status: users.status, mustChange: users.mustChangePassword, level: adminProfiles.level, permissions: adminProfiles.permissions })
    .from(users)
    .innerJoin(profiles, and(eq(profiles.userId, users.id), eq(profiles.role, 'admin')))
    .innerJoin(adminProfiles, eq(adminProfiles.profileId, profiles.id))
    .where(eq(users.id, s.userId));
  if (!row) throw Forbidden('Admin access required.');
  if (row.status !== 'active') throw UNAVAILABLE();

  checkCsrf(req, s.id);
  if (row.mustChange && !opts.allowPasswordChangePending) {
    throw new AppError('PASSWORD_CHANGE_REQUIRED', 403, 'Please change your password first.');
  }
  if (opts.permission && row.level !== 'super_admin' && !row.permissions.includes(opts.permission)) {
    throw Forbidden('You do not have permission for this.');
  }
  if (now().getTime() - s.lastSeenAt.getTime() > 60_000) {
    await db.update(sessions).set({ lastSeenAt: now() }).where(eq(sessions.id, s.id));
  }
  const user = await loadAuthUser(s.userId, 'admin');
  if (!user) throw Unauthorized('Please sign in.');
  return { ...user, adminLevel: row.level, permissions: row.permissions, sessionId: s.id };
}

/** Cookie header for a new admin session. */
export function sessionCookie(token: string, expires: Date): string {
  const secure = process.env.NODE_ENV === 'production' || requireEnv('APP_URL').startsWith('https');
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Expires=${expires.toUTCString()}${secure ? '; Secure' : ''}`;
}

export function clearSessionCookie(): string {
  return `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}
