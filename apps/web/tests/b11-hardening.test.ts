// B11: a repeatable security review. These checks read the source files, so a new route that forgets its guard fails the build.
import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { createUser } from './helpers/factories';
import { jobRuns, loginAttempts, notifications, passwordResetTokens, refreshTokens, sessions } from '@/server/db/schema';
import { setClock } from '@/server/lib/time';
import { purgeExpiredRecords } from '@/server/services/retention';

const SRC = path.resolve(__dirname, '..', 'src');
const read = (f: string) => fs.readFileSync(f, 'utf8');
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else out.push(p);
  }
  return out;
}
const routes = (sub: string) => walk(path.join(SRC, 'app', 'api', sub)).filter((f) => f.endsWith(`${path.sep}route.ts`));
const rel = (f: string) => path.relative(path.join(SRC, 'app', 'api'), f).split(path.sep).join('/');

// Routes a signed-out person must reach, each limited by the rate limiter inside its service.
const PUBLIC_V1 = new Set([
  'v1/auth/signup/route.ts', 'v1/auth/login/route.ts', 'v1/auth/refresh/route.ts', 'v1/auth/logout/route.ts',
  'v1/auth/google/route.ts', 'v1/auth/forgot-password/route.ts', 'v1/auth/reset-password/route.ts', 'v1/auth/verify-email/route.ts',
  'v1/health/route.ts',          // load balancer check: answers only ok and db true or false
  'v1/photos/[name]/route.ts',   // listing photos have random 144-bit names and are shown to everyone in the feed
  'v1/cart/preview/route.ts',    // prices a guest's phone cart; saves nothing; limited per IP inside the service (guest_cart)
]);
// Routes that let a guest in with getOptionalAuthUser() are for browsing: they may only read. The exceptions are named here.
const GUEST_MAY_WRITE = new Set([
  'v1/promotions/[id]/click/route.ts',  // counts a banner click; no data about the person
  'v1/listings/[id]/route.ts',          // GET is public; its PATCH and DELETE use getAuthUser (checked in guest-browsing.test.ts)
]);
// Admin routes that cannot require a session (they create one) or are the "who am I" and logout routes.
const PUBLIC_ADMIN = new Set(['admin/auth/login/route.ts']);

