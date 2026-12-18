// server/services/auth.ts
// Sign up, login, tokens, password reset, email verification, admin web sessions.
// Rules: content/auth-and-onboarding/auth-roles-onboarding.md. Only this service writes credentials.
import { and, asc, eq, gt, isNull, ne, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import {
  adminProfiles, emailVerificationTokens, passwordResetTokens, profiles, refreshTokens, sessions, users,
} from '@/server/db/schema';
import { AppError, Conflict, Invalid, Unauthorized, isUniqueViolation } from '@/server/lib/errors';
import { randomToken, sha256Hex } from '@/server/lib/crypto';
import { getMailer } from '@/server/lib/mailer';
import {
  displayNameSchema, emailSchema, idSchema, normalizePhone, passwordSchema, phoneSchema,
} from '@/server/lib/schemas';
import { addDays, addMinutes, now } from '@/server/lib/time';
import { burnPasswordCheck, hashPassword, verifyPassword } from '@/server/auth/password';
import { verifyGoogleIdToken } from '@/server/auth/google';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import { hashRefreshToken, newRefreshToken, signAccessToken, ACCESS_TTL_SECONDS, REFRESH_TTL_DAYS } from '@/server/auth/tokens';
import type { AuthUser, ProfileRole } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { restoreStoresOf } from './accountState';
import { track } from './usage';

const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const RESET_TTL_MINUTES = 30;
const VERIFY_TTL_HOURS = 48;
const ADMIN_SESSION_DAYS = 7;
/**
 * Email OTP / verification is switched off for now: new accounts are marked verified at sign up and no code is emailed.
 * Emails still have to be unique. Set to true to bring the code step back.
 */
export const EMAIL_VERIFICATION_REQUIRED = false;
export const ADMIN_IDLE_HOURS = 8;

const WRONG_DETAILS = () => new AppError('INVALID_CREDENTIALS', 401, 'Wrong details.');
const UNAVAILABLE = () => new AppError('ACCOUNT_UNAVAILABLE', 403, 'This account cannot be used right now. Please contact support.');

/* ---------- input schemas ---------- */
export const signupInput = z.object({
  role: z.enum(['buyer', 'vendor']),
  displayName: displayNameSchema,
  email: emailSchema.optional(),
  phone: phoneSchema.optional(),
  password: passwordSchema,
  districtId: idSchema.optional(),
}).strict().refine((v) => v.email || v.phone, { message: 'Give an email or a phone number', path: ['email'] });

export const loginInput = z.object({
  identifier: z.string().trim().min(3).max(254),
  password: z.string().min(1).max(200),
  deviceLabel: z.string().max(80).optional(),
}).strict();

/* ---------- loading the signed-in user ---------- */
export async function loadAuthUser(userId: string, preferredRole?: string): Promise<AuthUser | null> {
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u) return null;
  const ps = await db.select().from(profiles).where(eq(profiles.userId, userId)).orderBy(asc(profiles.createdAt));
  if (!ps.length) return null;
  const roles = ps.map((p) => p.role) as ProfileRole[];
  const mobile = roles.filter((r) => r !== 'admin');
  const activeRole = (preferredRole && roles.includes(preferredRole as ProfileRole) ? preferredRole : (mobile[0] ?? roles[0])) as ProfileRole;
  return {
    id: u.id, email: u.email, phone: u.phone, displayName: ps[0].displayName, roles, activeRole,
    emailVerified: !EMAIL_VERIFICATION_REQUIRED || !!u.emailVerifiedAt, mustChangePassword: u.mustChangePassword,
  };
}

export async function getUserStatus(userId: string) {
  const [u] = await db.select({ status: users.status, suspendedUntil: users.suspendedUntil }).from(users).where(eq(users.id, userId));
  return u ?? null;
}

/* ---------- token helpers ---------- */
async function issueTokens(userId: string, activeRole: string, deviceLabel: string | undefined, familyId: string = crypto.randomUUID(), conn: DbOrTx = db) {
  const refreshToken = newRefreshToken();
  await conn.insert(refreshTokens).values({
    userId, familyId, tokenHash: hashRefreshToken(refreshToken), deviceLabel: deviceLabel ?? null,
    expiresAt: addDays(now(), REFRESH_TTL_DAYS),
  });
  return { accessToken: await signAccessToken(userId, activeRole), refreshToken, expiresIn: ACCESS_TTL_SECONDS };
}

