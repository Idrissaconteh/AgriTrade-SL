// server/services/orders.ts
// Checkout and the order life cycle. One order per vendor, price snapshot, 15 minute stock hold.
// pending_payment -> paid -> fulfilled -> completed; expired / cancelled / disputed on the side.
// "paid" is set ONLY by markOrderPaid, which the payment service calls after asking Monime (B9, no webhook). The app saying "I paid" is never trusted.
// Design: content/commerce/cart-orders-stock-holds.md. Money rule: skills/recipe-money-and-stock.md.
import { and, asc, desc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import {
  cartItems, complaints, locations, orderEvents, orderItems, orders, payments, profiles, ratings, stockHolds, stockMovements, stores, users, vendorProfiles,
} from '@/server/db/schema';
import { Conflict, Forbidden, Invalid, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { addDays, addMinutes, now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';
import { cartItemsForStore, loadPurchasable } from './cart';
import { assertCapacity, recordRedemption, releaseRedemption, validateCode } from './discounts';
import { recordEventFor } from './events';
import { recomputeStats } from './vendorStats';
import { notify } from './notifications';
import { postRelease } from './ledger';
import { platformFeeMinor, vendorGrossMinor } from '@/server/lib/fees';
import { loadPaymentConfig } from '@/server/payments/config';
import { HOLD_MINUTES, JOB_BATCH, releaseHold, reserve } from './stock';
import { track } from './usage';

export const DISPUTE_DAYS = 3;
export const AUTO_COMPLETE_DAYS = 3;
const OPEN_STATUSES = ['pending_payment', 'paid', 'fulfilled', 'disputed', 'refund_pending', 'paid_needs_review'] as const;
/** Contact details are shared only once the order is paid, and only between the two people (RF-09). */
const CONTACT_STATUSES = ['paid', 'fulfilled', 'completed', 'disputed', 'refund_pending'];

export const checkoutInput = z.object({
  storeId: idSchema,
  fulfilmentMethod: z.enum(['pickup', 'delivery']),
  fulfilmentNote: z.string().trim().max(200).optional(),
  // delivery only: where to bring it. The fee is worked out here from the two districts; the app shows it first and sends what it saw.
  deliveryDistrictId: idSchema.optional(),
  deliveryAddress: z.string().trim().min(5, 'Please add an address or landmark so the vendor can find you').max(200).optional(),
  expectedDeliveryFeeMinor: z.number().int().nonnegative().optional(),
  discountCode: z.string().trim().max(30).optional(),
  expectedSubtotalMinor: z.number().int().nonnegative().optional(), // what the buyer saw; a mismatch means a price moved
}).strict();

const keySchema = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/);

type OrderRow = typeof orders.$inferSelect;
type Tx = DbOrTx;

/* ---------- helpers ---------- */
const lineTotal = (priceMinor: number, qty: number, scale: number) => Math.floor((priceMinor * qty + Math.floor(scale / 2)) / scale);

async function logEvent(tx: Tx, orderId: string, from: string | null, to: string, actorUserId: string | null, reason?: string) {
  await tx.insert(orderEvents).values({ orderId, fromStatus: from, toStatus: to, actorUserId, reason: reason ?? null });
}

/** Move an order to a new status only if it is still in the expected one (compare and set), and record the event. */
export async function transition(tx: Tx, order: OrderRow, to: OrderRow['status'], actorUserId: string | null, set: Partial<typeof orders.$inferInsert> = {}, reason?: string) {
  const [row] = await tx.update(orders).set({ ...set, status: to, updatedAt: now() })
    .where(and(eq(orders.id, order.id), eq(orders.status, order.status))).returning();
  if (!row) throw Conflict('ORDER_CHANGED', 'This order was just changed. Please look again.');
  await logEvent(tx, order.id, order.status, to, actorUserId, reason);
  return row;
}

async function releaseOrderHolds(tx: Tx, orderId: string) {
  const holds = await tx.select({ id: stockHolds.id }).from(stockHolds)
    .where(and(eq(stockHolds.orderId, orderId), isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt)));
  for (const h of holds) await releaseHold(tx, h.id);
}

async function storeVendorUser(tx: Tx, storeId: string): Promise<string> {
  const [r] = await tx.select({ userId: profiles.userId }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(stores.id, storeId));
  return r.userId;
}

/** Give the stock and the discount use back and mark the order expired or cancelled. */
export async function closeUnpaid(tx: Tx, order: OrderRow, to: 'expired' | 'cancelled', actorUserId: string | null, reason?: string) {
  await releaseOrderHolds(tx, order.id);
  await releaseRedemption(tx, order.id);
  const updated = await transition(tx, order, to, actorUserId, to === 'cancelled' ? { cancelledAt: now() } : {}, reason);
  if (to === 'expired') await notify(tx, order.buyerUserId, 'order_expired', { orderId: order.id });
  return updated;
}

/** Lazy expiry: an unpaid order past its hold is closed the moment anyone touches it. */
async function expireIfDue(tx: Tx, order: OrderRow): Promise<OrderRow> {
  if (order.status === 'pending_payment' && order.expiresAt && order.expiresAt <= now()) return closeUnpaid(tx, order, 'expired', null, 'hold ran out');
  return order;
}

/* ---------- checkout ---------- */
export async function checkout(user: AuthUser, raw: unknown, keyRaw: string | null) {
  if (!user.roles.includes('buyer')) throw Forbidden('Only buyers can check out.');
  const input = checkoutInput.parse(raw);
  const parsedKey = keySchema.safeParse(keyRaw ?? '');
  if (!parsedKey.success) throw Invalid('Send an Idempotency-Key header (8 to 100 letters, numbers or - _ . :).');
  const key = parsedKey.data;

  const existing = await db.select().from(orders).where(and(eq(orders.buyerUserId, user.id), eq(orders.idempotencyKey, key)));
  if (existing[0]) {
    if (existing[0].storeId !== input.storeId) throw Conflict('IDEMPOTENCY_MISMATCH', 'This key was used for a different order.');
    return orderView(user, existing[0].id); // the same key gives the same order, never a second one
  }

  let orderId: string;
  try {
    orderId = await db.transaction(async (tx) => {
      const [store] = await tx.select({ id: stores.id, districtId: stores.districtId, pickup: stores.offersPickup, delivery: stores.offersDelivery, deliveryFee: stores.deliveryFeeMinor }).from(stores).where(eq(stores.id, input.storeId));
      if (!store) throw NotFound('Store not found.');
      // how the buyer gets it: only what the store offers; delivery needs a district and an address and adds the vendor's own flat fee
      let deliveryFee = 0; let deliveryDistrictId: string | null = null; let deliveryAddress: string | null = null;
      if (input.fulfilmentMethod === 'delivery') {
        if (!store.delivery) throw Conflict('DELIVERY_NOT_OFFERED', 'This store does not deliver. Choose pickup instead.');
        if (!input.deliveryDistrictId || !input.deliveryAddress) throw Invalid('Choose your district and add an address for the delivery.');
        const [dd] = await tx.select({ id: locations.id }).from(locations).where(and(eq(locations.id, input.deliveryDistrictId), eq(locations.type, 'district')));
        if (!dd) throw Invalid('Choose a district from the list.');
        if (store.deliveryFee === null) throw Conflict('DELIVERY_NOT_OFFERED', 'This store does not deliver. Choose pickup instead.'); // cannot happen: the database needs a fee to deliver
        deliveryFee = store.deliveryFee;
        if (input.expectedDeliveryFeeMinor !== undefined && input.expectedDeliveryFeeMinor !== deliveryFee) {
          throw Conflict('DELIVERY_FEE_CHANGED', 'The delivery fee changed since you looked. Please check the total again.');
        }
        deliveryDistrictId = dd.id; deliveryAddress = input.deliveryAddress;
      } else if (!store.pickup) {
        throw Conflict('PICKUP_NOT_OFFERED', 'This store only delivers. Choose delivery instead.');
      }
      const items = await cartItemsForStore(tx, user.id, input.storeId);
      if (!items.length) throw Conflict('CART_EMPTY', 'There is nothing in your cart for this store.');
      const info = await loadPurchasable(tx, items.map((i) => i.optionId));

      // 1. re-read every item: status, stock, minimum, price (never trust what the app showed)
      const problems: string[] = [];
      const lines = items.map((it) => {
        const r = info.find((x) => x.o.id === it.optionId)!;
        const label = `${r.cropName} (${r.unit.name.toLowerCase()})`;
        if (r.vendorUserId === user.id) throw Forbidden('You cannot buy from your own store.');
        if (r.problem === 'sold_out' || it.quantity > r.o.quantityAvailable) problems.push(`${label}: not enough stock`);
        else if (r.problem) problems.push(`${label}: not available`);
        else if (it.quantity < r.o.minOrderQty) problems.push(`${label}: below the smallest order`);
        return { it, r, total: lineTotal(r.o.priceMinor, it.quantity, r.unit.scale) };
      });
      if (problems.length) throw Conflict('ITEMS_UNAVAILABLE', `Some items cannot be bought: ${problems.join('; ')}.`);
      const subtotal = lines.reduce((a, l) => a + l.total, 0);
      if (input.expectedSubtotalMinor !== undefined && input.expectedSubtotalMinor !== subtotal) {
        throw Conflict('PRICE_CHANGED', 'A price changed since you looked. Please check your cart again.');
      }

      // 2. discount, in whole minor units (the code row is locked first, then the use is counted with the order)
      let discount = 0; let codeId: string | null = null; let fundedBy: string | null = null;
      if (input.discountCode) {
        const v = await validateCode(user.id, input.storeId, subtotal, input.discountCode, tx, { lock: true });
        await assertCapacity(tx, v.code, user.id); // under the row lock: max uses holds with parallel buyers (RF-26)
        discount = v.amountMinor; codeId = v.code.id; fundedBy = v.code.fundedBy;
      }
      // our share (default 1%) of the vendor's PRODUCE sale, fixed now so a later change of the percentage never touches an order already placed (Q18).
      // The delivery fee is not part of the base: it is the vendor's money for the delivery. The vendor's gross includes it, because the buyer pays it
      // in the same payment and Monime takes its own fee from the whole amount (see lib/fees.ts).
      const produceGross = vendorGrossMinor(subtotal, discount, fundedBy);
      const vendorGross = produceGross + deliveryFee;
      const fee = platformFeeMinor(produceGross, (await loadPaymentConfig(tx)).platformFeeBps); // the rate an admin has set right now

      // 3. order, price snapshot, hold: all in this one transaction, so it is all or nothing
      const [order] = await tx.insert(orders).values({
        buyerUserId: user.id, storeId: input.storeId, status: 'pending_payment', subtotalMinor: subtotal, discountMinor: discount,
        deliveryFeeMinor: deliveryFee, deliveryDistrictId, deliveryAddress,
        totalMinor: subtotal - discount + deliveryFee, platformFeeMinor: fee, vendorGrossMinor: vendorGross, discountCodeId: codeId, discountFundedBy: fundedBy,
        fulfilmentMethod: input.fulfilmentMethod, fulfilmentNote: input.fulfilmentNote ?? null, idempotencyKey: key,
        expiresAt: addMinutes(now(), HOLD_MINUTES),
      }).returning();
      await tx.insert(orderItems).values(lines.map((l) => ({
        orderId: order.id, optionId: l.r.o.id, listingId: l.r.l.id, cropName: l.r.cropName, unitCode: l.r.unit.code, unitName: l.r.unit.name,
        unitScale: l.r.unit.scale, piecesPerSet: l.r.o.piecesPerSet, unitPriceMinor: l.r.o.priceMinor, quantity: l.it.quantity, lineTotalMinor: l.total,
      })));
      if (codeId) await recordRedemption(tx, codeId, user.id, order.id, discount);
      for (const l of lines) await reserve(tx, l.r.o.id, l.it.quantity, { orderId: order.id }); // atomic stock decrement (RF-02)
      await tx.delete(cartItems).where(inArray(cartItems.id, items.map((i) => i.id)));
      await logEvent(tx, order.id, null, 'pending_payment', user.id);
      return order.id;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const [again] = await db.select().from(orders).where(and(eq(orders.buyerUserId, user.id), eq(orders.idempotencyKey, key)));
      if (again) return orderView(user, again.id);
    }
    throw err;
  }
  void track({ id: user.id, role: 'buyer' }, 'order_created');
  return orderView(user, orderId);
}

/* ---------- reading ---------- */
async function loadForParticipant(tx: Tx, user: AuthUser, orderId: string) {
  const [o] = await tx.select().from(orders).where(eq(orders.id, idSchema.parse(orderId)));
  if (!o) throw NotFound('Order not found.');
  const vendorUserId = await storeVendorUser(tx, o.storeId);
  const isBuyer = o.buyerUserId === user.id;
  const isVendor = vendorUserId === user.id;
  if (!isBuyer && !isVendor) throw NotFound('Order not found.'); // no hint that it exists
  return { order: o, isBuyer, isVendor, vendorUserId };
}

export async function orderView(user: AuthUser, orderId: string) {
  const { order: loaded, isBuyer, vendorUserId } = await loadForParticipant(db, user, orderId);
  const order = await db.transaction((tx) => expireIfDue(tx, loaded));
  const [store] = await db.select({ id: stores.id, name: stores.name }).from(stores).where(eq(stores.id, order.storeId));
  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, order.id));
  const events = await db.select().from(orderEvents).where(eq(orderEvents.orderId, order.id)).orderBy(asc(orderEvents.createdAt));
  let contact: { name: string; phone: string | null } | null = null;
  if (CONTACT_STATUSES.includes(order.status)) {
    const otherId = isBuyer ? vendorUserId : order.buyerUserId;
    const [u] = await db.select({ phone: users.phone, name: profiles.displayName }).from(users)
      .innerJoin(profiles, eq(profiles.userId, users.id)).where(eq(users.id, otherId)).limit(1);
    contact = u ? { name: u.name, phone: u.phone } : null;
  }
  const [dd] = order.deliveryDistrictId ? await db.select({ name: locations.name }).from(locations).where(eq(locations.id, order.deliveryDistrictId)) : [];
  const deliveryDistrictName = dd?.name ?? null;
  const [rating] = await db.select({ id: ratings.id, stars: ratings.stars, removedAt: ratings.removedAt }).from(ratings).where(eq(ratings.orderId, order.id));
  const [complaint] = await db.select({ id: complaints.id, status: complaints.status }).from(complaints).where(eq(complaints.orderId, order.id));
  const [pay] = await db.select().from(payments).where(eq(payments.orderId, order.id)).orderBy(desc(payments.createdAt)).limit(1);
  // The vendor sees how the sale turns into earnings. The buyer sees only what they pay.
  const gross = order.vendorGrossMinor || order.totalMinor;
  const earnings = isBuyer ? null : {
    saleMinor: gross - order.deliveryFeeMinor, deliveryMinor: order.deliveryFeeMinor, platformFeeMinor: order.platformFeeMinor,
    monimeFeeMinor: order.vendorNetMinor === null ? null : gross - order.platformFeeMinor - order.vendorNetMinor,
    netMinor: order.vendorNetMinor, settled: order.vendorNetMinor !== null,
  };
  return {
    id: order.id, status: order.status, store, role: isBuyer ? 'buyer' : 'vendor',
    payment: pay ? { id: pay.id, status: pay.status, redirectUrl: isBuyer && pay.status === 'pending' ? pay.redirectUrl : null, amountMinor: pay.amountMinor } : null,
    earnings,
    rating: rating && !rating.removedAt ? { id: rating.id, stars: rating.stars } : null,
    canRate: isBuyer && order.status === 'completed' && !rating,
    complaint: complaint ?? null,
    items: items.map((i) => ({
      cropName: i.cropName, unit: { code: i.unitCode, name: i.unitName, scale: i.unitScale }, piecesPerSet: i.piecesPerSet,
      unitPriceMinor: i.unitPriceMinor, quantity: i.quantity / i.unitScale, lineTotalMinor: i.lineTotalMinor,
    })),
    subtotalMinor: order.subtotalMinor, discountMinor: order.discountMinor, totalMinor: order.totalMinor, currency: order.currency,
    // the delivery address is shown to the buyer, and to the vendor only once the order is paid (like the phone number)
    fulfilment: {
      method: order.fulfilmentMethod, note: order.fulfilmentNote, deliveryFeeMinor: order.deliveryFeeMinor,
      deliveryDistrict: deliveryDistrictName, address: isBuyer || CONTACT_STATUSES.includes(order.status) ? order.deliveryAddress : null,
    },
    expiresAt: order.status === 'pending_payment' ? order.expiresAt : null,
    paidAt: order.paidAt, fulfilledAt: order.fulfilledAt, completedAt: order.completedAt, autoCompleteAt: order.status === 'fulfilled' ? order.autoCompleteAt : null,
    contact, createdAt: order.createdAt,
    buyerUserId: isBuyer ? null : order.buyerUserId, // the vendor needs it to report a buyer (an id, no personal data)
    timeline: events.map((e) => ({ from: e.fromStatus, to: e.toStatus, at: e.createdAt, reason: e.reason })),
  };
}

