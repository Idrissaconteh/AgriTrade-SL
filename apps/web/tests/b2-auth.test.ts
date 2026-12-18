import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { ADMIN_PASSWORD, PASSWORD, adminSession, bearer, createAdminUser, createUser, lastToken, meta } from './helpers/factories';
import { adminAuditLog, loginAttempts, profiles, refreshTokens, sessions, users } from '@/server/db/schema';
import { outbox } from '@/server/lib/mailer';
import { setClock } from '@/server/lib/time';
import {
  adminLogin, changePassword, forgotPassword, login, logout, refresh, resetPassword, signup, verifyEmail, resendVerification,
} from '@/server/services/auth';
import { createAdmin, seedSuperAdmin, updateAdmin } from '@/server/services/admins';
import { recordAudit } from '@/server/services/audit';
import { getAdminUser, getAuthUser } from '@/server/auth/guards';
import { AppError } from '@/server/lib/errors';
import { signAccessToken } from '@/server/auth/tokens';
import * as loginRoute from '@/app/api/v1/auth/login/route';
import * as adminAdminsRoute from '@/app/api/admin/admins/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message}`; }
};

beforeEach(async () => { await resetAndSeed(); outbox.length = 0; });

describe('sign up', () => {
  const base = { role: 'buyer', displayName: 'Mariama', email: 'mariama@example.com', password: PASSWORD } as const;

  it('creates user and profile, marks the email verified (no code emailed), returns tokens', async () => {
    const r = await signup(base, meta());
    expect(r.user.roles).toEqual(['buyer']);
    expect(r.accessToken.split('.')).toHaveLength(3);
    expect(r.refreshToken.length).toBeGreaterThan(20);
    expect(await db.select().from(profiles)).toHaveLength(1);
    expect(outbox).toHaveLength(0);
    expect(r.user.emailVerified).toBe(true);
    const [u] = await db.select().from(users);
    expect(u.emailVerifiedAt).not.toBeNull();
    expect(u.passwordHash).not.toContain(PASSWORD);
    expect(u.passwordHash.startsWith('$argon2id$')).toBe(true);
  });

  it('rejects duplicate email and phone', async () => {
    await signup({ ...base, phone: '076123456' }, meta());
    expect(await code(signup({ ...base, email: 'other@example.com', phone: '+23276123456' }, meta('10.0.0.2')))).toBe('ACCOUNT_EXISTS');
    expect(await code(signup(base, meta('10.0.0.3')))).toBe('ACCOUNT_EXISTS');
  });

  it('cannot ask for the admin role or extra fields', async () => {
    await expect(signup({ ...base, role: 'admin' }, meta())).rejects.toThrow();
    await expect(signup({ ...base, isAdmin: true }, meta())).rejects.toThrow();
    expect(await db.select().from(profiles)).toHaveLength(0);
  });

  it('needs an email or a phone and a good password', async () => {
    await expect(signup({ role: 'buyer', displayName: 'No Contact', password: PASSWORD }, meta())).rejects.toThrow();
    await expect(signup({ ...base, password: 'short' }, meta())).rejects.toThrow();
  });

  it('works with a phone number only (email is optional, Q28)', async () => {
    const r = await signup({ role: 'vendor', displayName: 'Phone Only', phone: '+232 76 111222', password: PASSWORD }, meta());
    expect(r.user.email).toBeNull();
    expect(r.user.phone).toBe('+23276111222');
  });

  it('rate limits sign ups per IP', async () => {
    for (let i = 0; i < 10; i++) await signup({ ...base, email: `u${i}@example.com` }, meta('10.5.5.5'));
    expect(await code(signup({ ...base, email: 'u99@example.com' }, meta('10.5.5.5')))).toBe('RATE_LIMITED');
  });
});

