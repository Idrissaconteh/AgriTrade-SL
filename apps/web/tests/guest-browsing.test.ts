// Guest browsing: a person with no account can look at produce, stores and prices and keep a cart on the phone; they sign in
// only at checkout, and the phone cart is then merged into their account cart.
import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { resetAndSeed, db } from './helpers/db';
import { bearer, meta, PASSWORD } from './helpers/factories';
import { liveListing, makeBuyer, makeVendor } from './helpers/vendors';
import { listingOptions, usageEvents } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { login } from '@/server/services/auth';
import { buyerListingDetail, feedQuery, getFeed } from '@/server/services/feed';
import { addToCart, getCart, mergeCart, previewCart } from '@/server/services/cart';
import { updateOption } from '@/server/services/listings';
import * as feedRoute from '@/app/api/v1/feed/route';
import * as listingRoute from '@/app/api/v1/listings/[id]/route';
import * as storeRoute from '@/app/api/v1/stores/[id]/route';
import * as storeListingsRoute from '@/app/api/v1/stores/[id]/listings/route';
import * as storeRatingsRoute from '@/app/api/v1/stores/[id]/ratings/route';
import * as cropsRoute from '@/app/api/v1/catalog/crops/route';
import * as districtsRoute from '@/app/api/v1/catalog/districts/route';
import * as promoRoute from '@/app/api/v1/promotions/home/route';
import * as pricesRoute from '@/app/api/v1/prices/route';
import * as marketsRoute from '@/app/api/v1/markets/route';
import * as cartRoute from '@/app/api/v1/cart/route';
import * as previewRoute from '@/app/api/v1/cart/preview/route';
import * as mergeRoute from '@/app/api/v1/cart/merge/route';
import * as quoteRoute from '@/app/api/v1/delivery-quote/route';
import * as alertsRoute from '@/app/api/v1/price-alerts/route';
import * as mineRoute from '@/app/api/v1/listings/mine/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : e instanceof ZodError ? 'VALIDATION_ERROR' : `other:${(e as Error).message.slice(0, 120)}`; }
};
const guest = (path: string, method = 'GET', body?: unknown) => new Request(`http://localhost:3000/api/v1/${path}`, {
  method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
});
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(resetAndSeed);

async function shop() {
  const vendor = await makeVendor();
  const listing = await liveListing(vendor, { qty: 10, price: 50000, extraUnits: [{ unit: 'kg', price: 1200, qty: 30 }] });
  return { vendor, listing, storeId: vendor.storeId!, bagOption: listing.options[0].id, kgOption: listing.options[1].id };
}

