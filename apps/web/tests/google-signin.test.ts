// Sign in with Google (phone app). The Google token check is replaced by a stub: the real one needs Google's keys and our client IDs.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { createUser, meta } from './helpers/factories';
import { profiles, users } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { googleLogin, login } from '@/server/services/auth';
import * as googleRoute from '@/app/api/v1/auth/google/route';

const identities: Record<string, { sub: string; email: string; name: string | null }> = {
  ama: { sub: 'g-ama', email: 'ama@example.com', name: 'Ama Kamara' },
  other: { sub: 'g-other', email: 'other@example.com', name: null },
};
vi.mock('@/server/auth/google', () => ({
  verifyGoogleIdToken: async (t: string) => {
    const id = identities[t.replace(/^tok-/, '').replace(/-+x+$/, '')];
    if (!id) throw new AppError('GOOGLE_TOKEN_INVALID', 401, 'bad');
    return id;
  },
}));
const tok = (k: string) => `tok-${k}-xxxxxxxxxxxxxxxxxxxxxxxx`;
const code = async (p: Promise<unknown>) => { try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 80)}`; } };

beforeEach(resetAndSeed);

describe('Google sign in', () => {
  it('asks for a role the first time, then makes the account and signs in', async () => {
    expect(await code(googleLogin({ idToken: tok('ama') }, meta()))).toBe('ROLE_REQUIRED');
    const s = await googleLogin({ idToken: tok('ama'), role: 'buyer' }, meta());
    expect(s.user.email).toBe('ama@example.com');
    expect(s.user.activeRole).toBe('buyer');
    expect(s.accessToken).toBeTruthy();
    const [u] = await db.select().from(users).where(eq(users.email, 'ama@example.com'));
    expect(u.googleSub).toBe('g-ama');
    expect(u.emailVerifiedAt).not.toBeNull();
    const [p] = await db.select().from(profiles).where(eq(profiles.userId, u.id));
    expect(p.displayName).toBe('Ama Kamara');
  });

  it('signs the same person in again without making a second account', async () => {
    const a = await googleLogin({ idToken: tok('ama'), role: 'vendor' }, meta());
    const b = await googleLogin({ idToken: tok('ama') }, meta()); // no role needed now
    expect(b.user.id).toBe(a.user.id);
    expect(await db.select().from(users).where(eq(users.email, 'ama@example.com'))).toHaveLength(1);
  });

  it('falls back to the email name when Google gives no name', async () => {
    const s = await googleLogin({ idToken: tok('other'), role: 'buyer' }, meta());
    const [p] = await db.select().from(profiles).where(eq(profiles.userId, s.user.id));
    expect(p.displayName.length).toBeGreaterThan(1);
  });

  it('does not link an email that already has a password account', async () => {
    await createUser({ email: 'ama@example.com' });
    expect(await code(googleLogin({ idToken: tok('ama'), role: 'buyer' }, meta()))).toBe('ACCOUNT_EXISTS_USE_PASSWORD');
    const [u] = await db.select().from(users).where(eq(users.email, 'ama@example.com'));
    expect(u.googleSub).toBeNull();
  });

  it('refuses a suspended account and a bad token', async () => {
    const s = await googleLogin({ idToken: tok('ama'), role: 'buyer' }, meta());
    await db.update(users).set({ status: 'suspended', suspendedUntil: null }).where(eq(users.id, s.user.id));
    expect(await code(googleLogin({ idToken: tok('ama') }, meta()))).toBe('ACCOUNT_UNAVAILABLE');
    expect(await code(googleLogin({ idToken: tok('nobody') }, meta()))).toBe('GOOGLE_TOKEN_INVALID');
    expect(await code(googleLogin({ idToken: 'short' }, meta()))).not.toBe('ok');
  });

  it('a Google-only account cannot be entered with a guessed password', async () => {
    await googleLogin({ idToken: tok('ama'), role: 'buyer' }, meta());
    expect(await code(login({ identifier: 'ama@example.com', password: 'Password123!' }, meta()))).toBe('INVALID_CREDENTIALS');
  });

  it('is limited per IP address and works through the route', async () => {
    const call = (ip: string) => googleRoute.POST(new Request('http://localhost:3000/api/v1/auth/google', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': ip }, body: JSON.stringify({ idToken: tok('ama'), role: 'buyer' }),
    }));
    expect((await call('203.0.113.50')).status).toBe(200);
    for (let i = 0; i < 29; i++) await call('203.0.113.50');
    expect((await call('203.0.113.50')).status).toBe(429);
  }, 60_000);
});