describe('login and lockout (RF-14)', () => {
  it('logs in with email or phone and gives a generic error otherwise', async () => {
    const u = await createUser({ email: 'a@example.com', phone: '+23276000111' });
    expect((await login({ identifier: 'A@Example.com', password: PASSWORD }, meta())).user.id).toBe(u.userId);
    expect((await login({ identifier: '076000111', password: PASSWORD }, meta())).user.id).toBe(u.userId);
    expect(await code(login({ identifier: 'a@example.com', password: 'wrong-password' }, meta()))).toBe('INVALID_CREDENTIALS');
    expect(await code(login({ identifier: 'nobody@example.com', password: 'wrong-password' }, meta()))).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account after 5 failures, even for the right password', async () => {
    await createUser({ email: 'lock@example.com' });
    for (let i = 0; i < 5; i++) {
      expect(await code(login({ identifier: 'lock@example.com', password: `wrong-${i}-password` }, meta(`10.1.1.${i}`)))).toBe('INVALID_CREDENTIALS');
    }
    expect(await code(login({ identifier: 'lock@example.com', password: PASSWORD }, meta('10.1.1.77')))).toBe('INVALID_CREDENTIALS');
  });

  it('unlocks after 15 minutes', async () => {
    setClock('2026-10-01T10:00:00Z');
    await createUser({ email: 'lock2@example.com' });
    for (let i = 0; i < 5; i++) await code(login({ identifier: 'lock2@example.com', password: `wrong-${i}-password` }, meta(`10.2.2.${i}`)));
    expect(await code(login({ identifier: 'lock2@example.com', password: PASSWORD }, meta('10.2.2.50')))).toBe('INVALID_CREDENTIALS');
    setClock('2026-10-01T10:16:00Z');
    expect(await code(login({ identifier: 'lock2@example.com', password: PASSWORD }, meta('10.2.2.51')))).toBe('ok');
  });

  it('limits failed logins per IP', async () => {
    for (let i = 0; i < 20; i++) await code(login({ identifier: `nobody${i}@example.com`, password: 'wrong-password' }, meta('10.3.3.3')));
    expect(await code(login({ identifier: 'x@example.com', password: 'wrong-password' }, meta('10.3.3.3')))).toBe('RATE_LIMITED');
  });

  it('refuses suspended, blocked and deactivated users, and their tokens stop working', async () => {
    const u = await createUser({ email: 'st@example.com' });
    const r = await login({ identifier: 'st@example.com', password: PASSWORD }, meta());
    expect((await getAuthUser(bearer(r.accessToken))).id).toBe(u.userId);
    for (const status of ['suspended', 'blocked', 'deactivated'] as const) {
      await db.update(users).set({ status }).where(eq(users.id, u.userId));
      expect(await code(login({ identifier: 'st@example.com', password: PASSWORD }, meta(`10.4.4.${status.length}`)))).toBe('ACCOUNT_UNAVAILABLE');
      expect(await code(getAuthUser(bearer(r.accessToken)))).toBe('ACCOUNT_UNAVAILABLE');
      expect(await code(refresh(r.refreshToken, meta()))).not.toBe('ok'); // first try ACCOUNT_UNAVAILABLE, family revoked after
    }
  });

  it('keeps admin accounts out of the mobile login', async () => {
    const a = await createAdminUser({ email: 'boss@example.com', level: 'super_admin' });
    expect(await code(login({ identifier: a.email, password: a.password }, meta()))).toBe('INVALID_CREDENTIALS');
  });

  it('writes login_attempts rows', async () => {
    await createUser({ email: 'att@example.com' });
    await code(login({ identifier: 'att@example.com', password: 'wrong-password' }, meta()));
    expect((await db.select().from(loginAttempts)).length).toBeGreaterThan(0);
  });
});

describe('access tokens', () => {
  it('refuses missing, tampered and expired tokens', async () => {
    const u = await createUser();
    expect(await code(getAuthUser(new Request('http://x/y')))).toBe('UNAUTHORIZED');
    const good = await signAccessToken(u.userId, 'buyer');
    expect(await code(getAuthUser(bearer(good + 'x')))).toBe('UNAUTHORIZED');
    setClock('2026-10-01T10:00:00Z');
    const t = await signAccessToken(u.userId, 'buyer');
    expect(await code(getAuthUser(bearer(t)))).toBe('ok');
    setClock('2026-10-01T10:16:00Z');
    expect(await code(getAuthUser(bearer(t)))).toBe('UNAUTHORIZED');
  });
});

