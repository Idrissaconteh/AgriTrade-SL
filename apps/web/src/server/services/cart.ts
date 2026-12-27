// server/services/cart.ts
// One cart per buyer. Items are sell options. The cart groups by vendor and always shows the CURRENT price and stock.
// Nothing is reserved here: stock is only taken at checkout (content/commerce/cart-orders-stock-holds.md).
import { and, asc, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { cartItems, carts, crops, listingOptions, listingPhotos, listings, profiles, stores, units, users, vendorProfiles } from '@/server/db/schema';
import { AppError, Conflict, Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import { fromStored, toStored } from '@/server/lib/quantity';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';
import { recordEventFor } from './events';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import { photoUrl } from './listings';

export const MAX_CART_ITEMS = 30;
const MAX_SHOWN = 100_000;

export const addItemInput = z.object({ optionId: idSchema, quantity: z.number().positive().max(MAX_SHOWN) }).strict();
export const updateItemInput = z.object({ quantity: z.number().positive().max(MAX_SHOWN) }).strict();

export type ItemProblem = 'listing_unavailable' | 'store_unavailable' | 'sold_out' | 'not_enough_stock' | 'below_minimum';

/** Everything the cart and checkout need to know about a sell option, and whether it can be bought right now. */
export async function loadPurchasable(conn: DbOrTx, optionIds: string[]) {
  if (!optionIds.length) return [];
  const rows = await conn.select({
    o: listingOptions, unit: units, l: listings, s: stores, cropName: crops.nameEn,
    vendorUserId: profiles.userId, vendorStatus: users.status, review: vendorProfiles.reviewStatus,
  }).from(listingOptions)
    .innerJoin(units, eq(units.id, listingOptions.unitId))
    .innerJoin(listings, eq(listings.id, listingOptions.listingId))
    .innerJoin(stores, eq(stores.id, listings.storeId))
    .innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId))
    .innerJoin(users, eq(users.id, profiles.userId))
    .leftJoin(crops, eq(crops.id, listings.cropId))
    .where(inArray(listingOptions.id, optionIds));
  const t = now();
  return rows.map((r) => {
    let problem: ItemProblem | null = null;
    if (r.l.priceFlag) problem = 'listing_unavailable';
    else if (r.l.status !== 'active' && r.l.status !== 'sold_out') problem = 'listing_unavailable';
    else if (r.l.expiresAt <= t) problem = 'listing_unavailable';
    else if (r.s.status !== 'active' || r.vendorStatus !== 'active' || r.review !== 'approved') problem = 'store_unavailable';
    else if (r.o.status !== 'active' || r.o.quantityAvailable <= 0) problem = 'sold_out';
    return { ...r, cropName: r.cropName ?? r.l.customCropName ?? 'Produce', problem };
  });
}

async function getOrCreateCart(user: AuthUser, conn: DbOrTx = db) {
  const [existing] = await conn.select().from(carts).where(eq(carts.buyerUserId, user.id));
  if (existing) return existing;
  const [created] = await conn.insert(carts).values({ buyerUserId: user.id }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await conn.select().from(carts).where(eq(carts.buyerUserId, user.id));
  return again;
}

function assertBuyer(user: AuthUser) {
  if (!user.roles.includes('buyer')) throw Forbidden('Only buyers can shop.');
}

function storedQuantity(shown: number, scale: number): number {
  try { return toStored(shown, scale); } catch { throw Invalid('That quantity has too many decimal places for this unit.'); }
}

export async function getCart(user: AuthUser) {
  assertBuyer(user);
  const [cart] = await db.select().from(carts).where(eq(carts.buyerUserId, user.id));
  if (!cart) return { groups: [] };
  const items = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id)).orderBy(asc(cartItems.addedAt));
  return renderCart(items);
}

type CartRow = { id: string; optionId: string; quantity: number; priceSeenMinor: number };