export async function listOrders(user: AuthUser, opts: { as?: 'buyer' | 'vendor'; status?: string } = {}) {
  const as = opts.as ?? (user.activeRole === 'vendor' ? 'vendor' : 'buyer');
  let where;
  if (as === 'buyer') where = eq(orders.buyerUserId, user.id);
  else {
    const mine = await db.select({ id: stores.id }).from(stores).innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
      .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).where(eq(profiles.userId, user.id));
    if (!mine.length) return [];
    where = inArray(orders.storeId, mine.map((m) => m.id));
  }
  const rows = await db.select({ id: orders.id }).from(orders)
    .where(and(where, opts.status ? eq(orders.status, opts.status as OrderRow['status']) : undefined))
    .orderBy(desc(orders.createdAt)).limit(50);
  const out = [];
  for (const r of rows) out.push(await orderView(user, r.id));
  return out;
}

/* ---------- life cycle ---------- */
export async function cancelOrder(user: AuthUser, orderId: string) {
  await db.transaction(async (tx) => {
    const { order, isBuyer } = await loadForParticipant(tx, user, orderId);
    if (!isBuyer) throw Forbidden('Only the buyer can cancel before paying.');
    const fresh = await expireIfDue(tx, order);
    if (fresh.status === 'expired') return;
    if (fresh.status !== 'pending_payment') throw Conflict('CANNOT_CANCEL', 'This order can no longer be cancelled here.');
    await closeUnpaid(tx, fresh, 'cancelled', user.id, 'cancelled by the buyer');
  });
  return orderView(user, orderId);
}

