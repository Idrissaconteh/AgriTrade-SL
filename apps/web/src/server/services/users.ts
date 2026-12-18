// server/services/users.ts
// Admin side of accounts: find people, and suspend, block, deactivate or reactivate them (permission users.manage).
// Rules and effects: agritrade-context/context/content/admin/admin-powers-and-audit.md ("User states" and "What happens to a vendor's live business").
// Every change needs a reason of at least 10 characters and writes an audit row in the same transaction (RF-34).
import { and, desc, eq, ilike, inArray, lt, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { adminAuditLog, orders, profiles, stores, users, vendorProfiles } from '@/server/db/schema';
import { Conflict, Forbidden, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import type { ReqMeta } from '@/server/lib/http';
import type { AdminUser } from '@/server/auth/types';
import { hideStoresOf, restoreStoresOf } from './accountState';
import { recordAudit } from './audit';
import { revokeAllSessions } from './auth';
import { notify } from './notifications';
import { closeUnpaid } from './orders';

const STATUSES = ['active', 'suspended', 'blocked', 'deactivated'] as const;

export const userListQuery = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(['buyer', 'vendor']).optional(),
  status: z.enum(STATUSES).optional(),
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict();

export const userStatusInput = z.object({
  status: z.enum(STATUSES),
  reason: z.string().trim().min(10, 'Please give a reason of at least 10 characters.').max(300),
  until: z.string().datetime().optional(),   // only for a temporary suspension
}).strict();

function needs(admin: AdminUser) {
  if (admin.adminLevel !== 'super_admin' && !admin.permissions.includes('users.manage')) throw Forbidden('You need the users.manage permission.');
}

/** Buyers and vendors only. Admins are managed under Admins, never here. */
export async function listUsers(admin: AdminUser, raw: unknown) {
  needs(admin);
  const q = userListQuery.parse(raw);
  const term = q.search ? `%${q.search.replace(/[%_]/g, '')}%` : null;
  const rows = await db.selectDistinct({ id: users.id, email: users.email, phone: users.phone, status: users.status, suspendedUntil: users.suspendedUntil, createdAt: users.createdAt, lastLoginAt: users.lastLoginAt })
    .from(users).innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(
      inArray(profiles.role, q.role ? [q.role] : ['buyer', 'vendor']),
      q.status ? eq(users.status, q.status) : undefined,
      q.before ? lt(users.createdAt, new Date(q.before)) : undefined,
      term ? or(ilike(users.email, term), ilike(users.phone, term), ilike(profiles.displayName, term)) : undefined,
    ))
    .orderBy(desc(users.createdAt)).limit(q.limit);
  if (!rows.length) return { items: [], next: null };
  const ids = rows.map((r) => r.id);
  const ps = await db.select({ userId: profiles.userId, role: profiles.role, name: profiles.displayName }).from(profiles).where(and(inArray(profiles.userId, ids), inArray(profiles.role, ['buyer', 'vendor'])));
  const st = await db.select({ userId: profiles.userId, storeId: stores.id, storeName: stores.name, storeStatus: stores.status })
    .from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(inArray(profiles.userId, ids));
  const items = rows.map((r) => ({
    ...r, roles: ps.filter((p) => p.userId === r.id).map((p) => p.role), displayName: ps.find((p) => p.userId === r.id)?.name ?? '',
    store: st.find((s) => s.userId === r.id) ?? null,
  }));
  return { items, next: items.length === q.limit ? items[items.length - 1].createdAt.toISOString() : null };
}

export async function userDetail(admin: AdminUser, idRaw: string) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const [u] = await db.select().from(users).where(eq(users.id, id));
  if (!u) throw NotFound('User not found.');
  const ps = await db.select().from(profiles).where(eq(profiles.userId, id));
  if (ps.some((p) => p.role === 'admin')) throw NotFound('User not found.'); // admins are managed under Admins
  const [vp] = await db.select({ reviewStatus: vendorProfiles.reviewStatus, ninLast3: vendorProfiles.ninLast3 }).from(vendorProfiles).innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).where(eq(profiles.userId, id));
  const store = (await db.select({ id: stores.id, name: stores.name, status: stores.status, verified: stores.verified }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(profiles.userId, id)))[0] ?? null;
  const [asBuyer] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.buyerUserId, id));
  const [asVendor] = store ? await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(eq(orders.storeId, store.id)) : [{ n: 0 }];
  const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(
    inArray(orders.status, ['pending_payment', 'paid', 'fulfilled', 'disputed', 'refund_pending', 'paid_needs_review']),
    store ? or(eq(orders.buyerUserId, id), eq(orders.storeId, store.id)) : eq(orders.buyerUserId, id)));
  const history = await db.select({ action: adminAuditLog.action, reason: adminAuditLog.reason, at: adminAuditLog.createdAt, adminUserId: adminAuditLog.adminUserId, after: adminAuditLog.after })
    .from(adminAuditLog).where(and(eq(adminAuditLog.targetType, 'user'), eq(adminAuditLog.targetId, id))).orderBy(desc(adminAuditLog.createdAt)).limit(20);
  return {
    id: u.id, email: u.email, phone: u.phone, status: u.status, statusReason: u.statusReason, suspendedUntil: u.suspendedUntil, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt,
    roles: ps.map((p) => p.role), displayName: ps[0]?.displayName ?? '', vendor: vp ? { ...vp } : null, store,
    orders: { asBuyer: asBuyer.n, asVendor: asVendor.n, open: open.n }, history,
  };
}