/** The cart as the screen shows it, from any list of items: the saved cart, or a guest's cart kept on the phone. */
async function renderCart(items: CartRow[], preloaded?: Awaited<ReturnType<typeof loadPurchasable>>) {
  const info = preloaded ?? await loadPurchasable(db, items.map((i) => i.optionId));
  const covers = info.length ? await db.select().from(listingPhotos).where(and(inArray(listingPhotos.listingId, [...new Set(info.map((r) => r.l.id))]), eq(listingPhotos.sortOrder, 0))) : [];
  const groups = new Map<string, { store: { id: string; name: string }; items: unknown[]; subtotalMinor: number }>();
  for (const it of items) {
    const r = info.find((x) => x.o.id === it.optionId);
    if (!r) continue;
    let status: 'ok' | 'not_available' | 'insufficient_stock' | 'below_minimum' = 'ok';
    if (r.problem) status = 'not_available';
    else if (it.quantity > r.o.quantityAvailable) status = 'insufficient_stock';
    else if (it.quantity < r.o.minOrderQty) status = 'below_minimum';
    const lineTotalMinor = Math.floor((r.o.priceMinor * it.quantity + Math.floor(r.unit.scale / 2)) / r.unit.scale);
    const g = groups.get(r.s.id) ?? { store: { id: r.s.id, name: r.s.name }, items: [], subtotalMinor: 0 };
    g.items.push({
      id: it.id, optionId: r.o.id, listingId: r.l.id, cropName: r.cropName,
      unit: { code: r.unit.code, name: r.unit.name, scale: r.unit.scale }, piecesPerSet: r.o.piecesPerSet,
      quantity: fromStored(it.quantity, r.unit.scale), available: fromStored(Math.max(0, r.o.quantityAvailable), r.unit.scale),
      photoThumbUrl: (() => { const c = covers.find((x) => x.listingId === r.l.id); return c ? photoUrl(c.thumbKey, c.externalUrl) : null; })(),
      priceMinor: r.o.priceMinor, priceSeenMinor: it.priceSeenMinor, priceChanged: r.o.priceMinor !== it.priceSeenMinor, lineTotalMinor, status,
    });
    if (status === 'ok') g.subtotalMinor += lineTotalMinor;
    groups.set(r.s.id, g);
  }
  return { groups: [...groups.values()] };
}

async function addOne(user: AuthUser, input: z.infer<typeof addItemInput>) {
  await db.transaction(async (tx) => {
    const [r] = await loadPurchasable(tx, [input.optionId]);
    if (!r) throw NotFound('Sell option not found.');
    if (r.problem) throw Conflict('NOT_AVAILABLE', 'This item is not available right now.');
    if (r.vendorUserId === user.id) throw Forbidden('You cannot buy from your own store.');
    const cart = await getOrCreateCart(user, tx);
    const items = await tx.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
    const existing = items.find((i) => i.optionId === input.optionId);
    if (!existing && items.length >= MAX_CART_ITEMS) throw Conflict('CART_FULL', `A cart holds at most ${MAX_CART_ITEMS} items.`);
    const total = (existing?.quantity ?? 0) + storedQuantity(input.quantity, r.unit.scale);
    if (total < r.o.minOrderQty) throw Conflict('BELOW_MINIMUM', `The smallest order is ${fromStored(r.o.minOrderQty, r.unit.scale)}.`);
    if (total > r.o.quantityAvailable) throw Conflict('NOT_ENOUGH_STOCK', 'There is not that much in stock.');
    if (existing) await tx.update(cartItems).set({ quantity: total, priceSeenMinor: r.o.priceMinor }).where(eq(cartItems.id, existing.id));
    else await tx.insert(cartItems).values({ cartId: cart.id, optionId: r.o.id, quantity: total, priceSeenMinor: r.o.priceMinor });
    await tx.update(carts).set({ updatedAt: now() }).where(eq(carts.id, cart.id));
    await recordEventFor(tx, user.id, r.l.id, 'cart_add');
  });
}

export async function addToCart(user: AuthUser, raw: unknown) {
  assertBuyer(user);
  await addOne(user, addItemInput.parse(raw));
  return getCart(user);
}

/* ---------- a guest's cart (kept on the phone until sign in) ---------- */
export const guestCartInput = z.object({
  items: z.array(z.object({
    optionId: idSchema, quantity: z.number().positive().max(MAX_SHOWN),
    priceSeenMinor: z.number().int().positive().optional(),     // the price the guest saw, so a change can be shown
  }).strict()).max(MAX_CART_ITEMS),
}).strict().refine((v) => new Set(v.items.map((i) => i.optionId)).size === v.items.length, { message: 'Each item may appear once.', path: ['items'] });