/**
 * Called when payment is CONFIRMED by the server (a status check with Monime, see services/payments.ts).
 * Turns the holds into a sale and tells the vendor. Returns what happened; it does not throw for a late payment.
 */
export async function markOrderPaid(tx: Tx, orderId: string, reference?: string): Promise<{ result: 'paid' | 'already_paid' | 'expired' | 'invalid'; order: OrderRow }> {
  const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
  if (!order) throw NotFound('Order not found.');
  if (order.status !== 'pending_payment') {
    const paid = ['paid', 'fulfilled', 'completed', 'disputed', 'refund_pending', 'refunded'].includes(order.status);
    return { result: paid ? 'already_paid' : order.status === 'expired' ? 'expired' : 'invalid', order };
  }
  const holds = await tx.select().from(stockHolds).where(and(eq(stockHolds.orderId, order.id), isNull(stockHolds.consumedAt)));
  if (holds.some((h) => h.releasedAt !== null)) return { result: 'expired', order }; // the stock already went back (B9 decides what to do)
  for (const h of holds) {
    await tx.update(stockHolds).set({ consumedAt: now() }).where(eq(stockHolds.id, h.id));
    await tx.insert(stockMovements).values({ optionId: h.optionId, change: 0, reason: 'sale', referenceId: h.id }); // stock already left at hold time
  }
  const paid = await transition(tx, order, 'paid', null, { paidAt: now(), expiresAt: null }, reference ? `payment ${reference}` : 'payment confirmed');
  const vendorUserId = await storeVendorUser(tx, order.storeId);
  await notify(tx, vendorUserId, 'order_paid', { orderId: order.id });
  await notify(tx, order.buyerUserId, 'order_paid_buyer', { orderId: order.id });
  const lines = await tx.select({ listingId: orderItems.listingId }).from(orderItems).where(eq(orderItems.orderId, order.id));
  for (const listingId of new Set(lines.map((l) => l.listingId))) await recordEventFor(tx, order.buyerUserId, listingId, 'purchase');
  void track({ id: order.buyerUserId, role: 'buyer' }, 'order_paid');
  return { result: 'paid', order: paid };
}

