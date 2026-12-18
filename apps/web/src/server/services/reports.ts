// server/services/reports.ts
// Reports (RF-42) and buyer blocks. Buyers report a listing, a vendor or a rating; vendors report a buyer they traded with.
// Reports go to a queue; admins action or dismiss them. Reporters who are always dismissed get rate limited.
import { and, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { buyerBlocks, listings, orders, profiles, ratings, reports, stores, vendorProfiles } from '@/server/db/schema';
import { RATINGS } from '@/server/feed/config';
import { Conflict, Forbidden, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { track } from './usage';

export const reportInput = z.object({
  targetType: z.enum(['listing', 'vendor', 'rating', 'buyer']),
  targetId: idSchema,
  reason: z.enum(['fake', 'unsafe', 'not_fresh', 'abusive', 'other']),
  note: z.string().trim().max(500).optional(),
}).strict();
export const resolveInput = z.object({ status: z.enum(['actioned', 'dismissed']), note: z.string().trim().max(500).optional() }).strict();

async function ownStoreId(userId: string): Promise<string | null> {
  const [r] = await db.select({ id: stores.id }).from(stores).innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).where(eq(profiles.userId, userId));
  return r?.id ?? null;
}

export async function createReport(user: AuthUser, raw: unknown) {
  const input = reportInput.parse(raw);

  // a reporter whose reports are mostly dismissed gets a much lower daily limit
  const [dismissed] = await db.select({ n: sql<number>`count(*)::int` }).from(reports)
    .where(and(eq(reports.reporterUserId, user.id), eq(reports.status, 'dismissed'), sql`${reports.handledAt} > ${addDays(now(), -RATINGS.reports.dismissedWindowDays)}`));
  const perDay = dismissed.n >= RATINGS.reports.strictAfterDismissed ? RATINGS.reports.strictPerDay : RATINGS.reports.perDay;
  await assertRate('report', { identifier: user.id, maxPerIdentifier: perDay, windowMinutes: 24 * 60 });

  const mine = await ownStoreId(user.id);
  if (input.targetType === 'listing') {
    const [l] = await db.select({ storeId: listings.storeId }).from(listings).where(eq(listings.id, input.targetId));
    if (!l) throw NotFound('Listing not found.');
    if (l.storeId === mine) throw Forbidden('You cannot report your own listing.');
  } else if (input.targetType === 'vendor') {
    const [s] = await db.select({ id: stores.id }).from(stores).where(eq(stores.id, input.targetId));
    if (!s) throw NotFound('Store not found.');
    if (s.id === mine) throw Forbidden('You cannot report your own store.');
  } else if (input.targetType === 'rating') {
    const [r] = await db.select({ id: ratings.id, buyer: ratings.buyerUserId }).from(ratings).where(eq(ratings.id, input.targetId));
    if (!r) throw NotFound('Rating not found.');
    if (r.buyer === user.id) throw Forbidden('You cannot report your own rating.');
  } else {
    // vendors can report a buyer they actually traded with
    if (!mine) throw Forbidden('Only vendors can report a buyer.');
    const [o] = await db.select({ id: orders.id }).from(orders).where(and(eq(orders.storeId, mine), eq(orders.buyerUserId, input.targetId))).limit(1);
    if (!o) throw NotFound('You have no order with this buyer.');
  }
  try {
    const [row] = await db.insert(reports).values({ reporterUserId: user.id, targetType: input.targetType, targetId: input.targetId, reason: input.reason, note: input.note ?? null }).returning();
    await recordAttempt('report', { identifier: user.id, success: true });
    void track({ id: user.id, role: user.activeRole }, 'report_sent', { targetType: input.targetType });
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('ALREADY_REPORTED', 'You already sent this report.');
    throw e;
  }
}

export async function listReports(status: 'open' | 'actioned' | 'dismissed' = 'open') {
  return db.select().from(reports).where(eq(reports.status, status)).orderBy(desc(reports.createdAt)).limit(100);
}

export async function resolveReport(admin: AdminUser, reportId: string, raw: unknown, meta: ReqMeta) {
  const input = resolveInput.parse(raw);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(reports).where(eq(reports.id, idSchema.parse(reportId))).for('update');
    if (!r) throw NotFound('Report not found.');
    if (r.status !== 'open') throw Conflict('ALREADY_HANDLED', 'This report was already handled.');
    const [after] = await tx.update(reports).set({ status: input.status, handledByAdminId: admin.id, decisionNote: input.note ?? null, handledAt: now() }).where(eq(reports.id, r.id)).returning();
    await recordAudit(tx, {
      adminUserId: admin.id, action: `report.${input.status}`, targetType: 'report', targetId: r.id, reason: input.note ?? null,
      before: { status: 'open', targetType: r.targetType }, after: { status: input.status }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return after;
  });
}

/* ---------- buyer blocks a vendor ---------- */
export async function blockStore(user: AuthUser, storeId: string) {
  const [s] = await db.select({ id: stores.id }).from(stores).where(eq(stores.id, idSchema.parse(storeId)));
  if (!s) throw NotFound('Store not found.');
  if (s.id === (await ownStoreId(user.id))) throw Forbidden('You cannot block your own store.');
  await db.insert(buyerBlocks).values({ buyerUserId: user.id, storeId: s.id }).onConflictDoNothing();
}

export async function unblockStore(user: AuthUser, storeId: string) {
  await db.delete(buyerBlocks).where(and(eq(buyerBlocks.buyerUserId, user.id), eq(buyerBlocks.storeId, idSchema.parse(storeId))));
}

export async function listBlocks(user: AuthUser) {
  return db.select({ storeId: stores.id, name: stores.name }).from(buyerBlocks).innerJoin(stores, eq(stores.id, buyerBlocks.storeId)).where(eq(buyerBlocks.buyerUserId, user.id));
}