describe('refresh tokens (RF-35)', () => {
  it('rotates, and reuse of an old token revokes the whole family', async () => {
    await createUser({ email: 'rt@example.com' });
    const first = await login({ identifier: 'rt@example.com', password: PASSWORD }, meta());
    const second = await refresh(first.refreshToken, meta());
    expect(second.refreshToken).not.toBe(first.refreshToken);
    // the old token comes back (stolen): everything in the family dies
    expect(await code(refresh(first.refreshToken, meta()))).toBe('UNAUTHORIZED');
    expect(await code(refresh(second.refreshToken, meta()))).toBe('UNAUTHORIZED');
    const rows = await db.select().from(refreshTokens);
    expect(rows.every((r) => r.revokedAt !== null || r.usedAt !== null)).toBe(true);
  });

  it('logout revokes the family; expired refresh tokens fail', async () => {
    await createUser({ email: 'lo@example.com' });
    setClock('2026-10-01T10:00:00Z');
    const a = await login({ identifier: 'lo@example.com', password: PASSWORD }, meta());
    await logout(a.refreshToken);
    expect(await code(refresh(a.refreshToken, meta()))).toBe('UNAUTHORIZED');
    const b = await login({ identifier: 'lo@example.com', password: PASSWORD }, meta('10.7.7.7'));
    setClock('2026-11-05T10:00:00Z'); // 35 days later
    expect(await code(refresh(b.refreshToken, meta()))).toBe('UNAUTHORIZED');
  });

  it('two parallel refreshes cannot both succeed', async () => {
    await createUser({ email: 'par@example.com' });
    const a = await login({ identifier: 'par@example.com', password: PASSWORD }, meta());
    const results = await Promise.all([code(refresh(a.refreshToken, meta())), code(refresh(a.refreshToken, meta()))]);
    expect(results.filter((r) => r === 'ok').length).toBeLessThanOrEqual(1);
  });
});

describe('password reset (RF-16)', () => {
  it('uses a single-use code that expires in 30 minutes and revokes sessions', async () => {
    setClock('2026-10-01T10:00:00Z');
    await createUser({ email: 'rs@example.com' });
    const s = await login({ identifier: 'rs@example.com', password: PASSWORD }, meta());
    await forgotPassword('rs@example.com', meta());
    const token = lastToken('rs@example.com');
    await resetPassword(token, 'a-brand-new-password');
    expect(await code(resetPassword(token, 'another-new-password'))).toBe('INVALID_TOKEN'); // single use
    expect(await code(refresh(s.refreshToken, meta()))).toBe('UNAUTHORIZED'); // sessions revoked
    expect(await code(login({ identifier: 'rs@example.com', password: 'a-brand-new-password' }, meta('10.8.8.8')))).toBe('ok');

    await forgotPassword('rs@example.com', meta('10.8.8.9'));
    const late = lastToken('rs@example.com');
    setClock('2026-10-01T10:31:00Z');
    expect(await code(resetPassword(late, 'yet-another-password'))).toBe('INVALID_TOKEN'); // expired
  });

  it('answers the same for unknown emails and sends nothing', async () => {
    await expect(forgotPassword('ghost@example.com', meta())).resolves.toBeUndefined();
    expect(outbox).toHaveLength(0);
  });

  it('rejects weak new passwords and wrong codes', async () => {
    await createUser({ email: 'w@example.com' });
    await forgotPassword('w@example.com', meta());
    await expect(resetPassword(lastToken('w@example.com'), 'short')).rejects.toThrow();
    expect(await code(resetPassword('x'.repeat(43), 'a-brand-new-password'))).toBe('INVALID_TOKEN');
  });
});