/** Revoke every web session and every mobile refresh token of a user (password change, suspension, ...). */
export async function revokeAllSessions(userId: string, conn: DbOrTx = db) {
  const t = now();
  await conn.update(sessions).set({ revokedAt: t }).where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  await conn.update(refreshTokens).set({ revokedAt: t }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
}

/* ---------- email ---------- */
async function createEmailToken(table: typeof passwordResetTokens | typeof emailVerificationTokens, userId: string, expires: Date, conn: DbOrTx = db) {
  const token = randomToken(32);
  await conn.insert(table).values({ userId, tokenHash: sha256Hex(token), expiresAt: expires });
  return token;
}

async function sendVerificationEmail(userId: string, email: string) {
  const token = await createEmailToken(emailVerificationTokens, userId, addDays(now(), VERIFY_TTL_HOURS / 24));
  await getMailer().send({
    to: email, subject: 'Confirm your AgriTrade email',
    text: `Use this code in the app to confirm your email: ${token}\n\nIt expires in ${VERIFY_TTL_HOURS} hours.`,
  });
}

export async function resendVerification(user: AuthUser) {
  if (!user.email) throw Invalid('Add an email address first.');
  if (user.emailVerified) return;
  await sendVerificationEmail(user.id, user.email);
}

export async function verifyEmail(token: string, meta: ReqMeta) {
  await assertRate('verify', { ip: meta.ip, maxPerIp: 20, windowMinutes: 60 });
  await recordAttempt('verify', { ip: meta.ip });
  const [row] = await db.select().from(emailVerificationTokens).where(and(
    eq(emailVerificationTokens.tokenHash, sha256Hex(token)), isNull(emailVerificationTokens.usedAt), gt(emailVerificationTokens.expiresAt, now()),
  ));
  if (!row) throw new AppError('INVALID_TOKEN', 400, 'This code is not valid or has expired.');
  await db.transaction(async (tx) => {
    await tx.update(emailVerificationTokens).set({ usedAt: now() }).where(eq(emailVerificationTokens.id, row.id));
    await tx.update(users).set({ emailVerifiedAt: now(), updatedAt: now() }).where(eq(users.id, row.userId));
  });
}

/* ---------- sign up ---------- */
export async function signup(raw: unknown, meta: ReqMeta) {
  const input = signupInput.parse(raw);
  await assertRate('signup', { ip: meta.ip, maxPerIp: 10, windowMinutes: 60 });
  await recordAttempt('signup', { ip: meta.ip, identifier: input.email ?? input.phone });
  const passwordHash = await hashPassword(input.password);
  let userId: string;
  try {
    userId = await db.transaction(async (tx) => {
      const clash = await tx.select({ id: users.id }).from(users).where(or(
        input.email ? eq(users.email, input.email) : undefined,
        input.phone ? eq(users.phone, input.phone) : undefined,
      ));
      if (clash.length) throw Conflict('ACCOUNT_EXISTS', 'That email or phone number is already registered.');
      const [u] = await tx.insert(users).values({ email: input.email ?? null, phone: input.phone ?? null, passwordHash, emailVerifiedAt: EMAIL_VERIFICATION_REQUIRED ? null : now() }).returning({ id: users.id });
      await tx.insert(profiles).values({ userId: u.id, role: input.role, displayName: input.displayName, districtId: input.districtId ?? null });
      return u.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw Conflict('ACCOUNT_EXISTS', 'That email or phone number is already registered.');
    throw err;
  }
  if (input.email && EMAIL_VERIFICATION_REQUIRED) await sendVerificationEmail(userId, input.email);
  const user = (await loadAuthUser(userId, input.role))!;
  void track({ id: userId, role: input.role }, 'registered');
  return { user, ...(await issueTokens(userId, user.activeRole, undefined)) };
}

/* ---------- login (mobile) ---------- */
function parseIdentifier(identifier: string): { email?: string; phone?: string } | null {
  if (identifier.includes('@')) {
    const e = emailSchema.safeParse(identifier);
    return e.success ? { email: e.data } : null;
  }
  const p = normalizePhone(identifier);
  return p ? { phone: p } : null;
}

async function registerFailure(userId: string, current: number) {
  const failed = current + 1;
  if (failed >= MAX_FAILED_LOGINS) {
    await db.update(users).set({ failedLogins: 0, lockedUntil: addMinutes(now(), LOCK_MINUTES) }).where(eq(users.id, userId));
  } else {
    await db.update(users).set({ failedLogins: failed }).where(eq(users.id, userId));
  }
}

/** A suspension that has run out ends at the next sign in; the vendor's store comes back with them. */
async function liftExpiredSuspension(u: typeof users.$inferSelect) {
  if (u.status === 'suspended' && u.suspendedUntil && u.suspendedUntil <= now()) {
    await db.transaction(async (tx) => {
      await tx.update(users).set({ status: 'active', suspendedUntil: null, statusReason: null }).where(eq(users.id, u.id));
      await restoreStoresOf(tx, u.id);
    });
    u.status = 'active';
  }
}

/** Shared password check with lockout. Returns the user row or throws a generic error. */
async function checkCredentials(kind: 'login' | 'admin_login', identifier: string, password: string, meta: ReqMeta) {
  await assertRate(kind, { ip: meta.ip, identifier, maxPerIp: 20, maxPerIdentifier: 15, windowMinutes: 15, failuresOnly: true });
  const parsed = parseIdentifier(identifier);
  const found = parsed
    ? await db.select().from(users).where(parsed.email ? eq(users.email, parsed.email) : eq(users.phone, parsed.phone!))
    : [];
  const u = found[0];
  if (!u) {
    await burnPasswordCheck(password);
    await recordAttempt(kind, { ip: meta.ip, identifier, success: false });
    throw WRONG_DETAILS();
  }
  if (u.lockedUntil && u.lockedUntil > now()) {
    await burnPasswordCheck(password);
    await recordAttempt(kind, { ip: meta.ip, identifier, success: false });
    throw WRONG_DETAILS(); // generic on purpose: do not reveal the lock
  }
  if (!(await verifyPassword(u.passwordHash, password))) {
    await registerFailure(u.id, u.failedLogins);
    await recordAttempt(kind, { ip: meta.ip, identifier, success: false });
    throw WRONG_DETAILS();
  }
  // Password is right: now the status check (RF-14)
  await liftExpiredSuspension(u);
  if (u.status !== 'active') {
    await recordAttempt(kind, { ip: meta.ip, identifier, success: false });
    throw UNAVAILABLE();
  }
  await db.update(users).set({ failedLogins: 0, lockedUntil: null, lastLoginAt: now() }).where(eq(users.id, u.id));
  await recordAttempt(kind, { ip: meta.ip, identifier, success: true });
  return u;
}

/* ---------- Google sign in (mobile) ---------- */
export const googleInput = z.object({
  idToken: z.string().min(20).max(4000),
  /** Needed only the first time, to make a new account. */
  role: z.enum(['buyer', 'vendor']).optional(),
  deviceLabel: z.string().max(80).optional(),
}).strict();

/**
 * Sign in with a Google ID token. Known Google id: sign in. Unknown: make a new account (needs `role`; without it the answer is
 * ROLE_REQUIRED so the phone can ask). An email that already has an AgriTrade account is NOT linked automatically (anyone could have
 * registered that email with a password first): the person signs in with their password instead.
 */
export async function googleLogin(raw: unknown, meta: ReqMeta) {
  const input = googleInput.parse(raw);
  await assertRate('google', { ip: meta.ip, maxPerIp: 30, windowMinutes: 10 });
  await recordAttempt('google', { ip: meta.ip });
  const g = await verifyGoogleIdToken(input.idToken);

  let [u] = await db.select().from(users).where(eq(users.googleSub, g.sub));
  if (!u) {
    const [same] = await db.select({ id: users.id }).from(users).where(eq(users.email, g.email));
    if (same) throw Conflict('ACCOUNT_EXISTS_USE_PASSWORD', 'An account with this email already exists. Sign in with your password.');
    if (!input.role) throw new AppError('ROLE_REQUIRED', 422, 'Choose whether you are buying or selling.');
    const name = displayNameSchema.safeParse(g.name ?? '');
    const displayName = name.success ? name.data : (displayNameSchema.safeParse(g.email.split('@')[0]).data ?? 'AgriTrade user');
    const passwordHash = await hashPassword(randomToken()); // nobody knows it: the account is entered through Google or a password reset
    try {
      u = await db.transaction(async (tx) => {
        const [row] = await tx.insert(users).values({ email: g.email, googleSub: g.sub, passwordHash, emailVerifiedAt: now() }).returning();
        await tx.insert(profiles).values({ userId: row.id, role: input.role!, displayName });
        return row;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw Conflict('ACCOUNT_EXISTS_USE_PASSWORD', 'An account with this email already exists. Sign in with your password.');
      throw err;
    }
    void track({ id: u.id, role: input.role }, 'registered');
  } else {
    await liftExpiredSuspension(u);
    if (u.status !== 'active') throw UNAVAILABLE();
  }
  await db.update(users).set({ lastLoginAt: now() }).where(eq(users.id, u.id));
  const user = await loadAuthUser(u.id, input.role);
  if (!user || !user.roles.some((r) => r !== 'admin')) throw UNAVAILABLE(); // admin accounts use the web portal only
  void track({ id: u.id, role: user.activeRole }, 'login');
  return { user, ...(await issueTokens(u.id, user.activeRole, input.deviceLabel)) };
}

export async function login(raw: unknown, meta: ReqMeta) {
  const input = loginInput.parse(raw);
  const u = await checkCredentials('login', input.identifier, input.password, meta);
  const user = await loadAuthUser(u.id);
  if (!user || !user.roles.some((r) => r !== 'admin')) throw WRONG_DETAILS(); // admin accounts use the web portal only
  void track({ id: u.id, role: user.activeRole }, 'login');
  return { user, ...(await issueTokens(u.id, user.activeRole, input.deviceLabel)) };
}

/* ---------- refresh and logout ---------- */
async function revokeFamily(familyId: string) {
  await db.update(refreshTokens).set({ revokedAt: now() }).where(and(eq(refreshTokens.familyId, familyId), isNull(refreshTokens.revokedAt)));
}

export async function refresh(refreshToken: string, meta: ReqMeta) {
  await assertRate('refresh', { ip: meta.ip, maxPerIp: 120, windowMinutes: 10 });
  await recordAttempt('refresh', { ip: meta.ip });
  const [row] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hashRefreshToken(refreshToken)));
  if (!row) throw Unauthorized('Please sign in again.');
  if (row.usedAt) {
    await revokeFamily(row.familyId); // an old token came back: someone copied it (RF-35)
    throw Unauthorized('Please sign in again.');
  }
  if (row.revokedAt || row.expiresAt <= now()) throw Unauthorized('Please sign in again.');
  const status = await getUserStatus(row.userId);
  if (!status || status.status !== 'active') {
    await revokeFamily(row.familyId);
    throw UNAVAILABLE();
  }
  const user = await loadAuthUser(row.userId);
  if (!user) throw Unauthorized('Please sign in again.');
  // rotate: claim the token only if still unused, so two parallel refreshes cannot both win
  const claimed = await db.update(refreshTokens).set({ usedAt: now() })
    .where(and(eq(refreshTokens.id, row.id), isNull(refreshTokens.usedAt))).returning({ id: refreshTokens.id });
  if (!claimed.length) throw Unauthorized('Please sign in again.');
  return { user, ...(await issueTokens(row.userId, user.activeRole, row.deviceLabel ?? undefined, row.familyId)) };
}

export async function logout(refreshToken: string) {
  const [row] = await db.select().from(refreshTokens).where(eq(refreshTokens.tokenHash, hashRefreshToken(refreshToken)));
  if (row) await revokeFamily(row.familyId);
}

/* ---------- password reset and change ---------- */
export async function forgotPassword(emailRaw: string, meta: ReqMeta): Promise<void> {
  const email = emailSchema.safeParse(emailRaw);
  await assertRate('forgot', { ip: meta.ip, maxPerIp: 10, windowMinutes: 60 });
  await recordAttempt('forgot', { ip: meta.ip, identifier: email.success ? email.data : undefined });
  if (!email.success) return;
  await assertRate('forgot', { identifier: email.data, maxPerIdentifier: 4, windowMinutes: 60 });
  const [u] = await db.select().from(users).where(eq(users.email, email.data));
  if (!u || u.status !== 'active') return; // same response either way: never reveal whether the email exists
  const token = await createEmailToken(passwordResetTokens, u.id, addMinutes(now(), RESET_TTL_MINUTES));
  await getMailer().send({
    to: email.data, subject: 'Reset your AgriTrade password',
    text: `Use this code in the app to choose a new password: ${token}\n\nIt expires in ${RESET_TTL_MINUTES} minutes and works once. If you did not ask for this, ignore this email.`,
  });
}

export async function resetPassword(token: string, newPassword: unknown) {
  const password = passwordSchema.parse(newPassword);
  const [row] = await db.select().from(passwordResetTokens).where(and(
    eq(passwordResetTokens.tokenHash, sha256Hex(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, now()),
  ));
  if (!row) throw new AppError('INVALID_TOKEN', 400, 'This code is not valid or has expired.');
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    const claimed = await tx.update(passwordResetTokens).set({ usedAt: now() })
      .where(and(eq(passwordResetTokens.id, row.id), isNull(passwordResetTokens.usedAt))).returning({ id: passwordResetTokens.id });
    if (!claimed.length) throw new AppError('INVALID_TOKEN', 400, 'This code is not valid or has expired.'); // single use
    await tx.update(passwordResetTokens).set({ usedAt: now() }).where(and(eq(passwordResetTokens.userId, row.userId), isNull(passwordResetTokens.usedAt)));
    await tx.update(users).set({ passwordHash, mustChangePassword: false, failedLogins: 0, lockedUntil: null, updatedAt: now() }).where(eq(users.id, row.userId));
    await revokeAllSessions(row.userId, tx);
  });
}

export async function changePassword(userId: string, current: string, next: unknown, keepSessionId?: string) {
  const password = passwordSchema.parse(next);
  const [u] = await db.select().from(users).where(eq(users.id, userId));
  if (!u || !(await verifyPassword(u.passwordHash, current))) throw WRONG_DETAILS();
  const passwordHash = await hashPassword(password);
  await db.transaction(async (tx) => {
    await tx.update(users).set({ passwordHash, mustChangePassword: false, updatedAt: now() }).where(eq(users.id, userId));
    await tx.update(refreshTokens).set({ revokedAt: now() }).where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)));
    await tx.update(sessions).set({ revokedAt: now() }).where(and(
      eq(sessions.userId, userId), isNull(sessions.revokedAt), keepSessionId ? ne(sessions.id, keepSessionId) : undefined,
    ));
  });
}

