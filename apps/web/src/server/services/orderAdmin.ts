// server/services/orderAdmin.ts
// Admin side of orders (permission orders.manage): look at any order, work the RESOLUTION QUEUE (RF-21), and settle one.
// A paid order that cannot finish normally ends one of two ways: FINISH (the vendor is paid, their money is released)
// or REFUND (the buyer is owed the money back, recorded by services/refunds.ts and paid by hand).
import { and, asc, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { db } from '@/server/db';
import {
  complaints, ledgerAccounts, ledgerEntries, ledgerJournals, orderEvents, orderItems, orders, payments, profiles, ratings, refundRecords, stores, users,
} from '@/server/db/schema';
import { Conflict, Forbidden, NotFound } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { completeOrder } from './orders';
import { recordRefund } from './refunds';

const ALL_STATUSES = ['pending_payment', 'paid', 'fulfilled', 'completed', 'expired', 'cancelled', 'disputed', 'refund_pending', 'refunded', 'paid_needs_review'] as const;

export const orderListQuery = z.object({
  status: z.enum(ALL_STATUSES).optional(),
  search: z.string().trim().max(100).optional(),   // order id (start of it), or the buyer's email
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict();

export const resolveInput = z.object({
  decision: z.enum(['finish', 'refund']),
  reason: z.string().trim().min(10, 'Please give a reason of at least 10 characters.').max(300),
  amountMinor: z.number().int().positive().optional(),   // refund only; default is everything not yet refunded
}).strict();

const needs = (a: AdminUser) => {
  if (a.adminLevel !== 'super_admin' && !a.permissions.includes('orders.manage')) throw Forbidden('You need the orders.manage permission.');
};

const buyerU = alias(users, 'buyer_u');
const buyerP = alias(profiles, 'buyer_p');
const vendorU = alias(users, 'vendor_u');
const vendorP = alias(profiles, 'vendor_p');

const baseSelect = () => db.select({
  id: orders.id, status: orders.status, totalMinor: orders.totalMinor, createdAt: orders.createdAt, paidAt: orders.paidAt,
  buyerId: buyerU.id, buyerName: buyerP.displayName, buyerEmail: buyerU.email,
  storeId: stores.id, storeName: stores.name, vendorUserId: vendorU.id, vendorStatus: vendorU.status,
}).from(orders)
  .innerJoin(buyerU, eq(buyerU.id, orders.buyerUserId))
  .innerJoin(buyerP, and(eq(buyerP.userId, buyerU.id), eq(buyerP.role, 'buyer')))
  .innerJoin(stores, eq(stores.id, orders.storeId))
  .innerJoin(vendorP, eq(vendorP.id, stores.vendorProfileId))
  .innerJoin(vendorU, eq(vendorU.id, vendorP.userId));

export async function listOrdersAdmin(admin: AdminUser, raw: unknown) {
  needs(admin);
  const q = orderListQuery.parse(raw);
  const term = q.search ? q.search.replace(/[%_]/g, '') : null;
  const rows = await baseSelect().where(and(
    q.status ? eq(orders.status, q.status) : undefined,
    q.before ? lt(orders.createdAt, new Date(q.before)) : undefined,
    term ? or(sql`${orders.id}::text ilike ${`${term}%`}`, ilike(buyerU.email, `%${term}%`)) : undefined,
  )).orderBy(desc(orders.createdAt)).limit(q.limit);
  return { items: rows, next: rows.length === q.limit ? rows[rows.length - 1].createdAt.toISOString() : null };
}

/**
 * Orders that need an admin decision (RF-21):
 *  - disputed by the buyer
 *  - paid but the order could not be accepted (late payment, flagged by the payment check)
 *  - paid or handed over, but the vendor's account is no longer active (suspended, blocked, deactivated)
 */
export async function resolutionQueue(admin: AdminUser) {
  needs(admin);
  const rows = await baseSelect().where(or(
    inArray(orders.status, ['disputed', 'paid_needs_review']),
    and(inArray(orders.status, ['paid', 'fulfilled']), sql`${vendorU.status} <> 'active'`),
  )).orderBy(asc(orders.paidAt)).limit(200);
  return rows.map((r) => ({
    ...r,
    why: r.status === 'disputed' ? 'The buyer opened a dispute' : r.status === 'paid_needs_review' ? 'Paid, but needs a decision'
      : `The vendor account is ${r.vendorStatus}: finish the order or refund the buyer`,
  }));
}

export async function orderDetailAdmin(admin: AdminUser, idRaw: string) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const [head] = await baseSelect().where(eq(orders.id, id));
  if (!head) throw NotFound('Order not found.');
  const [o] = await db.select().from(orders).where(eq(orders.id, id));
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, id));
  const timeline = await db.select().from(orderEvents).where(eq(orderEvents.orderId, id)).orderBy(asc(orderEvents.createdAt));
  const pays = await db.select({
    id: payments.id, status: payments.status, amountMinor: payments.amountMinor, receivedMinor: payments.receivedMinor, monimeFeeMinor: payments.monimeFeeMinor, createdAt: payments.createdAt, confirmedAt: payments.confirmedAt,
  }).from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.createdAt));
  const refunds = await db.select().from(refundRecords).where(eq(refundRecords.orderId, id)).orderBy(asc(refundRecords.createdAt));
  const journals = await db.select({ id: ledgerJournals.id, seq: ledgerJournals.seq, kind: ledgerJournals.kind, memo: ledgerJournals.memo, createdAt: ledgerJournals.createdAt })
    .from(ledgerJournals).where(eq(ledgerJournals.orderId, id)).orderBy(asc(ledgerJournals.seq));
  const entries = journals.length ? await db.select({ journalId: ledgerEntries.journalId, account: ledgerAccounts.kind, amountMinor: ledgerEntries.amountMinor })
    .from(ledgerEntries).innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId)).where(inArray(ledgerEntries.journalId, journals.map((j) => j.id))) : [];
  const [complaint] = await db.select().from(complaints).where(eq(complaints.orderId, id));
  const [rating] = await db.select({ stars: ratings.stars, comment: ratings.comment, removedAt: ratings.removedAt }).from(ratings).where(eq(ratings.orderId, id));
  const refunded = refunds.reduce((a, r) => a + r.amountMinor, 0);
  return {
    ...head,
    money: {
      subtotalMinor: o.subtotalMinor, discountMinor: o.discountMinor, deliveryFeeMinor: o.deliveryFeeMinor, totalMinor: o.totalMinor, platformFeeMinor: o.platformFeeMinor,
      vendorGrossMinor: o.vendorGrossMinor, monimeFeeMinor: o.monimeFeeMinor, vendorNetMinor: o.vendorNetMinor, refundedMinor: refunded, refundableMinor: o.totalMinor - refunded,
    },
    fulfilment: { method: o.fulfilmentMethod, note: o.fulfilmentNote, deliveryAddress: o.deliveryAddress },
    items, timeline, payments: pays, refunds, complaint: complaint ?? null, rating: rating ?? null,
    ledger: journals.map((j) => ({ ...j, entries: entries.filter((e) => e.journalId === j.id).map((e) => ({ account: e.account, amountMinor: e.amountMinor })) })),
  };
}

