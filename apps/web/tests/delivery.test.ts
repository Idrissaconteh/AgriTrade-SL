// Delivery: the vendor's switches, the admin's fee list with its defaults, and how the fee moves through checkout, payment,
// the platform fee, the Monime fee, the vendor's earnings and a refund.
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, bearer, createAdminUser, meta, PASSWORD } from './helpers/factories';
import { login } from '@/server/services/auth';
import { districtId, liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { orders, stores } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { setClock } from '@/server/lib/time';
import { splitSale } from '@/server/lib/fees';
import { getAdminUser } from '@/server/auth/guards';
import { addToCart, getCart } from '@/server/services/cart';
import { salesSummary } from '@/server/services/vendorSales';
import { addPhotoLink, checkPhotoLink, getMine } from '@/server/services/listings';
import { listingPhotos } from '@/server/db/schema';
import { checkout, confirmReceived, fulfilOrder, orderView } from '@/server/services/orders';
import { getFulfilment, quote, setFulfilment } from '@/server/services/delivery';
import { rawBalance, trialBalance, vendorBalances } from '@/server/services/ledger';
import { refreshPayment, startPayment } from '@/server/services/payments';
import { vendorOverview } from '@/server/services/withdrawals';
import { recordRefund } from '@/server/services/refunds';
import { mockProvider as mock } from '@/server/payments/mock';
import { setProvider } from '@/server/payments/provider';
import * as fulfilmentRoute from '@/app/api/v1/vendor/fulfilment/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : e instanceof ZodError ? 'VALIDATION_ERROR' : `other:${(e as Error).message.slice(0, 120)}`; }
};
beforeEach(async () => { await resetAndSeed(); mock.reset(); setProvider(mock); setClock(null); });

let n = 0;
const key = () => `del-key-${Date.now()}-${++n}`;

async function adminWith(permissions: string[]) {
  const a = await createAdminUser({ permissions });
  const s = await adminSession(a, `10.77.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`);
  return { s, user: await getAdminUser(s.request('GET')) };
}

/** A store in Kambia selling bags at SLE 500, and a buyer who lives in Bo (a different district). */
async function shop(buyerDistrict = 'Bo') {
  const vendor = await makeVendor();
  const buyer = await makeBuyer(buyerDistrict);
  const listing = await liveListing(vendor, { qty: 40, price: 50000 });
  return { vendor, buyer, storeId: vendor.storeId!, optionId: listing.options[0].id };
}
type Shop = Awaited<ReturnType<typeof shop>>;
const place = async (s: Shop, over: Record<string, unknown> = {}, qty = 2) => {
  await addToCart(s.buyer.user, { optionId: s.optionId, quantity: qty });
  return checkout(s.buyer.user, { storeId: s.storeId, fulfilmentMethod: 'pickup', ...over }, key());
};
const deliverTo = async (s: Shop, name = 'Bo', extra: Record<string, unknown> = {}) =>
  place(s, { fulfilmentMethod: 'delivery', deliveryDistrictId: await districtId(name), deliveryAddress: '12 Market Road, near the mosque', ...extra });
async function pay(s: Shop, orderId: string, fee = 0) {
  await startPayment(s.buyer.user, orderId);
  mock.completeCheckout(mock.sessionFor(orderId)!.id, { feeMinor: fee });
  return refreshPayment(s.buyer.user, orderId);
}