/**
 * A person who is both a buyer and a vendor switches which one they are using in the app.
 * They get a new access token for that role. The refresh token is unchanged (a refresh starts them on their first role again).
 */
export async function switchRole(user: AuthUser, roleRaw: unknown) {
  const role = z.enum(['buyer', 'vendor']).parse(roleRaw);
  if (!user.roles.includes(role)) throw Conflict('NO_SUCH_ROLE', `You do not have a ${role} account yet. Finish signing up as a ${role} first.`);
  const next = await loadAuthUser(user.id, role);
  if (!next) throw Unauthorized('Please sign in.');
  return { user: next, accessToken: await signAccessToken(user.id, role), expiresIn: ACCESS_TTL_SECONDS };
}

/** One person can be a buyer and a vendor. Adds the missing profile (same name) and switches to it; the new role still has to finish its own onboarding. */
export async function addRole(user: AuthUser, roleRaw: unknown) {
  const role = z.enum(['buyer', 'vendor']).parse(roleRaw);
  if (user.roles.includes(role)) throw Conflict('ROLE_EXISTS', `You already have a ${role} account.`);
  try {
    await db.insert(profiles).values({ userId: user.id, role, displayName: user.displayName });
  } catch (err) {
    if (isUniqueViolation(err)) throw Conflict('ROLE_EXISTS', `You already have a ${role} account.`);
    throw err;
  }
  void track({ id: user.id, role }, 'role_added');
  return switchRole({ ...user, roles: [...user.roles, role] }, role);
}

