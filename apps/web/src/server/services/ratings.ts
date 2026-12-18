// server/services/ratings.ts
// Store ratings (1 to 5 stars) and "not as fresh as said" complaints.
// Rules (content/feed-workflow/04): rating only after a COMPLETED order, one per order, never your own store (RF-03),
// editable for 7 days, the vendor can reply once, admins can remove abuse (RF-37). Only UPHELD complaints count.
import { and, desc, eq, isNull, lt } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { complaints, orders, profiles, ratingReplies, ratings, stores, vendorStats } from '@/server/db/schema';
import { RATINGS } from '@/server/feed/config';
import { Conflict, Forbidden, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema, reasonSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { notify } from './notifications';
import { recomputeStats } from './vendorStats';
import { track } from './usage';

export const ratingInput = z.object({
  stars: z.number().int().min(1).max(5),
  comment: z.string().trim().max(RATINGS.commentMax).optional(),
}).strict();
export const ratingPatch = z.object({
  stars: z.number().int().min(1).max(5).optional(),
  comment: z.string().trim().max(RATINGS.commentMax).nullable().optional(),
}).strict();
export const replyInput = z.object({ text: z.string().trim().min(1).max(500) }).strict();
export const complaintInput = z.object({ note: z.string().trim().max(500).optional() }).strict();
export const decideInput = z.object({ decision: z.enum(['upheld', 'dismissed']), note: z.string().trim().max(500).optional() }).strict();

async function storeOwnerUserId(storeId: string): Promise<string> {
  const [r] = await db.select({ userId: profiles.userId }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(stores.id, storeId));
  return r.userId;
}

/* ---------- ratings ---------- */
export async function rateOrder(user: AuthUser, orderId: string, raw: unknown) {
  const input = ratingInput.parse(raw);
  const [order] = await db.select().from(orders).where(eq(orders.id, idSchema.parse(orderId)));
  if (!order || order.buyerUserId !== user.id) throw NotFound('Order not found.');
  if (order.status !== 'completed') throw Conflict('NOT_COMPLETED', 'You can rate a store after the order is completed.');
  if ((await storeOwnerUserId(order.storeId)) === user.id) throw Forbidden('You cannot rate your own store.');
  const [dup] = await db.select({ id: ratings.id }).from(ratings).where(eq(ratings.orderId, order.id));
  if (dup) throw Conflict('ALREADY_RATED', 'You already rated this order.');
  await assertRate('rating', { identifier: user.id, maxPerIdentifier: RATINGS.maxWritesPerDay, windowMinutes: 24 * 60 });
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(ratings).values({ orderId: order.id, storeId: order.storeId, buyerUserId: user.id, stars: input.stars, comment: input.comment ?? null }).returning();
      await recomputeStats(tx, order.storeId);
      await notify(tx, await storeOwnerUserId(order.storeId), 'rating_received', { ratingId: row.id, stars: input.stars });
      await recordAttempt('rating', { identifier: user.id, success: true }, tx);
      void track({ id: user.id, role: 'buyer' }, 'store_rated', { stars: input.stars });
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('ALREADY_RATED', 'You already rated this order.');
    throw e;
  }
}

export async function updateRating(user: AuthUser, ratingId: string, raw: unknown) {
  const patch = ratingPatch.parse(raw);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(ratings).where(and(eq(ratings.id, idSchema.parse(ratingId)), eq(ratings.buyerUserId, user.id))).for('update');
    if (!r || r.removedAt) throw NotFound('Rating not found.');
    if (now() > addDays(r.createdAt, RATINGS.editDays)) throw Conflict('RATING_LOCKED', `A rating can be changed for ${RATINGS.editDays} days.`);
    const [after] = await tx.update(ratings).set({
      stars: patch.stars ?? r.stars, comment: patch.comment === undefined ? r.comment : patch.comment, updatedAt: now(),
    }).where(eq(ratings.id, r.id)).returning();
    await recomputeStats(tx, r.storeId);
    return after;
  });
}

/** The vendor may answer a rating once. */
export async function replyOnce(user: AuthUser, ratingId: string, raw: unknown) {
  const { text } = replyInput.parse(raw);
  const [r] = await db.select({ id: ratings.id, storeId: ratings.storeId, removedAt: ratings.removedAt, owner: profiles.userId })
    .from(ratings).innerJoin(stores, eq(stores.id, ratings.storeId)).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId))
    .where(eq(ratings.id, idSchema.parse(ratingId)));
  if (!r || r.owner !== user.id || r.removedAt) throw NotFound('Rating not found.');
  try {
    const [row] = await db.insert(ratingReplies).values({ ratingId: r.id, storeId: r.storeId, text }).returning();
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('ALREADY_REPLIED', 'You already replied to this rating.');
    throw e;
  }
}