describe('email verification and password change', () => {
  it('verifies the email once', async () => {
    await signup({ role: 'buyer', displayName: 'Ver', email: 'ver@example.com', password: PASSWORD }, meta());
    // sign up marks the email verified now; undo that to test the (still available) code flow
    await db.update(users).set({ emailVerifiedAt: null }).where(eq(users.email, 'ver@example.com'));
    const [row] = await db.select().from(users).where(eq(users.email, 'ver@example.com'));
    await resendVerification({ id: row.id, email: 'ver@example.com', emailVerified: false } as never);
    const token = lastToken('ver@example.com');
    await verifyEmail(token, meta());
    const [u] = await db.select().from(users).where(eq(users.email, 'ver@example.com'));
    expect(u.emailVerifiedAt).not.toBeNull();
    expect(await code(verifyEmail(token, meta()))).toBe('INVALID_TOKEN');
  });

  it('changePassword needs the current password and ends other sessions', async () => {
    const u = await createUser({ email: 'cp@example.com' });
    const s = await login({ identifier: 'cp@example.com', password: PASSWORD }, meta());
    expect(await code(changePassword(u.userId, 'wrong-current', 'a-brand-new-password'))).toBe('INVALID_CREDENTIALS');
    await changePassword(u.userId, PASSWORD, 'a-brand-new-password');
    expect(await code(refresh(s.refreshToken, meta()))).toBe('UNAUTHORIZED');
  });
});

describe('admin web session, CSRF and permissions (RF-13)', () => {
  it('only admins can sign in to the portal', async () => {
    await createUser({ email: 'buyer@example.com' });
    expect(await code(adminLogin({ identifier: 'buyer@example.com', password: PASSWORD }, meta()))).toBe('INVALID_CREDENTIALS');
  });

  it('every admin guard refuses: no session, buyer cookie, inactive admin, missing permission, bad CSRF', async () => {
    const withPerm = await createAdminUser({ permissions: ['catalog.manage'] });
    const without = await createAdminUser({ permissions: [] });
    const sw = await adminSession(withPerm, '10.6.0.1');
    const sn = await adminSession(without, '10.6.0.2');

    expect(await code(getAdminUser(new Request('http://x/y'), { permission: 'catalog.manage' }))).toBe('UNAUTHORIZED');
    expect(await code(getAdminUser(sw.request('GET'), { permission: 'catalog.manage' }))).toBe('ok');
    expect(await code(getAdminUser(sn.request('GET'), { permission: 'catalog.manage' }))).toBe('FORBIDDEN');
    expect(await code(getAdminUser(sw.request('GET'), { permission: 'vendors.review' }))).toBe('FORBIDDEN');
    // CSRF on changes
    expect(await code(getAdminUser(sw.request('POST', {}, { 'x-csrf-token': 'wrong' }), { permission: 'catalog.manage' }))).toBe('FORBIDDEN');
    expect(await code(getAdminUser(sw.request('POST', {}, { origin: 'https://evil.example' }), { permission: 'catalog.manage' }))).toBe('FORBIDDEN');
    expect(await code(getAdminUser(sw.request('POST', {}), { permission: 'catalog.manage' }))).toBe('ok');
    // inactive admin
    await db.update(users).set({ status: 'suspended' }).where(eq(users.id, withPerm.userId));
    expect(await code(getAdminUser(sw.request('GET'), { permission: 'catalog.manage' }))).toBe('ACCOUNT_UNAVAILABLE');
  });

  it('super admin has every permission; idle sessions expire after 8 hours; logout works', async () => {
    setClock('2026-10-01T10:00:00Z');
    const sa = await createAdminUser({ level: 'super_admin' });
    const s = await adminSession(sa, '10.6.1.1');
    expect(await code(getAdminUser(s.request('GET'), { permission: 'audit.view' }))).toBe('ok');
    setClock('2026-10-01T18:01:00Z');
    expect(await code(getAdminUser(s.request('GET'), { permission: 'audit.view' }))).toBe('UNAUTHORIZED');
    setClock('2026-10-01T10:00:00Z');
    const s2 = await adminSession(sa, '10.6.1.2');
    await db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, s2.sessionId));
    expect(await code(getAdminUser(s2.request('GET')))).toBe('UNAUTHORIZED');
  });

  it('forces a password change for new admins', async () => {
    const a = await createAdminUser({ mustChange: true, level: 'super_admin' });
    const s = await adminSession(a, '10.6.2.1');
    expect(await code(getAdminUser(s.request('GET'), { permission: 'audit.view' }))).toBe('PASSWORD_CHANGE_REQUIRED');
    expect(await code(getAdminUser(s.request('GET'), { allowPasswordChangePending: true }))).toBe('ok');
    await changePassword(a.userId, ADMIN_PASSWORD, 'a-brand-new-admin-pass', s.sessionId);
    expect(await code(getAdminUser(s.request('GET'), { permission: 'audit.view' }))).toBe('ok');
  });

  it('the admin routes refuse a buyer bearer token and a missing cookie', async () => {
    const res = await adminAdminsRoute.GET(new Request('http://localhost:3000/api/admin/admins'));
    expect(res.status).toBe(401);
    const u = await createUser({ email: 'b@example.com' });
    const r = await login({ identifier: u.email!, password: PASSWORD }, meta());
    const res2 = await adminAdminsRoute.GET(bearer(r.accessToken));
    expect(res2.status).toBe(401);
  });

  it('the login route returns a clean generic error body', async () => {
    const res = await loginRoute.POST(new Request('http://localhost:3000/api/v1/auth/login', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ identifier: 'x@example.com', password: 'nope-nope' }),
    }));
    expect(res.status).toBe(401);
    expect((await res.json()).error.code).toBe('INVALID_CREDENTIALS');
    const bad = await loginRoute.POST(new Request('http://localhost:3000/api/v1/auth/login', { method: 'POST', body: '{not json' }));
    expect(bad.status).toBe(400);
  });
});