export async function fulfilOrder(user: AuthUser, orderId: string) {
  await db.transaction(async (tx) => {
    const { order, isVendor } = await loadForParticipant(tx, user, orderId);
    if (!isVendor) throw Forbidden('Only the vendor can mark an order as handed over.');
    if (order.status !== 'paid') throw Conflict('NOT_PAID', 'Only a paid order can be handed over.');
    await transition(tx, order, 'fulfilled', user.id, { fulfilledAt: now(), autoCompleteAt: addDays(now(), AUTO_COMPLETE_DAYS) });
    await notify(tx, order.buyerUserId, 'order_fulfilled', { orderId: order.id });
  });
  return orderView(user, orderId);
}

/** Completing releases the vendor's earnings to "available" (B9) and lets the buyer rate the store (B7). */
export async function completeOrder(tx: Tx, order: OrderRow, actorUserId: string | null, reason?: string) {
  const done = await transition(tx, order, 'completed', actorUserId, { completedAt: now(), autoCompleteAt: null }, reason);
  await postRelease(tx, done); // pending -> available, once (the journal key makes a repeat harmless)
  const vendorUserId = await storeVendorUser(tx, order.storeId);
  await notify(tx, vendorUserId, 'order_completed', { orderId: order.id });
  await notify(tx, order.buyerUserId, 'order_rate', { orderId: order.id });
  await recomputeStats(tx, order.storeId); // completed sales count, Top Seller and the feed score
  void track({ id: order.buyerUserId, role: 'buyer' }, 'order_completed');
  return done;
}