/**
 * Show a cart that only exists on the guest's phone, with the CURRENT price and stock, grouped by vendor, in the same shape as
 * getCart. Nothing is saved and no sign in is needed. An item that no longer exists, or whose quantity does not fit its unit,
 * is listed in missing so the phone can drop it.
 */
export async function previewCart(raw: unknown, ip?: string) {
  const input = guestCartInput.parse(raw);
  // open to everyone, so limited per IP address (the route passes it): 120 previews in 10 minutes is far more than a person needs
  if (ip) { await assertRate('guest_cart', { ip, maxPerIp: 120, windowMinutes: 10 }); await recordAttempt('guest_cart', { ip }); }
  const info = await loadPurchasable(db, input.items.map((i) => i.optionId));
  const rows: CartRow[] = []; const missing: string[] = [];
  for (const it of input.items) {
    const r = info.find((x) => x.o.id === it.optionId);
    if (!r) { missing.push(it.optionId); continue; }
    try { rows.push({ id: it.optionId, optionId: it.optionId, quantity: toStored(it.quantity, r.unit.scale), priceSeenMinor: it.priceSeenMinor ?? r.o.priceMinor }); } catch { missing.push(it.optionId); }
  }
  return { ...(await renderCart(rows, info)), missing };
}

/**
 * After sign in or sign up: add the guest's phone cart to the account cart, item by item. Anything that cannot be added (sold
 * out, not enough stock, below the smallest order, the buyer's own store, cart full) is reported in skipped, never an error for
 * the whole cart. Quantities add to what the account cart already holds.
 */
export async function mergeCart(user: AuthUser, raw: unknown) {
  assertBuyer(user);
  const input = guestCartInput.parse(raw);
  const skipped: Array<{ optionId: string; code: string; message: string }> = [];
  for (const it of input.items) {
    try { await addOne(user, { optionId: it.optionId, quantity: it.quantity }); }
    catch (e) {
      if (!(e instanceof AppError)) throw e;
      skipped.push({ optionId: it.optionId, code: e.code, message: e.message });
    }
  }
  return { ...(await getCart(user)), skipped };
}

async function ownItem(user: AuthUser, itemId: string) {
  const [row] = await db.select({ item: cartItems }).from(cartItems).innerJoin(carts, eq(carts.id, cartItems.cartId))
    .where(and(eq(cartItems.id, idSchema.parse(itemId)), eq(carts.buyerUserId, user.id)));
  if (!row) throw NotFound('Cart item not found.');
  return row.item;
}

export async function updateCartItem(user: AuthUser, itemId: string, raw: unknown) {
  assertBuyer(user);
  const { quantity } = updateItemInput.parse(raw);
  const item = await ownItem(user, itemId);
  const [r] = await loadPurchasable(db, [item.optionId]);
  if (!r || r.problem) throw Conflict('NOT_AVAILABLE', 'This item is not available right now.');
  const stored = storedQuantity(quantity, r.unit.scale);
  if (stored < r.o.minOrderQty) throw Conflict('BELOW_MINIMUM', `The smallest order is ${fromStored(r.o.minOrderQty, r.unit.scale)}.`);
  if (stored > r.o.quantityAvailable) throw Conflict('NOT_ENOUGH_STOCK', 'There is not that much in stock.');
  await db.update(cartItems).set({ quantity: stored, priceSeenMinor: r.o.priceMinor }).where(eq(cartItems.id, item.id));
  return getCart(user);
}

export async function removeCartItem(user: AuthUser, itemId: string) {
  assertBuyer(user);
  const item = await ownItem(user, itemId);
  await db.delete(cartItems).where(eq(cartItems.id, item.id));
  return getCart(user);
}

/** Used by checkout: the cart items of ONE store, locked in a stable order. */
export async function cartItemsForStore(tx: DbOrTx, buyerUserId: string, storeId: string) {
  return tx.select({ item: cartItems }).from(cartItems)
    .innerJoin(carts, eq(carts.id, cartItems.cartId))
    .innerJoin(listingOptions, eq(listingOptions.id, cartItems.optionId))
    .innerJoin(listings, eq(listings.id, listingOptions.listingId))
    .where(and(eq(carts.buyerUserId, buyerUserId), eq(listings.storeId, storeId)))
    .orderBy(asc(cartItems.optionId))
    .then((rows) => rows.map((r) => r.item));
}