describe('creating and protecting admins', () => {
  it('only a super admin can create a super admin; the new admin gets a one-time code and must change the password', async () => {
    const sa = await createAdminUser({ level: 'super_admin' });
    const mgr = await createAdminUser({ permissions: ['admins.manage'] });
    const saSession = await adminSession(sa, '10.6.3.1');
    const mgrSession = await adminSession(mgr, '10.6.3.2');
    const saUser = await getAdminUser(saSession.request('GET'));
    const mgrUser = await getAdminUser(mgrSession.request('GET'));

    expect(await code(createAdmin(mgrUser, { displayName: 'Boss Two', email: 'boss2@example.com', level: 'super_admin' }, meta()))).toBe('FORBIDDEN');
    expect(await code(createAdmin(mgrUser, { displayName: 'Helper', email: 'helper@example.com', permissions: ['admins.manage'] }, meta()))).toBe('FORBIDDEN');
    expect(await code(createAdmin(mgrUser, { displayName: 'Helper', email: 'helper@example.com', permissions: ['catalog.manage'] }, meta()))).toBe('ok');
    expect(await code(createAdmin(saUser, { displayName: 'Boss Two', email: 'boss2@example.com', level: 'super_admin' }, meta()))).toBe('ok');
    expect(await code(createAdmin(saUser, { displayName: 'Dup', email: 'helper@example.com' }, meta()))).toBe('ACCOUNT_EXISTS');

    const [row] = await db.select().from(users).where(eq(users.email, 'helper@example.com'));
    expect(row.mustChangePassword).toBe(true);
    await resetPassword(lastToken('helper@example.com'), 'helper-chosen-password');
    expect((await adminLogin({ identifier: 'helper@example.com', password: 'helper-chosen-password' }, meta('10.6.3.9'))).user.roles).toEqual(['admin']);
    expect((await db.select().from(adminAuditLog)).filter((a) => a.action === 'admin.create')).toHaveLength(2);
  });

  it('protects the last super admin, self-changes and super admins from non-super admins', async () => {
    const sa = await createAdminUser({ level: 'super_admin' });
    const actor = await getAdminUser((await adminSession(sa, '10.6.4.1')).request('GET'));
    const reason = 'Removing an admin who left';
    expect(await code(updateAdmin(actor, sa.userId, { level: 'admin', reason }, meta()))).toBe('FORBIDDEN'); // own level
    expect(await code(updateAdmin(actor, sa.userId, { permissions: [], reason }, meta()))).toBe('FORBIDDEN'); // own permissions
    expect(await code(updateAdmin(actor, sa.userId, { status: 'deactivated', reason }, meta()))).toBe('LAST_SUPER_ADMIN'); // RF-13

    const other = await createAdminUser({ level: 'super_admin' });
    const mgr = await createAdminUser({ permissions: ['admins.manage'] });
    const mgrUser = await getAdminUser((await adminSession(mgr, '10.6.4.2')).request('GET'));
    expect(await code(updateAdmin(mgrUser, other.userId, { status: 'deactivated', reason }, meta()))).toBe('FORBIDDEN'); // only super admins touch super admins
    expect(await code(updateAdmin(actor, other.userId, { status: 'deactivated', reason }, meta()))).toBe('ok'); // another super admin remains
    const [row] = await db.select().from(users).where(eq(users.id, other.userId));
    expect(row.status).toBe('deactivated');
    expect(await code(updateAdmin(actor, other.userId, { status: 'active', reason }, meta()))).toBe('ok');
  });

  it('seed script helper creates the first super admin once', async () => {
    const first = await seedSuperAdmin('first@example.com');
    expect(first.created).toBe(true);
    expect((await seedSuperAdmin('first@example.com')).created).toBe(false);
    if (first.created) {
      await resetPassword(first.setPasswordCode, 'first-admin-password');
      expect((await adminLogin({ identifier: 'first@example.com', password: 'first-admin-password' }, meta('10.6.5.5'))).user.roles).toEqual(['admin']);
    }
  });
});