describe('the vendor switches and fee', () => {
  it('pickup is on and delivery is off at first; at least one must stay on; buyers cannot change a store', async () => {
    const s = await shop();
    expect(await getFulfilment(s.vendor.user)).toEqual({ offersPickup: true, offersDelivery: false, deliveryFeeMinor: null });
    expect(await code(setFulfilment(s.vendor.user, { offersPickup: false }))).toBe('NO_FULFILMENT');
    expect(await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 })).toEqual({ offersPickup: true, offersDelivery: true, deliveryFeeMinor: 10000 });
    expect(await setFulfilment(s.vendor.user, { offersPickup: false })).toEqual({ offersPickup: false, offersDelivery: true, deliveryFeeMinor: 10000 });
    expect(await code(setFulfilment(s.vendor.user, { offersDelivery: false }))).toBe('NO_FULFILMENT');
    expect(await code(setFulfilment(s.vendor.user, {}))).toBe('VALIDATION_ERROR');
    expect(await code(setFulfilment(s.buyer.user, { offersDelivery: true, deliveryFeeMinor: 1000 }))).toBe('FORBIDDEN');
  });

  it('delivery cannot be turned on without a fee; 0 is a real fee (free delivery); the fee is kept when delivery is turned off', async () => {
    const s = await shop();
    expect(await code(setFulfilment(s.vendor.user, { offersDelivery: true }))).toBe('DELIVERY_FEE_REQUIRED');
    expect(await code(setFulfilment(s.vendor.user, { deliveryFeeMinor: -1 }))).toBe('VALIDATION_ERROR');
    expect(await code(setFulfilment(s.vendor.user, { deliveryFeeMinor: 10.5 }))).toBe('VALIDATION_ERROR');
    expect(await setFulfilment(s.vendor.user, { deliveryFeeMinor: 7000 })).toEqual({ offersPickup: true, offersDelivery: false, deliveryFeeMinor: 7000 }); // fee first, switch later
    expect(await setFulfilment(s.vendor.user, { offersDelivery: true })).toMatchObject({ offersDelivery: true, deliveryFeeMinor: 7000 });
    expect(await setFulfilment(s.vendor.user, { offersDelivery: false })).toMatchObject({ offersDelivery: false, deliveryFeeMinor: 7000 });
    expect(await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 0 })).toMatchObject({ offersDelivery: true, deliveryFeeMinor: 0 });
  });

  it('the database itself refuses delivery without a fee', async () => {
    const s = await shop();
    await expect(db.update(stores).set({ offersDelivery: true }).where(eq(stores.id, s.storeId))).rejects.toThrow();
    await expect(db.update(stores).set({ deliveryFeeMinor: -5 }).where(eq(stores.id, s.storeId))).rejects.toThrow();
  });

  it('the vendor fee route works for the vendor and the old admin fee list is gone', async () => {
    const s = await shop();
    const { accessToken } = await login({ identifier: s.vendor.email!, password: PASSWORD }, meta('10.81.0.1'));
    expect((await fulfilmentRoute.PATCH(bearer(accessToken, 'PATCH', { offersDelivery: true }))).status).toBe(409);
    const ok = await fulfilmentRoute.PATCH(bearer(accessToken, 'PATCH', { offersDelivery: true, deliveryFeeMinor: 5000 }));
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ offersDelivery: true, deliveryFeeMinor: 5000 });
    expect((await fulfilmentRoute.GET(bearer(accessToken))).status).toBe(200);
    await expect(import('@/app/api/admin/delivery-fees/route' as string)).rejects.toThrow();
  });

  it('the quote shows what the store offers and the vendor\'s own fee, for any district', async () => {
    const s = await shop('Bo');
    const q1 = await quote(s.buyer.user, { storeId: s.storeId });
    expect(q1).toMatchObject({ offersPickup: true, offersDelivery: false, deliveryFeeMinor: null, sameDistrict: false });
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    expect(await quote(s.buyer.user, { storeId: s.storeId })).toMatchObject({ deliveryFeeMinor: 10000, sameDistrict: false });
    expect(await quote(s.buyer.user, { storeId: s.storeId, districtId: await districtId('Kambia') })).toMatchObject({ deliveryFeeMinor: 10000, sameDistrict: true });
  });
});