/* ---------- web admin sessions ---------- */
export async function adminLogin(raw: unknown, meta: ReqMeta) {
  const input = loginInput.parse(raw);
  const u = await checkCredentials('admin_login', input.identifier, input.password, meta);
  const [ap] = await db.select({ profileId: profiles.id, level: adminProfiles.level })
    .from(profiles).innerJoin(adminProfiles, eq(adminProfiles.profileId, profiles.id))
    .where(and(eq(profiles.userId, u.id), eq(profiles.role, 'admin')));
  if (!ap) throw WRONG_DETAILS(); // buyers and vendors can never sign in to the portal
  const token = randomToken(32);
  const [s] = await db.insert(sessions).values({
    userId: u.id, tokenHash: sha256Hex(token), client: 'web', ip: meta.ip, userAgent: meta.userAgent,
    lastSeenAt: now(), expiresAt: addDays(now(), ADMIN_SESSION_DAYS),
  }).returning();
  const user = (await loadAuthUser(u.id, 'admin'))!;
  return { user, sessionToken: token, sessionId: s.id, expiresAt: s.expiresAt, mustChangePassword: u.mustChangePassword };
}

export async function adminLogout(sessionId: string) {
  await db.update(sessions).set({ revokedAt: now() }).where(eq(sessions.id, sessionId));
}