describe('a guest can browse', () => {
  it('sees the feed, a listing and a store with no token, and nothing is recorded about them', async () => {
    const s = await shop();
    const before = (await db.select().from(usageEvents)).length;
    const feed = await getFeed(null, feedQuery.parse({}));
    expect(JSON.stringify(feed.items)).toContain(s.listing.id);
    const detail = await buyerListingDetail(null, s.listing.id);
    expect(JSON.stringify(detail)).toContain(s.listing.id);
    expect((await db.select().from(usageEvents)).length).toBe(before); // no usage event without an account

    const f = await feedRoute.GET(guest('feed'));
    expect(f.status).toBe(200);
    const l = await listingRoute.GET(guest(`listings/${s.listing.id}`), ctx(s.listing.id));
    expect(l.status).toBe(200);
    expect(((await l.json()) as { view: string }).view).toBe('buyer');
    expect((await listingRoute.GET(guest('listings/00000000-0000-4000-8000-000000000000'), ctx('00000000-0000-4000-8000-000000000000'))).status).toBe(404);
  });

  it('reads stores, catalog, promotions, markets and the Price Board without signing in', async () => {
    const s = await shop();
    expect((await storeRoute.GET(guest(`stores/${s.storeId}`), ctx(s.storeId))).status).toBe(200);
    expect((await storeListingsRoute.GET(guest(`stores/${s.storeId}/listings`), ctx(s.storeId))).status).toBe(200);
    expect((await storeRatingsRoute.GET(guest(`stores/${s.storeId}/ratings`), ctx(s.storeId))).status).toBe(200);
    expect((await cropsRoute.GET(guest('catalog/crops'))).status).toBe(200);
    expect((await districtsRoute.GET(guest('catalog/districts'))).status).toBe(200);
    expect((await promoRoute.GET(guest('promotions/home'))).status).toBe(200);
    expect((await pricesRoute.GET(guest('prices'))).status).toBe(200);
    expect((await marketsRoute.GET(guest('markets'))).status).toBe(200);
  });

  it('a token that is sent must still be valid: a bad one is 401, so a signed-in phone refreshes instead of becoming a guest', async () => {
    expect((await feedRoute.GET(bearer('not-a-real-token'))).status).toBe(401);
    expect((await storeRoute.GET(bearer('not-a-real-token'), ctx('00000000-0000-4000-8000-000000000000'))).status).toBe(401);
    const buyer = await makeBuyer();
    const { accessToken } = await login({ identifier: buyer.email!, password: PASSWORD }, meta('10.91.0.1'));
    expect((await feedRoute.GET(bearer(accessToken))).status).toBe(200);
  });

  it('a signed-in vendor still gets the owner view of their own listing, a guest never does', async () => {
    const s = await shop();
    const { accessToken } = await login({ identifier: s.vendor.email!, password: PASSWORD }, meta('10.91.0.2'));
    const mine = await listingRoute.GET(bearer(accessToken), ctx(s.listing.id));
    expect(((await mine.json()) as { view: string }).view).toBe('owner');
    const asGuest = await listingRoute.GET(guest(`listings/${s.listing.id}`), ctx(s.listing.id));
    expect(((await asGuest.json()) as { view: string }).view).toBe('buyer');
  });

  it('everything that needs an account still does', async () => {
    const s = await shop();
    expect((await cartRoute.GET(guest('cart'))).status).toBe(401);
    expect((await mergeRoute.POST(guest('cart/merge', 'POST', { items: [] }))).status).toBe(401);
    expect((await quoteRoute.GET(guest(`delivery-quote?storeId=${s.storeId}`))).status).toBe(401);
    expect((await alertsRoute.GET(guest('price-alerts'))).status).toBe(401);
    expect((await mineRoute.GET(guest('listings/mine'))).status).toBe(401);
    expect((await listingRoute.PATCH(guest(`listings/${s.listing.id}`, 'PATCH', { description: 'hacked' }), ctx(s.listing.id))).status).toBe(401);
    expect((await listingRoute.DELETE(guest(`listings/${s.listing.id}`, 'DELETE'), ctx(s.listing.id))).status).toBe(401);
  });
});