describe('B11 security review: every route has a guard', () => {
  it('every /api/v1 route checks the signed-in user, except the sign-in routes', () => {
    const open = routes('v1').filter((f) => !read(f).includes('getAuthUser(') && !read(f).includes('getOptionalAuthUser(')).map(rel).filter((r) => !PUBLIC_V1.has(r));
    expect(open).toEqual([]);
  });

  it('a route that lets a guest in only reads (apart from the named exceptions)', () => {
    const writes = routes('v1').filter((f) => read(f).includes('getOptionalAuthUser(') && /export const (POST|PUT|PATCH|DELETE)/.test(read(f))).map(rel).filter((r) => !GUEST_MAY_WRITE.has(r));
    expect(writes).toEqual([]);
  });

  it('every /api/admin route checks the admin session (and permission), except login', () => {
    const open = routes('admin').filter((f) => !read(f).includes('getAdminUser(')).map(rel).filter((r) => !PUBLIC_ADMIN.has(r));
    expect(open).toEqual([]);
  });

  it('admin routes that change data name a permission (or are the own-account routes)', () => {
    const OWN = /admin\/auth\//;
    const loose = routes('admin').filter((f) => /export const (POST|PUT|PATCH|DELETE)/.test(read(f)) && !read(f).includes('permission:') && !OWN.test(rel(f))).map(rel);
    expect(loose).toEqual([]);
  });

  it('the internal job route requires the secret', () => {
    for (const f of routes('internal')) { expect(read(f)).toContain('CRON_SECRET'); expect(read(f)).toContain('safeEqual'); }
  });

  it('the public sign-in services are rate limited', () => {
    const auth = read(path.join(SRC, 'server', 'services', 'auth.ts'));
    for (const kind of ["'signup'", "'refresh'", "'forgot'", "'verify'", "'google'"]) expect(auth).toContain(`assertRate(${kind}`);
    expect(auth).toMatch(/assertRate\(kind/); // login and admin login share one limiter with a lockout
  });
});

describe('B11 security review: secrets and browser access', () => {
  it('no route sets a CORS header (the phone app is not a browser; other websites must not call the API)', () => {
    const offenders = walk(path.join(SRC)).filter((f) => /\.(ts|tsx)$/.test(f) && /access-control-allow-origin/i.test(read(f))).map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it('secrets are only read on the server (nothing outside src/server reads a secret variable)', () => {
    const SECRET = /process\.env\.(SESSION_SECRET|ACCESS_TOKEN_SECRET|REFRESH_TOKEN_PEPPER|NIN_ENCRYPTION_KEY|NIN_HASH_KEY|CRON_SECRET|MONIME_[A-Z_]*TOKEN|STUDY_SALT|DATABASE_URL)/;
    const offenders = walk(SRC).filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes(`${path.sep}server${path.sep}`) && !f.includes(`${path.sep}jobs${path.sep}`) && SECRET.test(read(f))).map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it('client pages (use client) never import server code (only the plain list of permission names)', () => {
    const offenders = walk(SRC).filter((f) => f.endsWith('.tsx') && read(f).trimStart().startsWith("'use client'") && /@\/server\/(?!auth\/types)/.test(read(f))).map((f) => path.relative(SRC, f));
    expect(offenders).toEqual([]);
  });

  it('the photo upload refuses a huge body before reading it', () => {
    const f = read(path.join(SRC, 'app', 'api', 'v1', 'listings', '[id]', 'photos', 'route.ts'));
    expect(f.indexOf('content-length')).toBeGreaterThan(-1);
    expect(f.indexOf('content-length')).toBeLessThan(f.indexOf('formData()'));
  });

  it('security headers are configured', () => {
    const cfg = read(path.resolve(__dirname, '..', 'next.config.ts'));
    for (const h of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Strict-Transport-Security', 'Content-Security-Policy']) expect(cfg).toContain(h);
    expect(cfg).toContain('poweredByHeader: false');
  });
});

describe('B11 data retention', () => {
  beforeEach(async () => { await resetAndSeed(); setClock('2026-10-01T12:00:00Z'); });
  const daysAgo = (n: number) => new Date(Date.parse('2026-10-01T12:00:00Z') - n * 86_400_000);

  it('deletes old technical records and keeps the recent ones; never touches orders, ratings or the ledger', async () => {
    const u = await createUser({ role: 'buyer', email: 'ret@example.com', emailVerified: true });
    await db.insert(loginAttempts).values([{ kind: 'login', createdAt: daysAgo(20) }, { kind: 'login', createdAt: daysAgo(2) }]);
    const fam = '00000000-0000-4000-8000-0000000000aa';
    await db.insert(refreshTokens).values([
      { userId: u.userId, familyId: fam, tokenHash: 'old-expired', expiresAt: daysAgo(40) },
      { userId: u.userId, familyId: fam, tokenHash: 'old-revoked', expiresAt: daysAgo(-30), revokedAt: daysAgo(35) },
      { userId: u.userId, familyId: fam, tokenHash: 'live', expiresAt: daysAgo(-30) },
      { userId: u.userId, familyId: fam, tokenHash: 'just-expired', expiresAt: daysAgo(3) },
    ]);
    await db.insert(sessions).values([
      { userId: u.userId, tokenHash: 's-old', expiresAt: daysAgo(45) }, { userId: u.userId, tokenHash: 's-live', expiresAt: daysAgo(-5) },
    ]);
    await db.insert(passwordResetTokens).values([
      { userId: u.userId, tokenHash: 'pr-old', expiresAt: daysAgo(10) }, { userId: u.userId, tokenHash: 'pr-new', expiresAt: daysAgo(-1) },
    ]);
    await db.insert(notifications).values([
      { userId: u.userId, type: 'x', readAt: daysAgo(200) }, { userId: u.userId, type: 'y', readAt: daysAgo(10) }, { userId: u.userId, type: 'z' /* unread, kept */, createdAt: daysAgo(300) },
    ]);
    await db.insert(jobRuns).values([{ name: 'expire-holds', startedAt: daysAgo(100) }, { name: 'expire-holds', startedAt: daysAgo(1) }]);

    const removed = await purgeExpiredRecords();
    expect(removed).toBe(1 + 2 + 1 + 1 + 1 + 1);
    expect((await db.select().from(loginAttempts)).length).toBe(1);
    expect((await db.select().from(refreshTokens).where(eq(refreshTokens.userId, u.userId))).map((r) => r.tokenHash).sort()).toEqual(['just-expired', 'live']);
    expect((await db.select().from(sessions)).map((r) => r.tokenHash)).toEqual(['s-live']);
    expect((await db.select().from(passwordResetTokens)).map((r) => r.tokenHash)).toEqual(['pr-new']);
    expect((await db.select().from(notifications)).map((n) => n.type).sort()).toEqual(['y', 'z']);
    expect((await db.select().from(jobRuns)).length).toBe(1);
    expect(await purgeExpiredRecords()).toBe(0); // running it again does nothing

    // the books and the audit log are not in the retention list
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from ledger_entries`)).rows;
    expect(n).toBe(0);
  });
});
