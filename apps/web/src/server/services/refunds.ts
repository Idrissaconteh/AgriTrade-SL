// server/services/refunds.ts
// Refunds are manual (the Monime docs list no refund call). An admin RECORDS the refund: the ledger takes the vendor's
// share back at once and the buyer is owed the money. The admin then pays the buyer by hand (Monime dashboard) and marks
// the refund PAID with the reference. Every step is audited in the same transaction. Design: content/commerce/internal-ledger.md
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { orders, refundRecords } from '@/server/db/schema';
import { Conflict, Invalid, NotFound } from '@/server/lib/errors';
import { refundShares } from '@/server/lib/fees';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { postRefund, postRefundPaid } from './ledger';
import { notify } from './notifications';
import { transition } from './orders';

export const refundInput = z.object({
  amountMinor: z.number().int().positive(),
  reason: z.string().trim().min(5).max(300),
}).strict();

export const refundPaidInput = z.object({ reference: z.string().trim().min(3).max(120) }).strict();

const REFUNDABLE = ['paid', 'fulfilled', 'completed', 'disputed', 'refund_pending', 'paid_needs_review'];

/** Record that the buyer is owed `amountMinor` back (full or part). The vendor's share leaves their balance now. */
export async function recordRefund(admin: AdminUser, orderIdRaw: string, raw: unknown, meta: ReqMeta) {
  const input = refundInput.parse(raw);
  const orderId = idSchema.parse(orderIdRaw);
  return db.transaction(async (tx) => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw NotFound('Order not found.');
    if (!REFUNDABLE.includes(order.status)) throw Conflict('NOT_REFUNDABLE', 'Only a paid order can be refunded.');
    if (order.vendorNetMinor === null) throw Conflict('NOT_SETTLED', 'This order has no recorded payment, so there is nothing to refund here.');

    const [already] = await tx.select({ s: sql<string>`coalesce(sum(${refundRecords.amountMinor}), 0)::text` }).from(refundRecords).where(eq(refundRecords.orderId, order.id));
    const refunded = Number(already.s);
    if (refunded + input.amountMinor > order.totalMinor) {
      throw Invalid(`At most SLE ${((order.totalMinor - refunded) / 100).toFixed(2)} can still be refunded on this order.`);
    }

    const shares = refundShares({ refund: input.amountMinor, paid: order.totalMinor, vendorNet: order.vendorNetMinor, platformFee: order.platformFeeMinor });
    const [refund] = await tx.insert(refundRecords).values({ orderId: order.id, amountMinor: input.amountMinor, reason: input.reason, recordedByAdminId: admin.id }).returning();
    await postRefund(tx, {
      order, refundId: refund.id, amountMinor: input.amountMinor, vendorShare: shares.vendor, feeShare: shares.fee, loss: shares.loss,
      fromAvailable: order.completedAt !== null, adminUserId: admin.id, reason: input.reason,
    });
    const full = refunded + input.amountMinor === order.totalMinor;
    if (full && order.status !== 'refund_pending') await transition(tx, order, 'refund_pending', admin.id, {}, `refund recorded: ${input.reason}`.slice(0, 200));
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'order.refund_record', targetType: 'order', targetId: order.id, reason: input.reason,
      after: { refundId: refund.id, amountMinor: input.amountMinor, vendorShareMinor: shares.vendor, platformFeeShareMinor: shares.fee, platformLossMinor: shares.loss, full },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    await notify(tx, order.buyerUserId, 'refund_recorded', { orderId: order.id, amountMinor: input.amountMinor });
    return { refund: { id: refund.id, orderId: order.id, amountMinor: refund.amountMinor, status: refund.status, reason: refund.reason }, shares, full };
  });
}

/** The admin has paid the buyer by hand: book the cash going out. */
export async function markRefundPaid(admin: AdminUser, refundIdRaw: string, raw: unknown, meta: ReqMeta) {
  const input = refundPaidInput.parse(raw);
  const refundId = idSchema.parse(refundIdRaw);
  return db.transaction(async (tx) => {
    const [r] = await tx.select().from(refundRecords).where(eq(refundRecords.id, refundId)).for('update');
    if (!r) throw NotFound('Refund not found.');
    if (r.status === 'paid') throw Conflict('ALREADY_PAID', 'This refund is already marked as paid.');
    const [order] = await tx.select().from(orders).where(eq(orders.id, r.orderId)).for('update');
    const [paid] = await tx.update(refundRecords).set({ status: 'paid', paidAt: now(), paidReference: input.reference, paidByAdminId: admin.id })
      .where(and(eq(refundRecords.id, r.id), eq(refundRecords.status, 'owed'))).returning();
    await postRefundPaid(tx, { orderId: order.id, storeId: order.storeId, refundId: r.id, amountMinor: r.amountMinor, adminUserId: admin.id, reference: input.reference });
    const all = await tx.select({ amount: refundRecords.amountMinor, status: refundRecords.status }).from(refundRecords).where(eq(refundRecords.orderId, order.id));
    const everythingPaid = all.every((x) => x.status === 'paid') && all.reduce((a, x) => a + x.amount, 0) === order.totalMinor;
    if (everythingPaid && order.status === 'refund_pending') await transition(tx, order, 'refunded', admin.id, {}, 'refund paid');
    await recordAudit(tx, { adminUserId: admin.id, action: 'order.refund_paid', targetType: 'order', targetId: order.id, reason: input.reference, after: { refundId: r.id, amountMinor: r.amountMinor }, ip: meta.ip, userAgent: meta.userAgent });
    await notify(tx, order.buyerUserId, 'refund_paid', { orderId: order.id, amountMinor: r.amountMinor });
    return { refund: { id: paid.id, orderId: order.id, amountMinor: paid.amountMinor, status: paid.status, paidReference: paid.paidReference }, orderRefunded: everythingPaid };
  });
}

export async function listRefunds(status?: 'owed' | 'paid') {
  return db.select().from(refundRecords).where(status ? eq(refundRecords.status, status) : inArray(refundRecords.status, ['owed', 'paid'])).orderBy(sql`${refundRecords.createdAt} desc`).limit(100);
}
