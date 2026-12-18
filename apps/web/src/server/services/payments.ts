// server/services/payments.ts
// Buyer pays with a Monime Checkout Session. There is no webhook: the server ASKS Monime whether the session is paid
// (when the buyer comes back, and again from the `payment-reconcile` job). "I paid" from the app is never trusted.
// Paid orders are booked in the internal ledger in the same transaction. Design: content/commerce/internal-ledger.md
import { and, asc, eq, inArray, isNull, lt, or, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { orders, payments } from '@/server/db/schema';
import { AppError, Conflict, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { splitSale, vendorGrossMinor } from '@/server/lib/fees';
import { addMinutes, now } from '@/server/lib/time';
import { loadPaymentConfig } from '@/server/payments/config';
import { getProvider, ProviderError } from '@/server/payments/provider';
import type { AuthUser } from '@/server/auth/types';
import { postSale, postUnallocated } from './ledger';
import { dispatchTransfer, queueSettlement, walletOf } from './wallets';
import { markOrderPaid, orderView } from './orders';

type PaymentRow = typeof payments.$inferSelect;
export type PaymentOutcome = 'paid' | 'pending' | 'cancelled' | 'expired' | 'mismatch' | 'needs_review' | 'unchanged';

// Where Monime sends the buyer after paying: our /pay/return page, which sends a phone user straight back into the app (`app` = the app's
// own address, only ever an app scheme such as exp:// or mobile://) and shows everyone else a clear result.
const APP_SCHEME = /^(mobile|exp|exps):\/\/[^\s]{0,300}$/;
const returnUrl = (orderId: string, result: 'success' | 'cancel', app?: string | null) =>
  `${process.env.APP_URL ?? 'http://localhost:3000'}/pay/return?order=${orderId}&result=${result}${app ? `&app=${encodeURIComponent(app)}` : ''}`;
const unavailable = (what: string) => new AppError('PAYMENT_UNAVAILABLE', 503, `${what} Please try again in a moment.`);

async function loadBuyerOrder(user: AuthUser, orderIdRaw: string) {
  const [o] = await db.select().from(orders).where(eq(orders.id, idSchema.parse(orderIdRaw)));
  if (!o || o.buyerUserId !== user.id) throw NotFound('Order not found.'); // no hint that it exists
  return o;
}

/* ---------- starting a payment ---------- */
/** Create (or return) the Monime checkout page for an unpaid order. Safe to call again: the same order never gets two open sessions. */
export async function startPayment(user: AuthUser, orderIdRaw: string, returnTo?: string | null) {
  const app = returnTo && APP_SCHEME.test(returnTo) ? returnTo : null;
  const first = await loadBuyerOrder(user, orderIdRaw);
  await orderView(user, first.id); // lazy expiry: an order past its hold is closed here
  const [order] = await db.select().from(orders).where(eq(orders.id, first.id));
  if (order.status !== 'pending_payment') throw Conflict('NOT_PAYABLE', 'This order cannot be paid any more.');

  const provider = await getProvider();
  let payment: PaymentRow;
  const wallet = await walletOf(order.storeId); // the vendor's own Monime wallet, so the money settles there (null = main account)
  const findOpen = async () => (await db.select().from(payments).where(and(eq(payments.orderId, order.id), inArray(payments.status, ['created', 'pending']))))[0];
  const open = await findOpen();
  if (open) payment = open;
  else {
    try {
      [payment] = await db.insert(payments).values({ orderId: order.id, provider: provider.name, status: 'created', amountMinor: order.totalMinor, currency: order.currency, financialAccountId: wallet }).returning();
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      payment = (await findOpen())!; // a parallel request just made it
    }
  }

  if (!payment.providerSessionId) {
    try {
      const s = await provider.createCheckout({
        paymentId: payment.id, orderId: order.id, amountMinor: payment.amountMinor, currency: 'SLE',
        name: `AgriTrade order ${order.id.slice(0, 8)}`, successUrl: returnUrl(order.id, 'success', app), cancelUrl: returnUrl(order.id, 'cancel', app), financialAccountId: payment.financialAccountId,
      });
      await db.update(payments).set({
        providerSessionId: s.sessionId, redirectUrl: s.redirectUrl, orderNumber: s.orderNumber, expiresAt: s.expiresAt, status: 'pending', updatedAt: now(),
      }).where(and(eq(payments.id, payment.id), isNull(payments.providerSessionId))); // a parallel request may have set it first: that is fine
    } catch (err) {
      if (err instanceof ProviderError) throw unavailable('The payment page could not be opened.');
      throw err;
    }
  }
  const [fresh] = await db.select().from(payments).where(eq(payments.id, payment.id));
  return { paymentId: fresh.id, status: fresh.status, redirectUrl: fresh.redirectUrl, amountMinor: fresh.amountMinor, currency: fresh.currency };
}

/* ---------- confirming a payment ---------- */
/** Monime's fee on the payment, in minor units. null when the token cannot read it (then it is treated as 0 and the cash check will show any drift). */
async function readPayment(orderNumber: string | null, fallbackTotal: number) {
  const provider = await getProvider();
  type Found = { amountMinor: number; currency: string; feesMinor: number | null; id: string | null };
  const unknownFee: Found = { amountMinor: fallbackTotal, currency: 'SLE', feesMinor: null, id: null };
  if (!orderNumber) return unknownFee;
  try {
    const p = await provider.findPayment(orderNumber);
    if (!p || p.status !== 'completed') return null; // not on record yet: look again later
    return { amountMinor: p.amountMinor, currency: p.currency, feesMinor: p.feesMinor, id: p.id } as Found;
  } catch (err) {
    if (err instanceof ProviderError && err.kind === 'forbidden') return unknownFee; // this token cannot read payments
    throw err;
  }
}

/** Ask Monime about one payment and, if it is paid, book it. Idempotent: running it twice changes nothing the second time. */
export async function checkPayment(paymentId: string): Promise<PaymentOutcome> {
  const [p0] = await db.select().from(payments).where(eq(payments.id, paymentId));
  if (!p0 || !['created', 'pending'].includes(p0.status) || !p0.providerSessionId) return 'unchanged';
  const provider = await getProvider();

  let state;
  try { state = await provider.getCheckout(p0.providerSessionId); } catch (err) {
    if (err instanceof ProviderError) { await db.update(payments).set({ lastCheckedAt: now() }).where(eq(payments.id, p0.id)); return 'pending'; }
    throw err;
  }
  if (state.status === 'pending') { await db.update(payments).set({ lastCheckedAt: now() }).where(eq(payments.id, p0.id)); return 'pending'; }
  if (state.status === 'cancelled' || state.status === 'expired') {
    await db.update(payments).set({ status: state.status, lastCheckedAt: now(), updatedAt: now() }).where(and(eq(payments.id, p0.id), inArray(payments.status, ['created', 'pending'])));
    return state.status;
  }

  // completed: read the real amount and Monime's fee
  let rec;
  try { rec = await readPayment(state.orderNumber ?? p0.orderNumber, state.totalMinor ?? p0.amountMinor); } catch (err) {
    if (err instanceof ProviderError) { await db.update(payments).set({ lastCheckedAt: now() }).where(eq(payments.id, p0.id)); return 'pending'; }
    throw err;
  }
  if (!rec) { await db.update(payments).set({ lastCheckedAt: now() }).where(eq(payments.id, p0.id)); return 'pending'; }

  let queuedTransfer: string | null = null;
  const outcome = await db.transaction(async (tx): Promise<PaymentOutcome> => {
    const [p] = await tx.select().from(payments).where(eq(payments.id, p0.id)).for('update');
    if (!['created', 'pending'].includes(p.status)) return 'unchanged'; // someone else booked it first
    const [order] = await tx.select().from(orders).where(eq(orders.id, p.orderId)).for('update');
    const fee = rec.feesMinor ?? 0;
    const net = rec.amountMinor - fee; // what really reached our Monime space
    const common = { receivedMinor: rec.amountMinor, monimeFeeMinor: rec.feesMinor, providerPaymentId: rec.id, lastCheckedAt: now(), updatedAt: now() };

    if (rec.currency !== 'SLE' || rec.amountMinor !== p.amountMinor || fee < 0 || fee > rec.amountMinor) {
      await tx.update(payments).set({ ...common, status: 'mismatch' }).where(eq(payments.id, p.id)); // RF-32: never mark paid on a wrong amount
      if (net > 0) await postUnallocated(tx, order, p.id, net, `Wrong amount or currency: asked ${p.amountMinor} SLE, Monime says ${rec.amountMinor} ${rec.currency}`);
      return 'mismatch';
    }

    const paid = await markOrderPaid(tx, order.id, p.id); // our own payment id goes in the order timeline, never Monime's session id
    if (paid.result === 'expired' || paid.result === 'invalid') {
      await tx.update(payments).set({ ...common, status: 'needs_review' }).where(eq(payments.id, p.id)); // RF-31: paid after the hold ran out
      await postUnallocated(tx, order, p.id, net, `Payment arrived but the order was ${paid.result}: needs an admin (refund by hand)`);
      return 'needs_review';
    }

    // the order is paid: fix what the vendor earns, once, and book it
    const [current] = await tx.select().from(orders).where(eq(orders.id, order.id));
    if (current.vendorNetMinor === null) {
      const gross = current.vendorGrossMinor || vendorGrossMinor(current.subtotalMinor, current.discountMinor, current.discountFundedBy) + current.deliveryFeeMinor;
      const cfg = await loadPaymentConfig(tx);
      const split = splitSale({ paid: current.totalMinor, vendorGross: gross, platformFee: current.platformFeeMinor, monimeFee: fee, borneBy: cfg.monimeFeeBorneBy });
      const [settled] = await tx.update(orders).set({ vendorGrossMinor: gross, monimeFeeMinor: fee, vendorNetMinor: split.vendorNet, updatedAt: now() }).where(eq(orders.id, order.id)).returning();
      await postSale(tx, settled, split, p.id);
      queuedTransfer = (await queueSettlement(tx, { orderId: order.id, storeId: order.storeId, paymentWallet: p.financialAccountId }, split))?.id ?? null; // the platform's share leaves the vendor's wallet
    }
    await tx.update(payments).set({ ...common, status: 'succeeded', confirmedAt: now() }).where(eq(payments.id, p.id));
    return 'paid';
  });
  if (queuedTransfer) await dispatchTransfer(queuedTransfer).catch((err) => console.error('wallet transfer could not be sent now; the job will retry', err instanceof Error ? err.message : err));
  return outcome;
}

/** The buyer is back from the payment page (or presses "I have paid"): check now, then show the order. */
export async function refreshPayment(user: AuthUser, orderIdRaw: string) {
  const order = await loadBuyerOrder(user, orderIdRaw);
  const [latest] = await db.select().from(payments).where(eq(payments.orderId, order.id)).orderBy(sql`${payments.createdAt} desc`).limit(1);
  const outcome: PaymentOutcome = latest ? await checkPayment(latest.id) : 'unchanged';
  return { outcome, order: await orderView(user, order.id) };
}

/** Job `payment-reconcile`: look again at payments that are still open, in case the buyer never came back to the app. */
export async function reconcilePayments(batch: number): Promise<number> {
  const cutoff = addMinutes(now(), -1);
  const open = await db.select({ id: payments.id }).from(payments)
    .where(and(eq(payments.status, 'pending'), or(isNull(payments.lastCheckedAt), lt(payments.lastCheckedAt, cutoff))))
    .orderBy(asc(payments.createdAt)).limit(batch);
  let changed = 0;
  for (const p of open) {
    try { const r = await checkPayment(p.id); if (r !== 'pending' && r !== 'unchanged') changed++; } catch (err) {
      console.error('payment-reconcile: one payment failed', err instanceof Error ? err.message : err); // never log tokens
    }
  }
  return changed;
}