describe('audit log is append-only and atomic (RF-34)', () => {
  it('refuses UPDATE and DELETE', async () => {
    const sa = await createAdminUser({ level: 'super_admin' });
    await db.transaction(async (tx) => {
      await recordAudit(tx, { adminUserId: sa.userId, action: 'test.action', targetType: 'thing', targetId: '1', reason: 'A test reason' });
    });
    await expect(db.update(adminAuditLog).set({ reason: 'tampered' })).rejects.toThrow();
    await expect(db.delete(adminAuditLog)).rejects.toThrow();
    expect(await db.select().from(adminAuditLog)).toHaveLength(1);
  });

  it('removes sensitive fields from before and after', async () => {
    await db.transaction(async (tx) => {
      await recordAudit(tx, { adminUserId: null, action: 'x', targetType: 'y', before: { nin: '12345', name: 'ok', passwordHash: 'h' }, after: { token: 't', name: 'ok2' } });
    });
    const [row] = await db.select().from(adminAuditLog);
    expect(JSON.stringify(row)).not.toContain('12345');
    expect(row.before).toEqual({ name: 'ok' });
    expect(row.after).toEqual({ name: 'ok2' });
  });

  it('the whole action fails if the audit row cannot be written', async () => {
    const u = await createUser({ email: 'aud@example.com' });
    await expect(db.transaction(async (tx) => {
      await tx.update(users).set({ status: 'suspended' }).where(eq(users.id, u.userId));
      await recordAudit(tx, { adminUserId: '00000000-0000-0000-0000-00000000dead', action: 'user.suspend', targetType: 'user' }); // unknown admin id
    })).rejects.toThrow();
    const [after] = await db.select().from(users).where(eq(users.id, u.userId));
    expect(after.status).toBe('active'); // rolled back
  });
});