/** Suspend, block, deactivate or reactivate. Returns what changed and what it affected. */
export async function setUserStatus(admin: AdminUser, idRaw: string, raw: unknown, meta: ReqMeta) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const input = userStatusInput.parse(raw);
  if (id === admin.id) throw Forbidden('You cannot change your own account here.');
  if (input.until && input.status !== 'suspended') throw Conflict('UNTIL_ONLY_FOR_SUSPENSION', 'An end date only makes sense for a temporary suspension.');
  const until = input.until ? new Date(input.until) : null;
  if (until && (until <= now() || until > addDays(now(), 366))) throw Conflict('BAD_END_DATE', 'The end date must be in the future and within a year.');

  return db.transaction(async (tx) => {
    const [target] = await tx.select().from(users).where(eq(users.id, id)).for('update');
    if (!target) throw NotFound('User not found.');
    const ps = await tx.select({ role: profiles.role }).from(profiles).where(eq(profiles.userId, id));
    if (ps.some((p) => p.role === 'admin')) throw Forbidden('Admins are managed under Admins.');
    if (target.status === input.status && (input.status !== 'suspended' || (target.suspendedUntil?.getTime() ?? 0) === (until?.getTime() ?? 0))) {
      throw Conflict('NO_CHANGE', 'The account already has this status.');
    }

    const leaving = input.status !== 'active';
    await tx.update(users).set({
      status: input.status, statusReason: leaving ? input.reason : null, suspendedUntil: input.status === 'suspended' ? until : null, updatedAt: now(),
    }).where(eq(users.id, id));

    const effects = { sessionsRevoked: false, storesHidden: 0, storesRestored: 0, unpaidOrdersClosed: 0 };
    if (leaving) {
      await revokeAllSessions(id, tx);
      effects.sessionsRevoked = true;
      effects.storesHidden = await hideStoresOf(tx, id);
      // unpaid orders on either side are closed so no stock stays locked; paid orders wait in the resolution queue
      const mine = await tx.select({ storeId: stores.id }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(profiles.userId, id));
      const unpaid = await tx.select().from(orders).where(and(
        eq(orders.status, 'pending_payment'),
        mine.length ? or(eq(orders.buyerUserId, id), inArray(orders.storeId, mine.map((m) => m.storeId))) : eq(orders.buyerUserId, id)));
      for (const o of unpaid) { await closeUnpaid(tx, o, 'cancelled', admin.id, `account ${input.status}`); effects.unpaidOrdersClosed++; }
    } else {
      effects.storesRestored = await restoreStoresOf(tx, id);
    }

    const action = { suspended: 'user.suspend', blocked: 'user.block', deactivated: 'user.deactivate', active: 'user.reactivate' }[input.status];
    await recordAudit(tx, {
      adminUserId: admin.id, action, targetType: 'user', targetId: id, reason: input.reason,
      before: { status: target.status, suspendedUntil: target.suspendedUntil }, after: { status: input.status, suspendedUntil: until, effects },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    await notify(tx, id, 'account_status_changed', { status: input.status }); // a short, safe message: no reason text is shown to the user
    return { id, status: input.status, suspendedUntil: input.status === 'suspended' ? until : null, effects };
  });
}

/** Job `reactivate-suspended`: a temporary suspension that has ended returns the account and the store. */
export async function reactivateEndedSuspensions(limit: number): Promise<number> {
  const due = await db.select({ id: users.id }).from(users).where(and(eq(users.status, 'suspended'), lte(users.suspendedUntil, now()))).limit(limit);
  let n = 0;
  for (const u of due) {
    const done = await db.transaction(async (tx) => {
      const [row] = await tx.update(users).set({ status: 'active', suspendedUntil: null, statusReason: null, updatedAt: now() })
        .where(and(eq(users.id, u.id), eq(users.status, 'suspended'), lte(users.suspendedUntil, now()))).returning({ id: users.id });
      if (!row) return false;
      const restored = await restoreStoresOf(tx, u.id);
      await recordAudit(tx, { adminUserId: null, action: 'user.auto_reactivate', targetType: 'user', targetId: u.id, reason: 'suspension ended', after: { status: 'active', storesRestored: restored } });
      return true;
    });
    if (done) n++;
  }
  return n;
}
