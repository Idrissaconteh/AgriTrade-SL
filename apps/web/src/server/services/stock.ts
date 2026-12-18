// server/services/stock.ts
// The only writer of listing_options.quantity_available. Rules: skills/recipe-money-and-stock.md.
// - Stock is never read-then-written. Buying uses one conditional UPDATE ... WHERE quantity_available >= n (RF-02).
// - Every change writes a stock_movements row in the same transaction, so available = sum of movements.
// - Holds are released lazily (when an option is touched) and by the expire-holds job (RF-19).
import { and, asc, eq, inArray, isNull, lte, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { listingOptions, listings, stockHolds, stockMovements } from '@/server/db/schema';
import { Conflict, NotFound } from '@/server/lib/errors';
import { MAX_QUANTITY_STORED } from '@/server/lib/quantity';
import { addMinutes, now } from '@/server/lib/time';

export const HOLD_MINUTES = 15;
export const JOB_BATCH = 500;

export type MovementReason = 'initial' | 'vendor_edit' | 'hold' | 'hold_release' | 'sale' | 'refund_restock' | 'expiry_writeoff';

export async function addMovement(
  tx: DbOrTx, optionId: string, change: number, reason: MovementReason, referenceId?: string | null, actorUserId?: string | null,
) {
  await tx.insert(stockMovements).values({ optionId, change, reason, referenceId: referenceId ?? null, actorUserId: actorUserId ?? null });
}

/** Option and listing statuses follow the stock: sold out at 0, back to active when stock returns. */
export async function syncAvailability(tx: DbOrTx, listingId: string) {
  await tx.update(listingOptions).set({ status: 'sold_out', updatedAt: now() })
    .where(and(eq(listingOptions.listingId, listingId), eq(listingOptions.status, 'active'), eq(listingOptions.quantityAvailable, 0)));
  await tx.update(listingOptions).set({ status: 'active', updatedAt: now() })
    .where(and(eq(listingOptions.listingId, listingId), eq(listingOptions.status, 'sold_out'), sql`${listingOptions.quantityAvailable} > 0`));
  const [l] = await tx.select({ status: listings.status }).from(listings).where(eq(listings.id, listingId));
  if (!l || (l.status !== 'active' && l.status !== 'sold_out')) return;
  const [avail] = await tx.select({ n: sql<number>`count(*)::int` }).from(listingOptions)
    .where(and(eq(listingOptions.listingId, listingId), eq(listingOptions.status, 'active'), sql`${listingOptions.quantityAvailable} > 0`));
  const next = avail.n > 0 ? 'active' : 'sold_out';
  if (next !== l.status) await tx.update(listings).set({ status: next, updatedAt: now() }).where(eq(listings.id, listingId));
}

async function optionListingId(tx: DbOrTx, optionId: string): Promise<string> {
  const [o] = await tx.select({ listingId: listingOptions.listingId }).from(listingOptions).where(eq(listingOptions.id, optionId));
  if (!o) throw NotFound('Sell option not found.');
  return o.listingId;
}

/** Quantity currently held by open (unpaid, unreleased) holds. */
export async function heldQuantity(tx: DbOrTx, optionId: string): Promise<number> {
  const [r] = await tx.select({ n: sql<number>`coalesce(sum(${stockHolds.quantity}), 0)::int` }).from(stockHolds)
    .where(and(eq(stockHolds.optionId, optionId), isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt)));
  return r.n;
}

/** Give a hold back to stock. Safe to call twice: the second call changes nothing (RF-19). Returns true when it released. */
export async function releaseHold(tx: DbOrTx, holdId: string): Promise<boolean> {
  const [h] = await tx.update(stockHolds).set({ releasedAt: now() })
    .where(and(eq(stockHolds.id, holdId), isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt))).returning();
  if (!h) return false;
  await tx.update(listingOptions).set({ quantityAvailable: sql`${listingOptions.quantityAvailable} + ${h.quantity}`, updatedAt: now() }).where(eq(listingOptions.id, h.optionId));
  await addMovement(tx, h.optionId, h.quantity, 'hold_release', h.id);
  await syncAvailability(tx, await optionListingId(tx, h.optionId));
  return true;
}

/** Lazy release: free expired holds on one option before it is read or changed. */
export async function releaseExpiredHoldsForOption(tx: DbOrTx, optionId: string): Promise<number> {
  const rows = await tx.select({ id: stockHolds.id }).from(stockHolds)
    .where(and(eq(stockHolds.optionId, optionId), isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt), lte(stockHolds.expiresAt, now())))
    .orderBy(asc(stockHolds.expiresAt));
  let n = 0;
  for (const r of rows) if (await releaseHold(tx, r.id)) n++;
  return n;
}