describe('a guest cart kept on the phone', () => {
  it('previews with the current price and stock, grouped by vendor, with no sign in and nothing saved', async () => {
    const s = await shop();
    const p = await previewCart({ items: [{ optionId: s.bagOption, quantity: 2 }, { optionId: s.kgOption, quantity: 3.5 }] });
    expect(p.missing).toEqual([]);
    expect(p.groups).toHaveLength(1);
    expect(p.groups[0].store.id).toBe(s.storeId);
    expect(p.groups[0].subtotalMinor).toBe(2 * 50000 + Math.round(3.5 * 1200));
    expect(p.groups[0].items).toHaveLength(2);
    expect(p.groups[0].items[0]).toMatchObject({ optionId: s.bagOption, quantity: 2, status: 'ok', priceChanged: false });
    const res = await previewRoute.POST(guest('cart/preview', 'POST', { items: [{ optionId: s.bagOption, quantity: 1 }] }));
    expect(res.status).toBe(200);
  });

  it('shows a price that changed, stock that ran out, and drops options that no longer exist', async () => {
    const s = await shop();
    await updateOption(s.vendor.user, s.listing.id, s.bagOption, { priceMinor: 60000 });
    const changed = await previewCart({ items: [{ optionId: s.bagOption, quantity: 2, priceSeenMinor: 50000 }] });
    expect(changed.groups[0].items[0]).toMatchObject({ priceMinor: 60000, priceSeenMinor: 50000, priceChanged: true });
    const tooMany = await previewCart({ items: [{ optionId: s.bagOption, quantity: 11 }] });
    expect(tooMany.groups[0].items[0]).toMatchObject({ status: 'insufficient_stock' });
    await db.update(listingOptions).set({ quantityAvailable: 0 }).where(eq(listingOptions.id, s.kgOption));
    const gone = await previewCart({ items: [{ optionId: s.kgOption, quantity: 1 }, { optionId: '00000000-0000-4000-8000-000000000000', quantity: 1 }, { optionId: s.bagOption, quantity: 1.55 }] });
    expect(gone.missing).toEqual(['00000000-0000-4000-8000-000000000000', s.bagOption]); // unknown option; a fraction of a bag does not fit
    expect(gone.groups[0].items[0]).toMatchObject({ optionId: s.kgOption, status: 'not_available' });
  });

  it('the open preview route is limited per IP address', async () => {
    const s = await shop();
    const call = () => previewRoute.POST(new Request('http://localhost:3000/api/v1/cart/preview', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify({ items: [{ optionId: s.bagOption, quantity: 1 }] }),
    }));
    for (let i = 0; i < 120; i++) expect((await call()).status).toBe(200);
    expect((await call()).status).toBe(429);
  }, 120_000);

  it('refuses a cart that is too big, repeats an item, or has a bad quantity', async () => {
    const s = await shop();
    expect(await code(previewCart({ items: [{ optionId: s.bagOption, quantity: 1 }, { optionId: s.bagOption, quantity: 2 }] }))).toBe('VALIDATION_ERROR');
    expect(await code(previewCart({ items: [{ optionId: s.bagOption, quantity: 0 }] }))).toBe('VALIDATION_ERROR');
    expect(await code(previewCart({ items: [{ optionId: 'not-an-id', quantity: 1 }] }))).toBe('VALIDATION_ERROR');
    const many = Array.from({ length: 31 }, (_, i) => ({ optionId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`, quantity: 1 }));
    expect(await code(previewCart({ items: many }))).toBe('VALIDATION_ERROR');
    expect(await previewCart({ items: [] })).toMatchObject({ groups: [], missing: [] });
  });
});

describe('the phone cart joins the account at sign in', () => {
  it('adds the items to the account cart and adds quantities to what is already there', async () => {
    const s = await shop();
    const buyer = await makeBuyer('Bo');
    await addToCart(buyer.user, { optionId: s.bagOption, quantity: 1 });
    const r = await mergeCart(buyer.user, { items: [{ optionId: s.bagOption, quantity: 2 }, { optionId: s.kgOption, quantity: 4 }] });
    expect(r.skipped).toEqual([]);
    const items = r.groups[0].items as Array<{ optionId: string; quantity: number }>;
    expect(items.find((i) => i.optionId === s.bagOption)!.quantity).toBe(3);
    expect(items.find((i) => i.optionId === s.kgOption)!.quantity).toBe(4);
    expect(JSON.stringify(await getCart(buyer.user))).toBe(JSON.stringify({ groups: r.groups }));
  });

  it('skips what cannot be added and says why, and still adds the rest', async () => {
    const s = await shop();
    const buyer = await makeBuyer('Bo');
    const other = await makeVendor();
    const mine = await liveListing(other, { qty: 5, price: 1000 });
    await db.update(listingOptions).set({ quantityAvailable: 0 }).where(eq(listingOptions.id, s.kgOption));
    const r = await mergeCart(buyer.user, { items: [
      { optionId: s.bagOption, quantity: 2 }, { optionId: s.kgOption, quantity: 1 }, { optionId: s.bagOption.replace(/.$/, (c) => (c === '0' ? '1' : '0')), quantity: 1 },
      { optionId: mine.options[0].id, quantity: 99 },
    ] });
    expect(r.groups.flatMap((g) => g.items as Array<{ optionId: string }>).map((i) => i.optionId).sort()).toEqual([s.bagOption].sort());
    expect(r.skipped.map((x) => x.optionId).sort()).toEqual([s.kgOption, s.bagOption.replace(/.$/, (c) => (c === '0' ? '1' : '0')), mine.options[0].id].sort());
    expect(r.skipped.find((x) => x.optionId === s.kgOption)!.code).toBe('NOT_AVAILABLE');
    expect(r.skipped.find((x) => x.optionId === mine.options[0].id)!.code).toBe('NOT_ENOUGH_STOCK');
  });

  it('a vendor cannot merge a cart into their own store, and a vendor-only account cannot shop at all', async () => {
    const s = await shop();
    const r = await mergeCart(s.vendor.user, { items: [{ optionId: s.bagOption, quantity: 1 }] }).catch((e) => e);
    expect(r).toBeInstanceOf(AppError); // a vendor account is not a buyer
    expect((r as AppError).code).toBe('FORBIDDEN');
  });

  it('the route needs a signed-in buyer and merges for them', async () => {
    const s = await shop();
    const buyer = await makeBuyer('Bo');
    const { accessToken } = await login({ identifier: buyer.email!, password: PASSWORD }, meta('10.91.0.3'));
    const res = await mergeRoute.POST(bearer(accessToken, 'POST', { items: [{ optionId: s.bagOption, quantity: 2 }] }));
    expect(res.status).toBe(200);
    const body = (await res.json()) as { groups: unknown[]; skipped: unknown[] };
    expect(body.groups).toHaveLength(1);
    expect(body.skipped).toEqual([]);
    expect((await mergeRoute.POST(bearer(accessToken, 'POST', { items: 'nope' }))).status).toBe(422);
  });
});
