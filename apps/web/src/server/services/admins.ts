// server/services/admins.ts
// Admins cannot sign up. Another admin creates them (admins.manage); the first super admin comes from a seed script.
import { and, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { adminProfiles, passwordResetTokens, profiles, users } from '@/server/db/schema';
import { Conflict, Forbidden, NotFound } from '@/server/lib/errors';
import { randomToken, sha256Hex } from '@/server/lib/crypto';
import { getMailer } from '@/server/lib/mailer';
import { displayNameSchema, emailSchema, idSchema, reasonSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import { hashPassword } from '@/server/auth/password';
import { PERMISSIONS, type AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { revokeAllSessions } from './auth';
import type { ReqMeta } from '@/server/lib/http';

const INVITE_TTL_DAYS = 2;

export const createAdminInput = z.object({
  displayName: displayNameSchema,
  email: emailSchema,
  level: z.enum(['super_admin', 'admin']).default('admin'),
  permissions: z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length).default([]),
}).strict();

export const updateAdminInput = z.object({
  level: z.enum(['super_admin', 'admin']).optional(),
  permissions: z.array(z.enum(PERMISSIONS)).optional(),
  status: z.enum(['active', 'deactivated']).optional(),
  reason: reasonSchema,
}).strict();

async function countActiveSuperAdmins(excludeUserId?: string): Promise<number> {
  const rows = await db.select({ n: sql<number>`count(*)::int` })
    .from(adminProfiles)
    .innerJoin(profiles, eq(profiles.id, adminProfiles.profileId))
    .innerJoin(users, eq(users.id, profiles.userId))
    .where(and(
      eq(adminProfiles.level, 'super_admin'), eq(users.status, 'active'),
      excludeUserId ? ne(users.id, excludeUserId) : undefined,
    ));
  return rows[0].n;
}

/** Create the admin account with a random password nobody knows, plus a one-time set-password code by email. */
async function insertAdmin(input: z.infer<typeof createAdminInput>, createdBy: string | null, tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) {
  const exists = await tx.select({ id: users.id }).from(users).where(eq(users.email, input.email));
  if (exists.length) throw Conflict('ACCOUNT_EXISTS', 'That email is already registered.');
  const [u] = await tx.insert(users).values({
    email: input.email, passwordHash: await hashPassword(randomToken(24)), mustChangePassword: true, emailVerifiedAt: now(),
  }).returning({ id: users.id });
  const [p] = await tx.insert(profiles).values({ userId: u.id, role: 'admin', displayName: input.displayName, onboardingStatus: 'complete' }).returning({ id: profiles.id });
  await tx.insert(adminProfiles).values({
    profileId: p.id, level: input.level, createdBy,
    permissions: input.level === 'super_admin' ? [...PERMISSIONS] : input.permissions,
  });
  const token = randomToken(32);
  await tx.insert(passwordResetTokens).values({ userId: u.id, tokenHash: sha256Hex(token), expiresAt: addDays(now(), INVITE_TTL_DAYS) });
  return { userId: u.id, profileId: p.id, token };
}

export async function createAdmin(actor: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = createAdminInput.parse(raw);
  if (input.level === 'super_admin' && actor.adminLevel !== 'super_admin') throw Forbidden('Only a super admin can create a super admin.');
  if (input.permissions.includes('admins.manage') && actor.adminLevel !== 'super_admin') throw Forbidden('Only a super admin can give this permission.');
  const created = await db.transaction(async (tx) => {
    const r = await insertAdmin(input, actor.id, tx);
    await recordAudit(tx, {
      adminUserId: actor.id, action: 'admin.create', targetType: 'user', targetId: r.userId,
      after: { email: input.email, level: input.level, permissions: input.permissions }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return r;
  });
  await getMailer().send({
    to: input.email, subject: 'You have been added as an AgriTrade admin',
    text: `Use this one-time code to set your password in the admin portal: ${created.token}\n\nIt expires in ${INVITE_TTL_DAYS} days. You must change your password at first sign in.`,
  });
  return { userId: created.userId };
}

export async function listAdmins() {
  return db.select({
    userId: users.id, email: users.email, displayName: profiles.displayName, status: users.status,
    level: adminProfiles.level, permissions: adminProfiles.permissions, lastLoginAt: users.lastLoginAt,
  }).from(adminProfiles)
    .innerJoin(profiles, eq(profiles.id, adminProfiles.profileId))
    .innerJoin(users, eq(users.id, profiles.userId));
}

export async function updateAdmin(actor: AdminUser, targetUserId: string, raw: unknown, meta: ReqMeta) {
  const input = updateAdminInput.parse(raw);
  idSchema.parse(targetUserId);
  const [target] = await db.select({
    userId: users.id, status: users.status, level: adminProfiles.level, permissions: adminProfiles.permissions, profileId: profiles.id,
  }).from(users)
    .innerJoin(profiles, and(eq(profiles.userId, users.id), eq(profiles.role, 'admin')))
    .innerJoin(adminProfiles, eq(adminProfiles.profileId, profiles.id))
    .where(eq(users.id, targetUserId));
  if (!target) throw NotFound('Admin not found.');

  const self = target.userId === actor.id;
  if (target.level === 'super_admin' && !self && actor.adminLevel !== 'super_admin') throw Forbidden('Only a super admin can change a super admin.');
  if (self && (input.level || input.permissions)) throw Forbidden('You cannot change your own level or permissions.');
  if ((input.level === 'super_admin' || input.permissions?.includes('admins.manage')) && actor.adminLevel !== 'super_admin') {
    throw Forbidden('Only a super admin can do this.');
  }
  const losesSuper = target.level === 'super_admin' && (input.level === 'admin' || input.status === 'deactivated');
  if (losesSuper && (await countActiveSuperAdmins(target.userId)) === 0) {
    throw Conflict('LAST_SUPER_ADMIN', 'The last active super admin cannot be removed or demoted.'); // RF-13
  }

  await db.transaction(async (tx) => {
    const newLevel = input.level ?? target.level;
    const newPerms = newLevel === 'super_admin' ? [...PERMISSIONS] : (input.permissions ?? target.permissions);
    await tx.update(adminProfiles).set({ level: newLevel, permissions: newPerms }).where(eq(adminProfiles.profileId, target.profileId));
    if (input.status && input.status !== target.status) {
      await tx.update(users).set({ status: input.status, statusReason: input.status === 'active' ? null : input.reason, updatedAt: now() }).where(eq(users.id, target.userId));
      if (input.status === 'deactivated') await revokeAllSessions(target.userId, tx);
    }
    await recordAudit(tx, {
      adminUserId: actor.id, action: 'admin.update', targetType: 'user', targetId: target.userId, reason: input.reason,
      before: { level: target.level, permissions: target.permissions, status: target.status },
      after: { level: newLevel, permissions: newPerms, status: input.status ?? target.status }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/** Used by `npm run seed:super-admin`. Creates the first super admin; returns the code to set the password. */
export async function seedSuperAdmin(emailRaw: string) {
  const email = emailSchema.parse(emailRaw);
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email));
  if (existing.length) return { created: false as const };
  const created = await db.transaction(async (tx) => {
    const r = await insertAdmin({ displayName: 'Super admin', email, level: 'super_admin', permissions: [] }, null, tx);
    await recordAudit(tx, { adminUserId: null, action: 'admin.seed_super_admin', targetType: 'user', targetId: r.userId, after: { email, level: 'super_admin' } });
    return r;
  });
  return { created: true as const, setPasswordCode: created.token };
}