export async function confirmReceived(user: AuthUser, orderId: string) {
  await db.transaction(async (tx) => {
    const { order, isBuyer } = await loadForParticipant(tx, user, orderId);
    if (!isBuyer) throw Forbidden('Only the buyer can confirm receipt.');
    if (order.status !== 'fulfilled') throw Conflict('NOT_FULFILLED', 'The vendor has not handed this order over yet.');
    await completeOrder(tx, order, user.id, 'confirmed by the buyer');
  });
  return orderView(user, orderId);
}

export async function disputeOrder(user: AuthUser, orderId: string, reasonRaw: unknown) {
  const reason = z.string().trim().min(10).max(500).parse(reasonRaw);
  await db.transaction(async (tx) => {
    const { order, isBuyer, vendorUserId } = await loadForParticipant(tx, user, orderId);
    if (!isBuyer) throw Forbidden('Only the buyer can report a problem.');
    if (order.status !== 'fulfilled' || !order.fulfilledAt) throw Conflict('CANNOT_DISPUTE', 'A problem can be reported after the order was handed over.');
    if (now() > addDays(order.fulfilledAt, DISPUTE_DAYS)) throw Conflict('DISPUTE_WINDOW_CLOSED', `Problems must be reported within ${DISPUTE_DAYS} days.`);
    await transition(tx, order, 'disputed', user.id, { autoCompleteAt: null }, reason); // a dispute stops auto-complete
    await notify(tx, vendorUserId, 'order_disputed', { orderId: order.id });
  });
  return orderView(user, orderId);
}

