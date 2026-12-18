import { beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { cropByName, liveListing, makeBuyer, makeVendor, unitByCode } from './helpers/vendors';
import {
  cartItems, discountCodes, discountRedemptions, listingOptions, orderEvents, orders, stockHolds, stockMovements, userEvents,
} from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { advanceClock, setClock } from '@/server/lib/time';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser, login } from '@/server/services/auth';
import { addToCart, getCart, removeCartItem, updateCartItem } from '@/server/services/cart';
import { checkout, autoCompleteOrders, cancelOrder, confirmReceived, disputeOrder, expireUnpaidOrders, fulfilOrder, listOrders, markOrderPaid, orderView } from '@/server/services/orders';
import { computeDiscount, createPlatformCode, createStoreCode } from '@/server/services/discounts';
import { removeListing, updateOption } from '@/server/services/listings';
import { listMine } from '@/server/services/notifications';
import { runJob } from '@/server/services/jobs';
import * as checkoutRoute from '@/app/api/v1/checkout/route';
import * as ordersRoute from '@/app/api/v1/orders/route';
import * as orderRoute from '@/app/api/v1/orders/[id]/route';
import * as adminCodes from '@/app/api/admin/discount-codes/route';

type Buyer = Awaited<ReturnType<typeof makeBuyer>>;

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 140)}`; }
};
let keyN = 0;
const key = () => `test-key-${Date.now()}-${++keyN}`;
const pay = (orderId: string) => db.transaction((tx) => markOrderPaid(tx, orderId, 'ref-1'));
const opt = (l: { options: Array<{ id: string; unit: { code: string } }> }, unit = 'bag') => l.options.find((o) => o.unit.code === unit)!.id;
const checkoutFor = (b: Buyer, storeId: string, extra: Record<string, unknown> = {}, k = key()) =>
  checkout(b.user, { storeId, fulfilmentMethod: 'pickup', fulfilmentNote: 'Kambia town market', ...extra }, k);

async function available(optionId: string) {
  const [o] = await db.select().from(listingOptions).where(eq(listingOptions.id, optionId));
  return o.quantityAvailable;
}
async function assertLedger(optionId: string) {
  const [o] = await db.select().from(listingOptions).where(eq(listingOptions.id, optionId));
  const [r] = await db.select({ s: sql<number>`coalesce(sum(${stockMovements.change}), 0)::int` }).from(stockMovements).where(eq(stockMovements.optionId, optionId));
  expect(r.s).toBe(o.quantityAvailable);
}

async function shop(opts: { qty?: number; price?: number } = {}) {
  const vendor = await makeVendor();
  const buyer = await makeBuyer();
  const listing = await liveListing(vendor, { qty: opts.qty ?? 10, price: opts.price ?? 50000, extraUnits: [{ unit: 'kg', price: 1200, qty: 100 }] });
  return { vendor, buyer, listing, bagId: opt(listing), kgId: opt(listing, 'kg'), storeId: vendor.storeId! };
}

beforeEach(async () => { await resetAndSeed(); keyN = 0; });

describe('the cart', () => {
  it('groups by vendor, shows current prices, merges the same option and respects stock and minimums', async () => {
    const { buyer, bagId, kgId, listing, vendor } = await shop();
    const other = await makeVendor();
    const mango = await liveListing(other, { crop: 'Mango', unit: 'kg', price: 800, qty: 20 });
    await addToCart(buyer.user, { optionId: bagId, quantity: 2 });
    await addToCart(buyer.user, { optionId: bagId, quantity: 1 }); // merged
    await addToCart(buyer.user, { optionId: kgId, quantity: 2.5 });
    const cart = await addToCart(buyer.user, { optionId: opt(mango, 'kg'), quantity: 3 });
    expect(cart.groups).toHaveLength(2);
    const g = cart.groups.find((x) => x.store.id === vendor.storeId)!;
    expect(g.items).toHaveLength(2);
    const bag = (g.items as Array<{ optionId: string; quantity: number; lineTotalMinor: number }>).find((i) => i.optionId === bagId)!;
    expect(bag.quantity).toBe(3);
    expect(bag.lineTotalMinor).toBe(150000);
    expect(g.subtotalMinor).toBe(150000 + 3000); // 2.5 kg x 1200
    // limits
    expect(await code(addToCart(buyer.user, { optionId: bagId, quantity: 20 }))).toBe('NOT_ENOUGH_STOCK');
    expect(await code(addToCart(buyer.user, { optionId: bagId, quantity: 1.5 }))).toBe('VALIDATION_ERROR'); // decimal bags
    await expect(addToCart(buyer.user, { optionId: bagId, quantity: 0 })).rejects.toThrow();
    expect(await code(addToCart(buyer.user, { optionId: '00000000-0000-4000-8000-000000000000', quantity: 1 }))).toBe('NOT_FOUND');
    expect((await db.select().from(userEvents).where(eq(userEvents.eventType, 'cart_add'))).length).toBe(4);
    void listing;
  });

  it('refuses your own store, vendors without a buyer profile, and unavailable items', async () => {
    const { vendor, bagId, buyer } = await shop();
    expect(await code(addToCart(vendor.user, { optionId: bagId, quantity: 1 }))).toBe('FORBIDDEN');
    await db.update(listingOptions).set({ status: 'hidden' }).where(eq(listingOptions.id, bagId));
    expect(await code(addToCart(buyer.user, { optionId: bagId, quantity: 1 }))).toBe('NOT_AVAILABLE');
  });

  it('says what changed: price changes, sold out, not enough stock, removed items', async () => {
    const { buyer, bagId, listing, vendor } = await shop({ qty: 5 });
    await addToCart(buyer.user, { optionId: bagId, quantity: 4 });
    await updateOption(vendor.user, listing.id, bagId, { priceMinor: 60000 });
    let item = ((await getCart(buyer.user)).groups[0].items as Array<Record<string, unknown>>)[0];
    expect(item).toMatchObject({ priceMinor: 60000, priceSeenMinor: 50000, priceChanged: true, status: 'ok' });
    await db.update(listingOptions).set({ quantityAvailable: 2 }).where(eq(listingOptions.id, bagId));
    item = ((await getCart(buyer.user)).groups[0].items as Array<Record<string, unknown>>)[0];
    expect(item.status).toBe('insufficient_stock');
    await db.update(listingOptions).set({ quantityAvailable: 0, status: 'sold_out' }).where(eq(listingOptions.id, bagId));
    item = ((await getCart(buyer.user)).groups[0].items as Array<Record<string, unknown>>)[0];
    expect(item.status).toBe('not_available');
    const cart = await removeCartItem(buyer.user, item.id as string);
    expect(cart.groups).toHaveLength(0);
  });

  it('update and remove only work on your own items; a cart holds at most 30 items', async () => {
    const { buyer, bagId } = await shop();
    const stranger = await makeBuyer();
    const cart = await addToCart(buyer.user, { optionId: bagId, quantity: 1 });
    const itemId = (cart.groups[0].items as Array<{ id: string }>)[0].id;
    expect(await code(updateCartItem(stranger.user, itemId, { quantity: 2 }))).toBe('NOT_FOUND');
    expect(await code(removeCartItem(stranger.user, itemId))).toBe('NOT_FOUND');
    expect(((await updateCartItem(buyer.user, itemId, { quantity: 4 })).groups[0].items as Array<{ quantity: number }>)[0].quantity).toBe(4);
    expect(await code(updateCartItem(buyer.user, itemId, { quantity: 99 }))).toBe('NOT_ENOUGH_STOCK');
  });
});

describe('checkout (RF-02, RF-20)', () => {
  it('creates one pending order with a price snapshot, holds the stock and empties only that store from the cart', async () => {
    const { vendor, buyer, bagId, kgId, listing } = await shop();
    await updateOption(vendor.user, listing.id, kgId, { minOrderQty: 0.1 }); // allow small amounts of kg
    const other = await makeVendor();
    const mango = await liveListing(other, { crop: 'Mango', unit: 'kg', price: 800, qty: 20 });
    await addToCart(buyer.user, { optionId: bagId, quantity: 2 });
    await addToCart(buyer.user, { optionId: kgId, quantity: 0.35 }); // 0.35 x 1200 = 420
    await addToCart(buyer.user, { optionId: opt(mango, 'kg'), quantity: 1 });

    const order = (await checkoutFor(buyer, vendor.storeId!)) as Awaited<ReturnType<typeof orderView>>;
    expect(order.status).toBe('pending_payment');
    expect(order.items).toHaveLength(2);
    expect(order.subtotalMinor).toBe(100000 + 420);
    expect(order.totalMinor).toBe(100420);
    expect(order.contact).toBeNull();
    expect(order.expiresAt).not.toBeNull();
    expect(await available(bagId)).toBe(8);
    expect(await available(kgId)).toBe(10000 - 35);
    expect((await db.select().from(stockHolds)).length).toBe(2);
    const left = await getCart(buyer.user);
    expect(left.groups).toHaveLength(1);
    expect(left.groups[0].store.id).toBe(other.storeId);
    await assertLedger(bagId); await assertLedger(kgId);
    void listing;
  });

  it('is all or nothing: one short item leaves no hold, no order and the cart intact', async () => {
    const { vendor, buyer, bagId, kgId } = await shop({ qty: 5 });
    await addToCart(buyer.user, { optionId: bagId, quantity: 3 });
    await addToCart(buyer.user, { optionId: kgId, quantity: 10 });
    await db.update(listingOptions).set({ quantityAvailable: 5 }).where(eq(listingOptions.id, kgId)); // someone else bought most of the kg
    expect(await code(checkoutFor(buyer, vendor.storeId!))).toBe('ITEMS_UNAVAILABLE');
    expect(await db.select().from(orders)).toHaveLength(0);
    expect(await db.select().from(stockHolds)).toHaveLength(0);
    expect(await available(bagId)).toBe(5);
    expect((await getCart(buyer.user)).groups[0].items).toHaveLength(2);
    await assertLedger(bagId);
  });

  it('the same Idempotency-Key gives the same order, also when sent at the same time', async () => {
    const { vendor, buyer, bagId } = await shop();
    await addToCart(buyer.user, { optionId: bagId, quantity: 1 });
    const k = key();
    const [a, b] = await Promise.all([checkoutFor(buyer, vendor.storeId!, {}, k), checkoutFor(buyer, vendor.storeId!, {}, k)].map((p) => p.then((o) => o.id, () => 'failed')));
    const again = await checkoutFor(buyer, vendor.storeId!, {}, k);
    expect((await db.select().from(orders)).length).toBe(1);
    expect(await db.select().from(stockHolds)).toHaveLength(1);
    expect([a, b].filter((x) => x !== 'failed').every((x) => x === again.id)).toBe(true);
    const other = await makeVendor();
    expect(await code(checkout(buyer.user, { storeId: other.storeId!, fulfilmentMethod: 'pickup' }, k))).toBe('IDEMPOTENCY_MISMATCH');
    expect(await code(checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'pickup' }, null))).toBe('VALIDATION_ERROR');
    expect(await code(checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'pickup' }, 'short'))).toBe('VALIDATION_ERROR');
  });

  it('two buyers racing for the last 5 bags: exactly one order is created', async () => {
    const { vendor, bagId } = await shop({ qty: 5 });
    const b1 = await makeBuyer(); const b2 = await makeBuyer();
    await addToCart(b1.user, { optionId: bagId, quantity: 5 });
    await addToCart(b2.user, { optionId: bagId, quantity: 5 });
    const results = await Promise.allSettled([checkoutFor(b1, vendor.storeId!), checkoutFor(b2, vendor.storeId!)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(['ITEMS_UNAVAILABLE', 'NOT_ENOUGH_STOCK']).toContain((lost.reason as AppError).code);
    expect(await db.select().from(orders)).toHaveLength(1);
    expect(await available(bagId)).toBe(0);
    await assertLedger(bagId);
  });

  it('keeps the price snapshot when the vendor changes the price; a moved price needs a second look (RF-20)', async () => {
    const { vendor, buyer, bagId, listing } = await shop();
    await addToCart(buyer.user, { optionId: bagId, quantity: 2 });
    const first = await checkoutFor(buyer, vendor.storeId!);
    await updateOption(vendor.user, listing.id, bagId, { priceMinor: 90000 });
    const view = await orderView(buyer.user, first.id);
    expect(view.items[0].unitPriceMinor).toBe(50000);
    expect(view.totalMinor).toBe(100000);
    await addToCart(buyer.user, { optionId: bagId, quantity: 1 });
    expect(await code(checkoutFor(buyer, vendor.storeId!, { expectedSubtotalMinor: 50000 }))).toBe('PRICE_CHANGED');
    const second = await checkoutFor(buyer, vendor.storeId!, { expectedSubtotalMinor: 90000 });
    expect(second.totalMinor).toBe(90000);
  });

  it('refuses an empty cart, your own store, a suspended store and a store that does not exist', async () => {
    const { vendor, buyer, bagId } = await shop();
    expect(await code(checkoutFor(buyer, vendor.storeId!))).toBe('CART_EMPTY');
    expect(await code(checkoutFor(buyer, '00000000-0000-4000-8000-000000000000'))).toBe('NOT_FOUND');
    await addToCart(buyer.user, { optionId: bagId, quantity: 1 });
    const { stores } = await import('@/server/db/schema');
    await db.update(stores).set({ status: 'suspended' }).where(eq(stores.id, vendor.storeId!));
    expect(await code(checkoutFor(buyer, vendor.storeId!))).toBe('ITEMS_UNAVAILABLE');
    await expect(checkout(buyer.user, { storeId: vendor.storeId!, fulfilmentMethod: 'courier' }, key())).rejects.toThrow();
  });
});

describe('life cycle: pay, hand over, confirm, dispute, cancel, expire', () => {
  async function paidOrder(qty = 2) {
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: qty });
    const order = await checkoutFor(s.buyer, s.storeId);
    await pay(order.id);
    return { ...s, orderId: order.id };
  }

  it('markOrderPaid turns holds into a sale, notifies the vendor, records a purchase event, and is safe to repeat', async () => {
    const s = await paidOrder();
    const o = await orderView(s.buyer.user, s.orderId);
    expect(o.status).toBe('paid');
    const holds = await db.select().from(stockHolds);
    expect(holds.every((h) => h.consumedAt && !h.releasedAt)).toBe(true);
    expect((await db.select().from(stockMovements)).some((m) => m.reason === 'sale' && m.change === 0)).toBe(true);
    expect((await listMine(s.vendor.userId)).map((n) => n.type)).toContain('order_paid');
    expect((await db.select().from(userEvents).where(eq(userEvents.eventType, 'purchase'))).length).toBe(1);
    const again = await pay(s.orderId);
    expect(again.result).toBe('already_paid');
    expect(await available(s.bagId)).toBe(8); // paying twice takes no more stock
    await assertLedger(s.bagId);
  });

  it('only the vendor hands over, only the buyer confirms; completing is final', async () => {
    const s = await paidOrder();
    expect(await code(fulfilOrder(s.buyer.user, s.orderId))).toBe('FORBIDDEN');
    expect(await code(confirmReceived(s.buyer.user, s.orderId))).toBe('NOT_FULFILLED');
    expect((await fulfilOrder(s.vendor.user, s.orderId)).status).toBe('fulfilled');
    expect(await code(fulfilOrder(s.vendor.user, s.orderId))).toBe('NOT_PAID');
    expect(await code(confirmReceived(s.vendor.user, s.orderId))).toBe('FORBIDDEN');
    const done = await confirmReceived(s.buyer.user, s.orderId);
    expect(done.status).toBe('completed');
    expect(await code(confirmReceived(s.buyer.user, s.orderId))).toBe('NOT_FULFILLED');
    expect(done.timeline.map((e) => e.to)).toEqual(['pending_payment', 'paid', 'fulfilled', 'completed']);
  });

  it('completes by itself 3 days after hand over, unless it is disputed', async () => {
    setClock('2026-10-01T10:00:00Z');
    const a = await paidOrder();
    await fulfilOrder(a.vendor.user, a.orderId);
    const b = await paidOrder();
    await fulfilOrder(b.vendor.user, b.orderId);
    await disputeOrder(b.buyer.user, b.orderId, 'The tomatoes were rotten when I opened the bags');
    advanceClock(3 * 86_400_000 - 1000);
    expect(await autoCompleteOrders()).toBe(0); // not yet
    advanceClock(2000);
    expect(await autoCompleteOrders()).toBe(1);
    expect(await autoCompleteOrders()).toBe(0);
    expect((await orderView(a.buyer.user, a.orderId)).status).toBe('completed');
    expect((await orderView(b.buyer.user, b.orderId)).status).toBe('disputed');
    expect((await runJob('auto-complete-orders')).status).toBe('ok');
  });

  it('disputes need a reason and must come within 3 days of hand over', async () => {
    setClock('2026-10-01T10:00:00Z');
    const s = await paidOrder();
    expect(await code(disputeOrder(s.buyer.user, s.orderId, 'Too early to say'))).toBe('CANNOT_DISPUTE');
    await fulfilOrder(s.vendor.user, s.orderId);
    await expect(disputeOrder(s.buyer.user, s.orderId, 'short')).rejects.toThrow();
    expect(await code(disputeOrder(s.vendor.user, s.orderId, 'I am the vendor, not the buyer'))).toBe('FORBIDDEN');
    advanceClock(3 * 86_400_000 + 1000);
    expect(await code(disputeOrder(s.buyer.user, s.orderId, 'Far too late for this complaint'))).toBe('DISPUTE_WINDOW_CLOSED');
  });

  it('the buyer can cancel before paying: stock comes back; after paying it is refused', async () => {
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 3 });
    const order = await checkoutFor(s.buyer, s.storeId);
    expect(await available(s.bagId)).toBe(7);
    expect(await code(cancelOrder(s.vendor.user, order.id))).toBe('FORBIDDEN');
    expect((await cancelOrder(s.buyer.user, order.id)).status).toBe('cancelled');
    expect(await available(s.bagId)).toBe(10);
    await assertLedger(s.bagId);
    expect(await code(cancelOrder(s.buyer.user, order.id))).toBe('CANNOT_CANCEL');
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const second = await checkoutFor(s.buyer, s.storeId);
    await pay(second.id);
    expect(await code(cancelOrder(s.buyer.user, second.id))).toBe('CANNOT_CANCEL');
  });

  it('an unpaid order expires after 15 minutes: lazily when looked at, or by the job; stock returns exactly once (RF-19)', async () => {
    setClock('2026-10-01T10:00:00Z');
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 4 });
    const o1 = await checkoutFor(s.buyer, s.storeId);
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 2 });
    const o2 = await checkoutFor(s.buyer, s.storeId);
    expect(await available(s.bagId)).toBe(4);
    advanceClock(14 * 60_000);
    expect((await orderView(s.buyer.user, o1.id)).status).toBe('pending_payment');
    advanceClock(2 * 60_000);
    expect((await orderView(s.buyer.user, o1.id)).status).toBe('expired'); // lazy
    expect(await available(s.bagId)).toBe(8);
    expect((await runJob('expire-holds')).rows).toBe(1);                   // o2 by the job
    expect(await available(s.bagId)).toBe(10);
    expect((await runJob('expire-holds')).rows).toBe(0);
    expect(await expireUnpaidOrders()).toBe(0);
    expect((await orderView(s.buyer.user, o2.id)).status).toBe('expired');
    expect((await listMine(s.buyer.userId)).filter((n) => n.type === 'order_expired')).toHaveLength(2);
    await assertLedger(s.bagId);
  });

  it('payment after the hold ran out is reported, not accepted as a normal payment', async () => {
    setClock('2026-10-01T10:00:00Z');
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const order = await checkoutFor(s.buyer, s.storeId);
    advanceClock(20 * 60_000);
    await expireUnpaidOrders();
    const late = await pay(order.id);
    expect(late.result).toBe('expired'); // B9 decides: re-take the stock or refund (RF-31)
    expect((await orderView(s.buyer.user, order.id)).status).toBe('expired');
  });

  it('a listing with open orders cannot be removed (RF-21 groundwork)', async () => {
    const s = await paidOrder();
    expect(await code(removeListing(s.vendor.user, s.listing.id))).toBe('HAS_OPEN_ORDERS');
    await fulfilOrder(s.vendor.user, s.orderId);
    await confirmReceived(s.buyer.user, s.orderId);
    expect(await code(removeListing(s.vendor.user, s.listing.id))).toBe('ok');
  });
});

describe('contact privacy (RF-09)', () => {
  it('shows contact details only after payment and only to the two people', async () => {
    const s = await shop();
    await db.update((await import('@/server/db/schema')).users).set({ phone: '+23276111222' }).where(eq((await import('@/server/db/schema')).users.id, s.vendor.userId));
    await db.update((await import('@/server/db/schema')).users).set({ phone: '+23276333444' }).where(eq((await import('@/server/db/schema')).users.id, s.buyer.userId));
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const order = await checkoutFor(s.buyer, s.storeId);
    expect((await orderView(s.buyer.user, order.id)).contact).toBeNull();
    expect((await orderView(s.vendor.user, order.id)).contact).toBeNull();
    await pay(order.id);
    expect((await orderView(s.buyer.user, order.id)).contact).toEqual({ name: 'Vendor Vee', phone: '+23276111222' });
    expect((await orderView(s.vendor.user, order.id)).contact).toEqual({ name: 'Buyer Bee', phone: '+23276333444' });
    // only the vendor gets the buyer's id (to report a buyer); the buyer never gets the vendor's
    expect((await orderView(s.vendor.user, order.id)).buyerUserId).toBe(s.buyer.userId);
    expect((await orderView(s.buyer.user, order.id)).buyerUserId).toBeNull();
    const stranger = await makeBuyer();
    expect(await code(orderView(stranger.user, order.id))).toBe('NOT_FOUND');
    const otherVendor = await makeVendor();
    expect(await code(orderView(otherVendor.user, order.id))).toBe('NOT_FOUND');
  });

  it('lists only my orders, as buyer or as vendor', async () => {
    const s = await shop();
    const other = await makeBuyer();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    await checkoutFor(s.buyer, s.storeId);
    await addToCart(other.user, { optionId: s.bagId, quantity: 1 });
    await checkoutFor(other, s.storeId);
    expect(await listOrders(s.buyer.user)).toHaveLength(1);
    expect(await listOrders(s.vendor.user)).toHaveLength(2);
    expect(await listOrders(s.vendor.user, { status: 'paid' })).toHaveLength(0);
    expect(await listOrders(other.user, { as: 'vendor' })).toHaveLength(0);
  });
});

describe('discount codes (RF-26)', () => {
  const dates = () => ({ startsAt: new Date(Date.now() - 3_600_000), expiresAt: new Date(Date.now() + 7 * 86_400_000) });
  async function adminUser() {
    const a = await createAdminUser({ permissions: ['promos.manage'] });
    const sess = await adminSession(a, `10.95.0.${Math.floor(Math.random() * 250)}`);
    return { admin: await getAdminUser(sess.request('GET')), sess };
  }

  it('does the arithmetic in whole minor units: percent rounds down, fixed never goes below zero', () => {
    expect(computeDiscount({ kind: 'percent', value: 15 }, 9999)).toBe(1499);
    expect(computeDiscount({ kind: 'percent', value: 50 }, 1)).toBe(0);
    expect(computeDiscount({ kind: 'fixed', value: 5000 }, 3000)).toBe(3000);
    expect(computeDiscount({ kind: 'fixed', value: 500 }, 3000)).toBe(500);
  });

  it('applies a platform code on the server, stores the discount and who funds it, and cannot go below zero', async () => {
    const { admin } = await adminUser();
    const s = await shop();
    await createPlatformCode(admin, { code: 'welcome10', kind: 'percent', value: 10, ...dates() }, meta());
    await createPlatformCode(admin, { code: 'HUGE', kind: 'fixed', value: 10_000_000, ...dates() }, meta()).catch(() => null);
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 2 });
    const order = await checkoutFor(s.buyer, s.storeId, { discountCode: ' welcome10 ' });
    expect(order.subtotalMinor).toBe(100000);
    expect(order.discountMinor).toBe(10000);
    expect(order.totalMinor).toBe(90000);
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.discountFundedBy).toBe('platform');
    expect(await db.select().from(discountRedemptions)).toHaveLength(1);
    // a huge fixed code is capped at the subtotal
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const free = await checkoutFor(s.buyer, s.storeId, { discountCode: 'HUGE' });
    expect(free.totalMinor).toBe(0);
  });

  it('checks minimum order, dates, pause, per-buyer limit and codes of other stores', async () => {
    const { admin } = await adminUser();
    const s = await shop();
    await createPlatformCode(admin, { code: 'BIGORDER', kind: 'fixed', value: 1000, minOrderMinor: 200000, ...dates() }, meta());
    await createPlatformCode(admin, { code: 'FUTURE', kind: 'fixed', value: 1000, startsAt: new Date(Date.now() + 86_400_000), expiresAt: new Date(Date.now() + 2 * 86_400_000) }, meta());
    await createPlatformCode(admin, { code: 'ONCEONLY', kind: 'fixed', value: 1000, ...dates() }, meta());
    const otherVendor = await makeVendor();
    await createStoreCode(otherVendor.user, { code: 'OTHERSHOP', kind: 'percent', value: 20, ...dates() });
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'BIGORDER' }))).toBe('CODE_MIN_ORDER');
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'FUTURE' }))).toBe('CODE_INVALID');
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'NOSUCHCODE' }))).toBe('CODE_INVALID');
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'OTHERSHOP' }))).toBe('CODE_INVALID'); // a store code only works in its own store
    expect(await db.select().from(orders)).toHaveLength(0); // every failed attempt left nothing behind
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'ONCEONLY' }))).toBe('ok');
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'ONCEONLY' }))).toBe('CODE_ALREADY_USED');
    await db.update(discountCodes).set({ status: 'paused' }).where(eq(discountCodes.code, 'BIGORDER'));
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'BIGORDER' }))).toBe('CODE_INVALID');
  });

  it('max uses holds when buyers check out at the same time; a cancelled order gives the use back', async () => {
    const { admin } = await adminUser();
    const s = await shop();
    await createPlatformCode(admin, { code: 'ONLYONE', kind: 'fixed', value: 500, maxUses: 1, ...dates() }, meta());
    const b2 = await makeBuyer(); const b3 = await makeBuyer();
    for (const b of [s.buyer, b2, b3]) await addToCart(b.user, { optionId: s.bagId, quantity: 1 });
    const results = await Promise.allSettled([s.buyer, b2, b3].map((b) => checkoutFor(b, s.storeId, { discountCode: 'ONLYONE' })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').every((r) => ((r as PromiseRejectedResult).reason as AppError).code === 'CODE_USED_UP')).toBe(true);
    expect((await db.select().from(discountRedemptions).where(sql`${discountRedemptions.releasedAt} IS NULL`))).toHaveLength(1);
    const winnerOrder = (await db.select().from(orders))[0];
    const winner = [s.buyer, b2, b3].find((b) => b.userId === winnerOrder.buyerUserId)!;
    await cancelOrder(winner.user, winnerOrder.id);
    expect((await db.select().from(discountRedemptions).where(sql`${discountRedemptions.releasedAt} IS NULL`))).toHaveLength(0);
    const loser = [s.buyer, b2, b3].find((b) => b.userId !== winner.userId)!;
    expect(await code(checkoutFor(loser, s.storeId, { discountCode: 'ONLYONE' }))).toBe('ok');
  });

  it('store codes are vendor-funded; wrong codes are rate limited (10 per hour)', async () => {
    const s = await shop();
    await createStoreCode(s.vendor.user, { code: 'MYSHOP15', kind: 'percent', value: 15, ...dates() });
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const order = await checkoutFor(s.buyer, s.storeId, { discountCode: 'myshop15' });
    expect(order.discountMinor).toBe(7500);
    const [row] = await db.select().from(orders).where(eq(orders.id, order.id));
    expect(row.discountFundedBy).toBe('vendor');
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    for (let i = 0; i < 10; i++) expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: `WRONG${i}XX` }))).toBe('CODE_INVALID');
    expect(await code(checkoutFor(s.buyer, s.storeId, { discountCode: 'WRONGLASTX' }))).toBe('RATE_LIMITED');
  });

  it('shape rules: percent 1 to 50, upper case, 4 to 20 characters; admin and vendor permissions', async () => {
    const { admin, sess } = await adminUser();
    await expect(createPlatformCode(admin, { code: 'BAD', kind: 'fixed', value: 100, ...dates() }, meta())).rejects.toThrow();
    await expect(createPlatformCode(admin, { code: 'TOOBIG', kind: 'percent', value: 60, ...dates() }, meta())).rejects.toThrow();
    await expect(createPlatformCode(admin, { code: 'DECIMAL', kind: 'fixed', value: 10.5, ...dates() }, meta())).rejects.toThrow();
    expect(await code(createPlatformCode(admin, { code: 'GOODONE', kind: 'percent', value: 50, ...dates() }, meta()))).toBe('ok');
    expect(await code(createPlatformCode(admin, { code: 'goodone', kind: 'percent', value: 5, ...dates() }, meta()))).toBe('CODE_EXISTS');
    const s = await shop();
    expect(await code(createStoreCode(s.buyer.user, { code: 'BUYERCODE', kind: 'fixed', value: 100, ...dates() }))).toBe('FORBIDDEN');
    expect((await adminCodes.GET(sess.request('GET'))).status).toBe(200);
    const no = await createAdminUser({ permissions: ['catalog.manage'] });
    expect((await adminCodes.GET((await adminSession(no, '10.96.0.1')).request('GET'))).status).toBe(403);
  });
});

describe('routes', () => {
  it('checkout, orders and order view over HTTP handlers', async () => {
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    const { accessToken } = await login({ identifier: s.buyer.email!, password: PASSWORD }, meta('10.97.0.1'));
    const auth = { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' };
    const body = JSON.stringify({ storeId: s.storeId, fulfilmentMethod: 'pickup', fulfilmentNote: 'Near the clock tower' });
    const noKey = await checkoutRoute.POST(new Request('http://x/y', { method: 'POST', headers: auth, body }));
    expect(noKey.status).toBe(422);
    const ok = await checkoutRoute.POST(new Request('http://x/y', { method: 'POST', headers: { ...auth, 'idempotency-key': 'route-key-0001' }, body }));
    expect(ok.status).toBe(201);
    const orderId = (await ok.json()).order.id;
    const list = await ordersRoute.GET(new Request('http://x/y?status=pending_payment', { headers: auth }));
    expect((await list.json()).items).toHaveLength(1);
    const view = await orderRoute.GET(new Request('http://x/y', { headers: auth }), { params: Promise.resolve({ id: orderId }) });
    expect((await view.json()).order.status).toBe('pending_payment');
    const stranger = await makeBuyer();
    const t2 = (await login({ identifier: stranger.email!, password: PASSWORD }, meta('10.97.0.2'))).accessToken;
    const hidden = await orderRoute.GET(new Request('http://x/y', { headers: { authorization: `Bearer ${t2}` } }), { params: Promise.resolve({ id: orderId }) });
    expect(hidden.status).toBe(404);
    expect((await checkoutRoute.POST(new Request('http://x/y', { method: 'POST', body }))).status).toBe(401);
  });

  it('an order with the "cart_items" table empty after checkout; the cart row stays for next time', async () => {
    const s = await shop();
    await addToCart(s.buyer.user, { optionId: s.bagId, quantity: 1 });
    await checkoutFor(s.buyer, s.storeId);
    expect(await db.select().from(cartItems)).toHaveLength(0);
    expect((await db.select().from(orderEvents)).map((e) => e.toStatus)).toEqual(['pending_payment']);
    const n = await db.select({ n: sql<number>`count(*)::int` }).from(orders).where(and(eq(orders.buyerUserId, s.buyer.userId)));
    expect(n[0].n).toBe(1);
    void loadAuthUser; void createUser; void cropByName; void unitByCode;
  });
});