describe('checkout with delivery', () => {
  it('pickup is the default way and adds no fee', async () => {
    const s = await shop();
    const o = await place(s);
    expect(o.fulfilment).toMatchObject({ method: 'pickup', deliveryFeeMinor: 0, address: null });
    expect(o.totalMinor).toBe(100000);
  });

  it('refuses delivery when the store does not deliver, and pickup when the store only delivers', async () => {
    const s = await shop();
    expect(await code(deliverTo(s))).toBe('DELIVERY_NOT_OFFERED');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    await setFulfilment(s.vendor.user, { offersPickup: false });
    expect(await code(place(s))).toBe('PICKUP_NOT_OFFERED');
    const o = await deliverTo(s);
    expect(o.fulfilment.method).toBe('delivery');
  });

  it('needs a district and an address for delivery', async () => {
    const s = await shop();
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    expect(await code(place(s, { fulfilmentMethod: 'delivery' }))).toBe('VALIDATION_ERROR');
    expect(await code(place(s, { fulfilmentMethod: 'delivery', deliveryDistrictId: await districtId('Bo') }))).toBe('VALIDATION_ERROR');
    expect(await code(place(s, { fulfilmentMethod: 'delivery', deliveryAddress: '12 Market Road', deliveryDistrictId: '00000000-0000-4000-8000-000000000000' }))).toBe('VALIDATION_ERROR');
    expect(await code(place(s, { fulfilmentMethod: 'delivery', deliveryAddress: 'abc', deliveryDistrictId: await districtId('Bo') }))).toBe('VALIDATION_ERROR');
  });

  it('adds the fee to the total, but the platform fee stays 1% of the produce only', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s, 'Bo'); // produce 100000 + delivery 10000
    expect(o).toMatchObject({ subtotalMinor: 100000, discountMinor: 0, totalMinor: 110000 });
    expect(o.fulfilment).toMatchObject({ method: 'delivery', deliveryFeeMinor: 10000, deliveryDistrict: 'Bo' });
    const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(row.deliveryFeeMinor).toBe(10000);
    expect(row.platformFeeMinor).toBe(1000);    // 1% of 100000, not of 110000
    expect(row.vendorGrossMinor).toBe(110000);  // the vendor's side includes the delivery
  });

  it('free delivery adds nothing, and a fee change since the buyer looked is caught', async () => {
    const s = await shop('Kambia');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    await addToCart(s.buyer.user, { optionId: s.optionId, quantity: 1 });
    const to = { storeId: s.storeId, fulfilmentMethod: 'delivery', deliveryDistrictId: await districtId('Kambia'), deliveryAddress: '5 Main Street' };
    await setFulfilment(s.vendor.user, { deliveryFeeMinor: 6000 }); // the vendor changed it after the buyer saw 10000
    expect(await code(checkout(s.buyer.user, { ...to, expectedDeliveryFeeMinor: 10000 }, key()))).toBe('DELIVERY_FEE_CHANGED');
    const o = await checkout(s.buyer.user, { ...to, expectedDeliveryFeeMinor: 6000 }, key());
    expect(o.totalMinor).toBe(50000 + 6000);
    await setFulfilment(s.vendor.user, { deliveryFeeMinor: 0 });
    await addToCart(s.buyer.user, { optionId: s.optionId, quantity: 1 });
    const free = await checkout(s.buyer.user, { ...to, expectedDeliveryFeeMinor: 0 }, key());
    expect(free).toMatchObject({ totalMinor: 50000, fulfilment: expect.objectContaining({ method: 'delivery', deliveryFeeMinor: 0 }) });
  });

  it('the vendor changing the fee later does not change an order already placed', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s);
    await setFulfilment(s.vendor.user, { deliveryFeeMinor: 99000 });
    expect((await orderView(s.buyer.user, o.id)).totalMinor).toBe(110000);
    await pay(s, o.id);
    expect((await orderView(s.buyer.user, o.id)).totalMinor).toBe(110000);
  });

  it('the address goes to the buyer at once and to the vendor only after payment', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s);
    expect((await orderView(s.buyer.user, o.id)).fulfilment.address).toBe('12 Market Road, near the mosque');
    expect((await orderView(s.vendor.user, o.id)).fulfilment.address).toBeNull();
    await pay(s, o.id);
    expect((await orderView(s.vendor.user, o.id)).fulfilment.address).toBe('12 Market Road, near the mosque');
  });

  it('the database itself refuses a total that does not add up', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s);
    await expect(db.update(orders).set({ totalMinor: 1 }).where(eq(orders.id, o.id))).rejects.toThrow();
    await expect(db.update(orders).set({ deliveryAddress: 'x' , fulfilmentMethod: 'pickup' }).where(eq(orders.id, o.id))).rejects.toThrow();
  });
});