/** Job: release up to JOB_BATCH expired holds, one transaction each. Returns how many were released. */
export async function releaseExpiredHolds(limit = JOB_BATCH): Promise<number> {
  const rows = await db.select({ id: stockHolds.id }).from(stockHolds)
    .where(and(isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt), lte(stockHolds.expiresAt, now())))
    .orderBy(asc(stockHolds.expiresAt)).limit(limit);
  let n = 0;
  for (const r of rows) if (await db.transaction((tx) => releaseHold(tx, r.id))) n++;
  return n;
}

/**
 * Take stock for an order: ONE conditional update, then a hold and a movement, all in the caller's transaction.
 * Two buyers racing for the last units: exactly one succeeds (RF-02).
 */
export async function reserve(tx: DbOrTx, optionId: string, quantity: number, opts: { orderId?: string | null; holdMinutes?: number } = {}) {
  if (!Number.isInteger(quantity) || quantity <= 0 || quantity > MAX_QUANTITY_STORED) throw Conflict('BAD_QUANTITY', 'The quantity is not valid.');
  await releaseExpiredHoldsForOption(tx, optionId);
  const [taken] = await tx.update(listingOptions)
    .set({ quantityAvailable: sql`${listingOptions.quantityAvailable} - ${quantity}`, updatedAt: now() })
    .where(and(eq(listingOptions.id, optionId), eq(listingOptions.status, 'active'), sql`${listingOptions.quantityAvailable} >= ${quantity}`))
    .returning({ id: listingOptions.id, listingId: listingOptions.listingId });
  if (!taken) throw Conflict('NOT_ENOUGH_STOCK', 'Not enough stock.');
  const [hold] = await tx.insert(stockHolds).values({
    optionId, quantity, orderId: opts.orderId ?? null, expiresAt: addMinutes(now(), opts.holdMinutes ?? HOLD_MINUTES),
  }).returning();
  await addMovement(tx, optionId, -quantity, 'hold', hold.id);
  await syncAvailability(tx, taken.listingId);
  return hold;
}

/**
 * The vendor states how much they have in total (what is on hand, including units held for unpaid orders).
 * The server stores the difference as a vendor_edit movement. It can never go below what is held (RF-41).
 */
export async function setTotalStock(tx: DbOrTx, optionId: string, newTotal: number, actorUserId: string) {
  if (!Number.isInteger(newTotal) || newTotal < 0 || newTotal > MAX_QUANTITY_STORED) throw Conflict('BAD_QUANTITY', 'The quantity is not valid.');
  await releaseExpiredHoldsForOption(tx, optionId);
  const [opt] = await tx.select().from(listingOptions).where(eq(listingOptions.id, optionId)).for('update');
  if (!opt) throw NotFound('Sell option not found.');
  const held = await heldQuantity(tx, optionId);
  if (newTotal < held) throw Conflict('BELOW_HELD', `${held} are held for buyers who are paying. You cannot go below that.`);
  const newAvailable = newTotal - held;
  const diff = newAvailable - opt.quantityAvailable;
  if (diff !== 0) {
    await tx.update(listingOptions).set({ quantityAvailable: newAvailable, updatedAt: now() }).where(eq(listingOptions.id, optionId));
    await addMovement(tx, optionId, diff, 'vendor_edit', null, actorUserId);
  }
  await syncAvailability(tx, opt.listingId);
  return { available: newAvailable, held };
}

/** Expiry: free open holds, then write the remaining stock off to zero. */
export async function writeOffListing(tx: DbOrTx, listingId: string) {
  const opts = await tx.select().from(listingOptions).where(eq(listingOptions.listingId, listingId));
  if (!opts.length) return;
  const holds = await tx.select({ id: stockHolds.id }).from(stockHolds)
    .where(and(inArray(stockHolds.optionId, opts.map((o) => o.id)), isNull(stockHolds.releasedAt), isNull(stockHolds.consumedAt)));
  for (const h of holds) await releaseHold(tx, h.id);
  const fresh = await tx.select().from(listingOptions).where(eq(listingOptions.listingId, listingId));
  for (const o of fresh) {
    if (o.quantityAvailable > 0) {
      await tx.update(listingOptions).set({ quantityAvailable: 0, status: 'sold_out', updatedAt: now() }).where(eq(listingOptions.id, o.id));
      await addMovement(tx, o.id, -o.quantityAvailable, 'expiry_writeoff');
    }
  }
}