/* ---------- jobs ---------- */
/** Job: close unpaid orders whose 15 minute hold ran out (stock and discount use go back). */
export async function expireUnpaidOrders(limit = JOB_BATCH): Promise<number> {
  const due = await db.select({ id: orders.id }).from(orders)
    .where(and(eq(orders.status, 'pending_payment'), lte(orders.expiresAt, now()))).orderBy(asc(orders.expiresAt)).limit(limit);
  let n = 0;
  for (const d of due) {
    n += await db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, d.id)).for('update');
      if (!o || o.status !== 'pending_payment') return 0;
      await closeUnpaid(tx, o, 'expired', null, 'hold ran out');
      return 1;
    });
  }
  return n;
}

/** Job: 3 days after handover with no dispute, the order completes by itself. */
export async function autoCompleteOrders(limit = JOB_BATCH): Promise<number> {
  const due = await db.select({ id: orders.id }).from(orders)
    .where(and(eq(orders.status, 'fulfilled'), lte(orders.autoCompleteAt, now()))).orderBy(asc(orders.autoCompleteAt)).limit(limit);
  let n = 0;
  for (const d of due) {
    n += await db.transaction(async (tx) => {
      const [o] = await tx.select().from(orders).where(eq(orders.id, d.id)).for('update');
      if (!o || o.status !== 'fulfilled') return 0; // disputed in the meantime
      await completeOrder(tx, o, null, 'completed automatically');
      return 1;
    });
  }
  return n;
}

/** True when buyers still depend on this listing (used before a vendor removes it). */
export async function listingHasOpenOrders(tx: Tx, listingId: string): Promise<boolean> {
  const [r] = await tx.select({ n: sql<number>`count(*)::int` }).from(orderItems)
    .innerJoin(orders, eq(orders.id, orderItems.orderId))
    .where(and(eq(orderItems.listingId, listingId), inArray(orders.status, [...OPEN_STATUSES])));
  return r.n > 0;
}