describe('the money: one payment, Monime takes its fee from the whole, the vendor keeps the delivery', () => {
  it('splits a delivery order correctly and the books balance', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s); // 100000 produce + 10000 delivery = 110000
    await pay(s, o.id, 3300);     // Monime takes 3300 from the 110000
    const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(row.monimeFeeMinor).toBe(3300);
    expect(row.vendorNetMinor).toBe(110000 - 1000 - 3300); // vendor: produce + delivery - platform fee (on produce) - Monime fee
    expect((await rawBalance(db, 'monime_cash'))).toBe(110000 - 3300);
    expect((await rawBalance(db, 'platform_revenue'))).toBe(-1000);
    expect((await trialBalance()).balanced).toBe(true);
    expect((await vendorBalances(db, s.storeId)).pendingMinor).toBe(105700);

    await fulfilOrder(s.vendor.user, o.id);
    await confirmReceived(s.buyer.user, o.id);
    expect((await vendorBalances(db, s.storeId)).availableMinor).toBe(105700);

    const earn = (await orderView(s.vendor.user, o.id)).earnings!;
    expect(earn).toMatchObject({ saleMinor: 100000, deliveryMinor: 10000, platformFeeMinor: 1000, monimeFeeMinor: 3300, netMinor: 105700 });
    const ov = await vendorOverview(s.vendor.user);
    expect(ov.lifetime).toMatchObject({ salesMinor: 100000, deliveryMinor: 10000, platformFeesMinor: 1000, monimeFeesMinor: 3300, netEarnedMinor: 105700 });
    expect((await orderView(s.buyer.user, o.id)).earnings).toBeNull(); // the buyer never sees the vendor's split
  });

  it('with the same Monime fee, a pickup order for the same produce gives the same platform fee', async () => {
    const s = await shop('Bo');
    const pickup = await place(s);
    await pay(s, pickup.id, 2000);
    const [r] = await db.select().from(orders).where(eq(orders.id, pickup.id));
    expect(r.platformFeeMinor).toBe(1000);
    expect(r.vendorNetMinor).toBe(100000 - 1000 - 2000);
    expect((await orderView(s.vendor.user, pickup.id)).earnings).toMatchObject({ saleMinor: 100000, deliveryMinor: 0 });
  });

  it('a platform-funded discount is still the platform\'s cost, whatever the delivery fee is (pure arithmetic)', () => {
    // produce 100000, platform discount 5000, delivery 10000: the buyer pays 105000, the vendor sold 110000
    const split = splitSale({ paid: 105000, vendorGross: 110000, platformFee: 1000, monimeFee: 3000, borneBy: 'vendor' });
    expect(split).toMatchObject({ platformDiscount: 5000, vendorNet: 110000 - 1000 - 3000, cashReceived: 102000 });
    // and a vendor-funded discount: the vendor gross is already lower, the platform pays nothing
    expect(splitSale({ paid: 105000, vendorGross: 105000, platformFee: 950, monimeFee: 3000, borneBy: 'vendor' }).platformDiscount).toBe(0);
  });

  it('a full refund returns the delivery fee too and the books still balance', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const o = await deliverTo(s);
    await pay(s, o.id, 3300);
    const admin = await adminWith(['orders.manage']);
    const r = await recordRefund(admin.user, o.id, { amountMinor: 110000, reason: 'The vendor never delivered the order' }, meta());
    expect(r.refund.amountMinor).toBe(110000);
    expect((await trialBalance()).balanced).toBe(true);
    expect((await vendorBalances(db, s.storeId)).pendingMinor).toBe(0); // the whole vendor share was taken back
    expect(await code(recordRefund(admin.user, o.id, { amountMinor: 1, reason: 'Nothing is left to refund here' }, meta()))).toBe('VALIDATION_ERROR');
  });
});

describe('old orders are untouched', () => {
  it('stores default to pickup only, and orders to no delivery', async () => {
    const s = await shop();
    const [st] = await db.select().from(stores).where(eq(stores.id, s.storeId));
    expect(st.offersPickup).toBe(true); expect(st.offersDelivery).toBe(false);
    const o = await place(s);
    const [row] = await db.select().from(orders).where(eq(orders.id, o.id));
    expect(row.deliveryFeeMinor).toBe(0); expect(row.deliveryAddress).toBeNull(); expect(row.deliveryDistrictId).toBeNull();
  });
});