/** Admin removes an abusive rating (reason logged). Statistics are recomputed. */
export async function removeRating(admin: AdminUser, ratingId: string, reasonRaw: unknown, meta: ReqMeta) {
  const reason = reasonSchema.parse(reasonRaw);
  await db.transaction(async (tx) => {
    const [r] = await tx.select().from(ratings).where(eq(ratings.id, idSchema.parse(ratingId))).for('update');
    if (!r) throw NotFound('Rating not found.');
    if (r.removedAt) throw Conflict('ALREADY_REMOVED', 'This rating was already removed.');
    await tx.update(ratings).set({ removedAt: now(), removedByAdminId: admin.id, removalReason: reason }).where(eq(ratings.id, r.id));
    await recomputeStats(tx, r.storeId);
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'rating.remove', targetType: 'rating', targetId: r.id, reason,
      before: { stars: r.stars, storeId: r.storeId }, after: { removed: true }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/** Public list for a store page: newest first, display name only (never phone or email), with the vendor reply. */
export async function listStoreRatings(storeId: string, opts: { before?: string; limit?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 50);
  const rows = await db.select({
    id: ratings.id, stars: ratings.stars, comment: ratings.comment, createdAt: ratings.createdAt, buyerName: profiles.displayName,
    replyText: ratingReplies.text, replyAt: ratingReplies.createdAt,
  }).from(ratings)
    .innerJoin(profiles, and(eq(profiles.userId, ratings.buyerUserId), eq(profiles.role, 'buyer')))
    .leftJoin(ratingReplies, eq(ratingReplies.ratingId, ratings.id))
    .where(and(eq(ratings.storeId, idSchema.parse(storeId)), isNull(ratings.removedAt), opts.before ? lt(ratings.createdAt, new Date(opts.before)) : undefined))
    .orderBy(desc(ratings.createdAt)).limit(limit);
  return {
    items: rows.map((r) => ({
      id: r.id, stars: r.stars, comment: r.comment, createdAt: r.createdAt, buyerName: r.buyerName,
      reply: r.replyText ? { text: r.replyText, at: r.replyAt } : null,
    })),
    next: rows.length === limit ? rows[rows.length - 1].createdAt.toISOString() : null,
  };
}

/** Stores flagged for a sudden burst of 5 star ratings from new accounts (admin review). */
export async function flaggedStores() {
  return db.select({ storeId: vendorStats.storeId, name: stores.name, ratingCount: vendorStats.ratingCount, avgRating: vendorStats.avgRating })
    .from(vendorStats).innerJoin(stores, eq(stores.id, vendorStats.storeId)).where(eq(vendorStats.burstFlag, true));
}

/* ---------- "not as fresh as said" ---------- */
export async function fileComplaint(user: AuthUser, orderId: string, raw: unknown) {
  const input = complaintInput.parse(raw);
  const [order] = await db.select().from(orders).where(eq(orders.id, idSchema.parse(orderId)));
  if (!order || order.buyerUserId !== user.id) throw NotFound('Order not found.');
  if (!['fulfilled', 'completed', 'disputed'].includes(order.status)) throw Conflict('NOT_HANDED_OVER', 'You can report this after the order was handed over.');
  try {
    const [row] = await db.insert(complaints).values({ orderId: order.id, storeId: order.storeId, buyerUserId: user.id, note: input.note ?? null }).returning();
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('ALREADY_REPORTED', 'You already sent a report for this order.');
    throw e;
  }
}

export async function listComplaints(status: 'open' | 'upheld' | 'dismissed' = 'open') {
  return db.select({
    id: complaints.id, orderId: complaints.orderId, storeId: complaints.storeId, storeName: stores.name, note: complaints.note,
    status: complaints.status, createdAt: complaints.createdAt, decisionNote: complaints.decisionNote,
  }).from(complaints).innerJoin(stores, eq(stores.id, complaints.storeId)).where(eq(complaints.status, status)).orderBy(desc(complaints.createdAt)).limit(100);
}

/** Complaints never punish by themselves. Only an admin deciding "upheld" lowers ranking and blocks Top Seller. */
export async function decideComplaint(admin: AdminUser, complaintId: string, raw: unknown, meta: ReqMeta) {
  const input = decideInput.parse(raw);
  await db.transaction(async (tx) => {
    const [c] = await tx.select().from(complaints).where(eq(complaints.id, idSchema.parse(complaintId))).for('update');
    if (!c) throw NotFound('Complaint not found.');
    if (c.status !== 'open') throw Conflict('ALREADY_DECIDED', 'This report was already decided.');
    await tx.update(complaints).set({ status: input.decision, adminUserId: admin.id, decisionNote: input.note ?? null, decidedAt: now() }).where(eq(complaints.id, c.id));
    await recomputeStats(tx, c.storeId);
    if (input.decision === 'upheld') await notify(tx, await storeOwnerUserId(c.storeId), 'complaint_upheld', { orderId: c.orderId });
    await notify(tx, c.buyerUserId, `your_complaint_${input.decision}`, { orderId: c.orderId });
    await recordAudit(tx, {
      adminUserId: admin.id, action: `complaint.${input.decision}`, targetType: 'complaint', targetId: c.id, reason: input.note ?? null,
      before: { status: 'open' }, after: { status: input.decision }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