/** Settle an order that needs a decision. Needs a reason; audited. */
export async function resolveOrder(admin: AdminUser, idRaw: string, raw: unknown, meta: ReqMeta) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const input = resolveInput.parse(raw);

  if (input.decision === 'refund') {
    const [o] = await db.select().from(orders).where(eq(orders.id, id));
    if (!o) throw NotFound('Order not found.');
    const [r] = await db.select({ s: sql<string>`coalesce(sum(${refundRecords.amountMinor}), 0)::text` }).from(refundRecords).where(eq(refundRecords.orderId, id));
    const amount = input.amountMinor ?? o.totalMinor - Number(r.s);
    if (amount <= 0) throw Conflict('NOTHING_TO_REFUND', 'This order has already been refunded in full.');
    await recordRefund(admin, id, { amountMinor: amount, reason: input.reason }, meta); // audits and books it
  } else {
    await db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, id)).for('update');
      if (!o) throw NotFound('Order not found.');
      if (!['paid', 'fulfilled', 'disputed', 'paid_needs_review'].includes(o.status)) throw Conflict('NOT_FINISHABLE', 'Only a paid order can be finished.');
      if (o.vendorNetMinor === null) throw Conflict('NOT_SETTLED', 'This order has no recorded payment, so it cannot be finished.');
      await completeOrder(tx, o, admin.id, `finished by an admin: ${input.reason}`.slice(0, 200)); // releases the vendor's money
      await recordAudit(tx, {
        adminUserId: admin.id, action: 'order.resolve_finish', targetType: 'order', targetId: id, reason: input.reason,
        before: { status: o.status }, after: { status: 'completed', vendorNetMinor: o.vendorNetMinor }, ip: meta.ip, userAgent: meta.userAgent,
      });
    });
  }
  return orderDetailAdmin(admin, id);
}
