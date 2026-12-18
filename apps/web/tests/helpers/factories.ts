import { db } from '@/server/db';
import { adminProfiles, profiles, users } from '@/server/db/schema';
import { hashPassword } from '@/server/auth/password';
import { csrfTokenFor, ADMIN_COOKIE } from '@/server/auth/guards';
import { outbox } from '@/server/lib/mailer';
import { adminLogin } from '@/server/services/auth';
import { PERMISSIONS } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';

export const PASSWORD = 'correct-horse-battery';
export const ADMIN_PASSWORD = 'admin-password-123';

export const meta = (ip = '10.0.0.1'): ReqMeta => ({ ip, userAgent: 'vitest' });

let counter = 0;
const uniq = () => `${Date.now()}${++counter}`;

export async function createUser(opts: {
  email?: string | null; phone?: string | null; role?: 'buyer' | 'vendor'; status?: 'active' | 'suspended' | 'blocked' | 'deactivated';
  displayName?: string; password?: string; emailVerified?: boolean;
} = {}) {
  const email = opts.email === undefined ? `user${uniq()}@example.com` : opts.email;
  const [u] = await db.insert(users).values({
    email, phone: opts.phone ?? null, passwordHash: await hashPassword(opts.password ?? PASSWORD),
    status: opts.status ?? 'active', emailVerifiedAt: opts.emailVerified ? new Date() : null,
  }).returning();
  const [p] = await db.insert(profiles).values({ userId: u.id, role: opts.role ?? 'buyer', displayName: opts.displayName ?? 'Test User' }).returning();
  return { userId: u.id, profileId: p.id, email, password: opts.password ?? PASSWORD };
}

export async function createAdminUser(opts: {
  email?: string; level?: 'super_admin' | 'admin'; permissions?: string[]; mustChange?: boolean; status?: 'active' | 'suspended' | 'deactivated';
} = {}) {
  const email = opts.email ?? `admin${uniq()}@example.com`;
  const [u] = await db.insert(users).values({
    email, passwordHash: await hashPassword(ADMIN_PASSWORD), mustChangePassword: opts.mustChange ?? false, status: opts.status ?? 'active',
  }).returning();
  const [p] = await db.insert(profiles).values({ userId: u.id, role: 'admin', displayName: 'Test Admin', onboardingStatus: 'complete' }).returning();
  const level = opts.level ?? 'admin';
  await db.insert(adminProfiles).values({
    profileId: p.id, level, permissions: level === 'super_admin' ? [...PERMISSIONS] : (opts.permissions ?? []),
  });
  return { userId: u.id, profileId: p.id, email, password: ADMIN_PASSWORD };
}

/** Sign an admin in and return a function that builds authenticated requests. */
export async function adminSession(admin: { email: string; password: string }, ip = '10.9.9.9') {
  const s = await adminLogin({ identifier: admin.email, password: admin.password }, meta(ip));
  const csrf = csrfTokenFor(s.sessionId);
  const request = (method: string, body?: unknown, extra: Record<string, string> = {}) =>
    new Request('http://localhost:3000/api/admin/test', {
      method,
      headers: { cookie: `${ADMIN_COOKIE}=${encodeURIComponent(s.sessionToken)}`, 'x-csrf-token': csrf, 'content-type': 'application/json', ...extra },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  return { ...s, csrf, request };
}

export const bearer = (accessToken: string, method = 'GET', body?: unknown) =>
  new Request('http://localhost:3000/api/v1/test', {
    method, headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

/** The last token (code) found in the most recent email to an address. */
export function lastToken(to: string): string {
  const mails = outbox.filter((m) => m.to === to);
  const m = mails[mails.length - 1];
  if (!m) throw new Error(`No email sent to ${to}`);
  const match = m.text.match(/: ([A-Za-z0-9_-]{30,})/);
  if (!match) throw new Error('No code in email');
  return match[1];
}