describe('photos by link', () => {
  it('accepts a public https link, shows it as is, and refuses unsafe ones', async () => {
    const v = await makeVendor();
    const listing = await liveListing(v, { qty: 5, price: 1000 });
    const v1 = await addPhotoLink(v.user, listing.id, { url: 'https://images.example.com/tomatoes.jpg?w=800' });
    const p = v1.photos[v1.photos.length - 1];
    expect(p.url).toBe('https://images.example.com/tomatoes.jpg?w=800');
    expect(p.thumbUrl).toBe(p.url);
    expect((p as { external?: boolean }).external).toBe(true);
    for (const bad of ['http://images.example.com/a.jpg', 'https://127.0.0.1/a.jpg', 'https://localhost/a.jpg', 'https://192.168.1.4/a.jpg', 'https://user:pw@images.example.com/a.jpg',
      'https://intranet/a.jpg', 'ftp://example.com/a.jpg', 'not a link', 'https://[::1]/a.jpg', 'https://printer.local/a.jpg']) {
      expect(await code(addPhotoLink(v.user, listing.id, { url: bad }))).toBe('VALIDATION_ERROR');
    }
    expect(() => checkPhotoLink('https://cdn.example.org/x.png')).not.toThrow();
    const rows = await db.select().from(listingPhotos);
    expect(rows.every((r) => (r.externalUrl !== null) !== (r.storageKey !== null))).toBe(true);
  });

  it('counts toward the five photo limit, belongs to the owner only, and can be removed', async () => {
    const v = await makeVendor();
    const other = await makeVendor();
    const listing = await liveListing(v, { qty: 5, price: 1000 });
    for (let i = 0; i < 5 - listing.photos.length; i++) await addPhotoLink(v.user, listing.id, { url: `https://images.example.com/${i}.jpg` });
    expect(await code(addPhotoLink(v.user, listing.id, { url: 'https://images.example.com/extra.jpg' }))).toBe('TOO_MANY_PHOTOS');
    expect(await code(addPhotoLink(other.user, listing.id, { url: 'https://images.example.com/x.jpg' }))).toBe('NOT_FOUND');
    const mine = await getMine(v.user, listing.id);
    const { removePhoto } = await import('@/server/services/listings');
    const after = await removePhoto(v.user, listing.id, mine.photos[0].id);
    expect(after.photos.length).toBe(mine.photos.length - 1);
  });
});

describe('what the new screens need', () => {
  it('the cart carries the cover photo of each item (our file or a link) so the screen can show a picture', async () => {
    const vendor = await makeVendor();
    const buyer = await makeBuyer('Bo');
    const listing = await liveListing(vendor, { qty: 10, price: 50000 });
    const withLink = await addPhotoLink(vendor.user, listing.id, { url: 'https://images.example.com/cover.jpg' });
    await addToCart(buyer.user, { optionId: listing.options[0].id, quantity: 1 });
    const cart = (await getCart(buyer.user)) as { groups: Array<{ items: Array<{ photoThumbUrl: string | null }> }> };
    expect(cart.groups[0].items[0].photoThumbUrl).toBe(withLink.photos[0].thumbUrl); // the first photo is the cover
    expect(cart.groups[0].items[0].photoThumbUrl).toBeTruthy();
  });

  it('shows the vendor produce sales per day, with delivery fees left out, and compares with the period before', async () => {
    const s = await shop('Bo');
    await setFulfilment(s.vendor.user, { offersDelivery: true, deliveryFeeMinor: 10000 });
    const empty = await salesSummary(s.vendor.user, 7);
    expect(empty).toMatchObject({ days: 7, totalMinor: 0, orders: 0, averageOrderMinor: 0, changePercent: null });
    expect(empty.series).toHaveLength(7);
    const o = await deliverTo(s); // produce 100000 + delivery 10000
    await pay(s, o.id, 0);
    const week = await salesSummary(s.vendor.user, 7);
    expect(week.totalMinor).toBe(100000);   // the delivery fee is not counted as produce sales
    expect(week.orders).toBe(1);
    expect(week.averageOrderMinor).toBe(100000);
    expect(week.series[6].salesMinor).toBe(100000);
    expect(week.series.slice(0, 6).every((d) => d.salesMinor === 0)).toBe(true);
    expect((await salesSummary(s.vendor.user, 30)).series).toHaveLength(30);
    expect(await code(salesSummary(s.vendor.user, 10))).toBe('VALIDATION_ERROR');
    expect(await code(salesSummary(s.buyer.user, 7))).toBe('FORBIDDEN');
  });
});
