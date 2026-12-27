// server/services/feed.ts
// The buyer feed: candidates -> hard filters -> user filters -> score -> keyset paging -> diversify -> promo slots.
// Design: content/feed-workflow/01 and 05, recipe skills/recipe-feed-query.md. No machine learning.
// All filtering and scoring is SQL. Only diversity and promo slots are re-ranked in code, inside one page.
import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import {
  buyerCropAffinity, cropCategories, extraFieldDefs, extraFieldOptions, listingExtraValues, listingOptions, listingPhotos,
  listings, locations, profiles, stores, units, users, vendorProfiles, vendorStats,
} from '@/server/db/schema';
import { FEED } from '@/server/feed/config';
import { hmacHex, requireEnv, safeEqual, sha256Hex } from '@/server/lib/crypto';
import { AppError, NotFound } from '@/server/lib/errors';
import { freshness } from '@/server/lib/freshness';
import { fromStored } from '@/server/lib/quantity';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';
import { activePromotions } from './promotions';
import { photoUrl } from './listings';
import { track } from './usage';

/* ---------- query parameters (validated, strict) ---------- */
const PROVINCES = ['Eastern', 'Northern', 'North West', 'Southern', 'Western'] as const;
const SORTS = ['recommended', 'newest', 'freshest', 'price_low', 'price_high', 'nearest', 'top_rated'] as const;
const bool = z.union([z.boolean(), z.enum(['true', 'false']).transform((v) => v === 'true')]);

export const feedQuery = z.object({
  cursor: z.string().max(2000).optional(),
  limit: z.coerce.number().int().min(1).max(FEED.maxPageSize).default(FEED.pageSize),
  category: z.array(idSchema).max(10).optional(),
  crop: z.array(idSchema).max(10).optional(),
  freshness: z.array(z.enum(['fresh', 'good', 'sell_soon'])).max(3).optional(),
  unit: z.string().regex(/^[a-z]{1,20}$/).optional(),
  minPrice: z.coerce.number().int().positive().optional(),
  maxPrice: z.coerce.number().int().positive().optional(),
  store: idSchema.optional(),
  district: idSchema.optional(),
  province: z.enum(PROVINCES).optional(),
  minRating: z.coerce.number().refine((v) => v === 4 || v === 4.5, 'Use 4 or 4.5').optional(),
  topSeller: bool.optional(),
  verified: bool.optional(),
  q: z.string().trim().min(1).max(60).optional(),
  sort: z.enum(SORTS).default('recommended'),
}).strict().superRefine((v, ctx) => {
  if (v.minPrice !== undefined && v.maxPrice !== undefined && v.minPrice > v.maxPrice) ctx.addIssue({ code: 'custom', path: ['minPrice'], message: 'minPrice must not be above maxPrice' });
  if ((v.sort === 'price_low' || v.sort === 'price_high') && !v.unit) ctx.addIssue({ code: 'custom', path: ['unit'], message: 'Choose a unit to sort by price' });
});

export type FeedParams = z.infer<typeof feedQuery>;

const LIST_KEYS = new Set(['category', 'crop', 'freshness']);

/** Turn a query string into the object the schema checks. Unknown keys stay in, so the strict schema rejects them. */
export function paramsFromSearch(sp: URLSearchParams): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of new Set(sp.keys())) {
    const values = sp.getAll(key).flatMap((v) => (LIST_KEYS.has(key) ? v.split(',') : [v])).filter((v) => v !== '');
    out[key] = LIST_KEYS.has(key) ? values : values[values.length - 1];
  }
  return out;
}

export const FILTER_KEYS = ['category', 'crop', 'freshness', 'unit', 'minPrice', 'maxPrice', 'store', 'district', 'province', 'minRating', 'topSeller', 'verified', 'q'] as const;

function filterHash(p: FeedParams): string {
  const pick: Record<string, unknown> = { sort: p.sort };
  for (const k of FILTER_KEYS) if (p[k] !== undefined) pick[k] = p[k];
  return sha256Hex(JSON.stringify(pick, Object.keys(pick).sort())).slice(0, 16);
}

/* ---------- signed cursor (RF-24) ---------- */
interface Cursor { asOf: string; key: string; id: string; h: string; tailStores: string[]; tailCrops: string[] }
const sig = (payload: string) => hmacHex(requireEnv('SESSION_SECRET'), `feed-cursor:${payload}`);

function signCursor(c: Cursor): string {
  const payload = Buffer.from(JSON.stringify(c)).toString('base64url');
  return `${payload}.${sig(payload)}`;
}

function readCursor(token: string, hash: string): Cursor {
  const bad = () => new AppError('INVALID_CURSOR', 400, 'The page marker is not valid. Pull to refresh.');
  const [payload, signature] = token.split('.');
  if (!payload || !signature || !safeEqual(signature, sig(payload))) throw bad();
  let c: Cursor;
  try { c = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { throw bad(); }
  if (c.h !== hash) throw bad(); // the filters changed since the first page
  return c;
}

/* ---------- context ---------- */
interface Ctx {
  buyerId: string; districtId: string | null; province: string | null; at: Date; asOf: Date | null;
  unitId: string | null; hasHistory: boolean; otherCategoryId: string | null;
}

/** A guest has no account: this id matches no block and no crop history, so the same queries work unchanged. */
const GUEST_BUYER_ID = '00000000-0000-0000-0000-000000000000';

async function buildCtx(user: AuthUser | null, p: FeedParams, asOf: Date | null): Promise<Ctx> {
  let districtId = p.district ?? null;
  let province: string | null = null;
  if (!districtId && user) {
    const [prof] = await db.select({ d: profiles.districtId }).from(profiles).where(and(eq(profiles.userId, user.id), eq(profiles.role, user.activeRole)));
    districtId = prof?.d ?? null;
  }
  if (districtId) {
    const [d] = await db.select({ province: locations.province }).from(locations).where(eq(locations.id, districtId));
    province = d?.province ?? null;
  }
  let unitId: string | null = null;
  if (p.unit) {
    const [u] = await db.select({ id: units.id }).from(units).where(eq(units.code, p.unit));
    if (!u) throw new AppError('INVALID_FILTER', 400, 'unit: not a known unit');
    unitId = u.id;
  }
  const [h] = user ? await db.select({ b: buyerCropAffinity.buyerUserId }).from(buyerCropAffinity).where(eq(buyerCropAffinity.buyerUserId, user.id)).limit(1) : [];
  const [oc] = await db.select({ id: cropCategories.id }).from(cropCategories).where(eq(cropCategories.key, 'other'));
  return { buyerId: user?.id ?? GUEST_BUYER_ID, districtId, province, at: now(), asOf, unitId, hasHistory: !!h, otherCategoryId: oc?.id ?? null };
}

const list = (items: string[]) => sql.join(items.map((i) => sql`${i}::uuid`), sql`, `);

/** Rules that always apply: only things a buyer may really buy (RF-24 etc.). */
function hardWhere(c: Ctx): SQL[] {
  return [
    sql`l.status = 'active'`,
    sql`l.price_flag = false`,                           // out-of-range prices stay hidden until an admin approves them
    sql`l.expires_at > ${c.at}`,                              // the feed protects itself if the job is late
    sql`s.status = 'active'`,
    sql`vp.review_status = 'approved'`,
    sql`u.status = 'active'`,                                 // suspended, blocked and deactivated vendors vanish at once
    sql`EXISTS (SELECT 1 FROM listing_options o WHERE o.listing_id = l.id AND o.status = 'active' AND o.quantity_available > 0)`,
    sql`NOT EXISTS (SELECT 1 FROM buyer_blocks b WHERE b.buyer_user_id = ${c.buyerId}::uuid AND b.store_id = s.id)`,
  ];
}

function filterWhere(p: FeedParams, c: Ctx, skip?: string): SQL[] {
  const w: SQL[] = [];
  const on = (k: string) => k !== skip;
  if (on('category') && p.category?.length) {
    const other = c.otherCategoryId && p.category.includes(c.otherCategoryId);
    w.push(other ? sql`(c.category_id IN (${list(p.category)}) OR l.crop_id IS NULL)` : sql`c.category_id IN (${list(p.category)})`);
  }
  if (on('crop') && p.crop?.length) w.push(sql`l.crop_id IN (${list(p.crop)})`);
  if (on('freshness') && p.freshness?.length) {
    const left = sql`(l.expires_at - ${c.at}::timestamptz)`;
    const day = (x: number) => sql`(l.shelf_life_days * ${x}::float8 * interval '1 day')`;
    const parts = p.freshness.map((f) =>
      f === 'fresh' ? sql`${left} > ${day(0.66)}`
        : f === 'good' ? sql`(${left} > ${day(0.33)} AND ${left} <= ${day(0.66)})`
          : sql`(${left} > interval '0' AND ${left} <= ${day(0.33)})`);
    w.push(sql`(${sql.join(parts, sql` OR `)})`);
  }
  if (on('unit') && c.unitId) {
    w.push(sql`EXISTS (SELECT 1 FROM listing_options o WHERE o.listing_id = l.id AND o.unit_id = ${c.unitId}::uuid AND o.status = 'active' AND o.quantity_available > 0)`);
  }
  if (on('minPrice') || on('maxPrice')) {
    const min = on('minPrice') ? p.minPrice : undefined;
    const max = on('maxPrice') ? p.maxPrice : undefined;
    if (min !== undefined || max !== undefined) {
      // A price needs a unit (a kg price is not a bag price). Without one, use the crop's default unit.
      const unitCond = c.unitId ? sql`o.unit_id = ${c.unitId}::uuid` : sql`o.unit_id = c.default_unit_id`;
      w.push(sql`EXISTS (SELECT 1 FROM listing_options o WHERE o.listing_id = l.id AND o.status = 'active' AND o.quantity_available > 0 AND ${unitCond}
        ${min !== undefined ? sql`AND o.price_minor >= ${min}` : sql``} ${max !== undefined ? sql`AND o.price_minor <= ${max}` : sql``})`);
    }
  }
  if (on('store') && p.store) w.push(sql`s.id = ${p.store}::uuid`);
  if (on('district') && p.district) w.push(sql`l.district_id = ${p.district}::uuid`);
  if (on('province') && p.province) w.push(sql`d.province = ${p.province}`);
  if (on('minRating') && p.minRating !== undefined) w.push(sql`(coalesce(vs.rating_count, 0) > 0 AND vs.avg_rating >= ${p.minRating})`);
  if (on('topSeller') && p.topSeller) w.push(sql`vs.top_seller = true`);
  if (on('verified') && p.verified) w.push(sql`s.verified = true`);
  if (on('q') && p.q) {
    const like = `%${p.q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    w.push(sql`(c.name_en ILIKE ${like} OR l.custom_crop_name ILIKE ${like} OR s.name ILIKE ${like})`);
  }
  return w;
}

/* ---------- score and sort ---------- */
function nearnessExpr(c: Ctx): SQL {
  if (!c.districtId) return sql`${FEED.nearness.unknown}::float8`;
  return sql`(CASE WHEN l.district_id = ${c.districtId}::uuid THEN ${FEED.nearness.sameDistrict}::float8
    WHEN ${c.province}::text IS NOT NULL AND d.province = ${c.province}::text THEN ${FEED.nearness.sameProvince}::float8 ELSE ${FEED.nearness.elsewhere}::float8 END)`;
}

const interestExpr = (c: Ctx): SQL => (c.hasHistory ? sql`coalesce(bca.score, 0)` : sql`coalesce(cp.score, 0)`);

function finalScore(c: Ctx): SQL {
  return sql`(l.base_score + ${FEED.weights.nearness}::float8 * ${nearnessExpr(c)} + ${FEED.weights.interest}::float8 * ${interestExpr(c)})`;
}

function sortExpr(p: FeedParams, c: Ctx): SQL {
  const unitPrice = sql`(SELECT o.price_minor FROM listing_options o WHERE o.listing_id = l.id AND o.unit_id = ${c.unitId}::uuid AND o.status = 'active' AND o.quantity_available > 0)`;
  switch (p.sort) {
    case 'newest': return sql`extract(epoch from l.published_at)`;
    case 'freshest': return sql`greatest(0, extract(epoch from (l.expires_at - ${c.at}::timestamptz))) / (l.shelf_life_days * 86400.0)`;
    case 'price_low': return sql`(-1 * ${unitPrice})::float8`;
    case 'price_high': return sql`(${unitPrice})::float8`;
    case 'nearest': return sql`(${nearnessExpr(c)} * 100 + ${finalScore(c)})`;
    case 'top_rated': return sql`(CASE WHEN coalesce(vs.rating_count, 0) > 0 THEN vs.bayes_score ELSE 4.0 END * 100 + ${finalScore(c)})`;
    default: return finalScore(c);
  }
}

type Row = {
  id: string; store_id: string; crop_id: string | null; crop_name: string; district_name: string; province: string | null;
  expires_at: Date; shelf_life_days: number; store_name: string; verified: boolean; avg_rating: number | null;
  rating_count: number | null; top_seller: boolean | null; sort_key: string; published_at: Date;
};

const FROM = sql`
  FROM listings l
  JOIN stores s ON s.id = l.store_id
  JOIN vendor_profiles vp ON vp.profile_id = s.vendor_profile_id
  JOIN profiles p ON p.id = vp.profile_id
  JOIN users u ON u.id = p.user_id
  JOIN locations d ON d.id = l.district_id
  LEFT JOIN crops c ON c.id = l.crop_id
  LEFT JOIN vendor_stats vs ON vs.store_id = s.id`;

function joinsFor(c: Ctx): SQL {
  return sql`${FROM}
  LEFT JOIN buyer_crop_affinity bca ON bca.buyer_user_id = ${c.buyerId}::uuid AND bca.crop_id = l.crop_id
  LEFT JOIN crop_popularity cp ON cp.crop_id = l.crop_id`;
}

async function queryRows(p: FeedParams, c: Ctx, opts: { cursor?: Cursor | null; limit: number; onlyListingId?: string; skip?: string }): Promise<Row[]> {
  const where: SQL[] = [...hardWhere(c), ...filterWhere(p, c, opts.skip)];
  if (c.asOf) where.push(sql`l.published_at <= ${c.asOf}`); // listings published after the first page are not shown later in the session
  if (opts.onlyListingId) where.push(sql`l.id = ${opts.onlyListingId}::uuid`);
  if ((p.sort === 'price_low' || p.sort === 'price_high') && c.unitId) {
    where.push(sql`EXISTS (SELECT 1 FROM listing_options o WHERE o.listing_id = l.id AND o.unit_id = ${c.unitId}::uuid AND o.status = 'active' AND o.quantity_available > 0)`);
  }
  const cursorCond = opts.cursor
    ? sql`WHERE (q.sort_key < ${opts.cursor.key}::numeric OR (q.sort_key = ${opts.cursor.key}::numeric AND q.id < ${opts.cursor.id}::uuid))`
    : sql``;
  const res = await db.execute<Row>(sql`
    SELECT * FROM (
      SELECT l.id, l.store_id, l.crop_id, coalesce(c.name_en, l.custom_crop_name) AS crop_name, d.name AS district_name, d.province,
             l.expires_at, l.shelf_life_days, l.published_at, s.name AS store_name, s.verified,
             vs.avg_rating, vs.rating_count, vs.top_seller,
             round((${sortExpr(p, c)})::numeric, 6) AS sort_key
      ${joinsFor(c)}
      WHERE ${sql.join(where, sql` AND `)}
    ) q
    ${cursorCond}
    ORDER BY q.sort_key DESC, q.id DESC
    LIMIT ${opts.limit}`);
  return res.rows;
}

async function countRows(p: FeedParams, c: Ctx, skip: string): Promise<number> {
  const where: SQL[] = [...hardWhere(c), ...filterWhere(p, c, skip)];
  const res = await db.execute<{ n: string }>(sql`SELECT count(*) AS n ${joinsFor(c)} WHERE ${sql.join(where, sql` AND `)}`);
  return Number(res.rows[0].n);
}

/* ---------- diversity (RF-23): move items down, never drop them ---------- */
export function diversify<T extends { store_id: string; crop_id: string | null }>(rows: T[], tailStores: string[] = [], tailCrops: string[] = []): T[] {
  if (rows.length < FEED.diversify.minCandidates && tailStores.length === 0) return rows; // fewer than 10 candidates: skip the rules
  const rest = [...rows];
  const out: T[] = [];
  const stores = [...tailStores];
  const cropsSeen = [...tailCrops];
  const ok = (r: T) => {
    const n = FEED.diversify.maxInRow;
    const lastN = stores.slice(-n);
    const storeRun = lastN.length === n && lastN.every((s) => s === r.store_id);
    const cropCount = r.crop_id ? cropsSeen.slice(-9).filter((x) => x === r.crop_id).length : 0;
    return !storeRun && cropCount < FEED.diversify.maxSameCropIn10;
  };
  while (rest.length) {
    let idx = rest.findIndex(ok);
    if (idx < 0) idx = 0; // nothing fits: keep the order rather than lose an item
    const [r] = rest.splice(idx, 1);
    out.push(r);
    stores.push(r.store_id);
    cropsSeen.push(r.crop_id ?? '');
  }
  return out;
}

/* ---------- cards ---------- */
type StockState = 'in_stock' | 'few_left';

async function buildCards(rows: Row[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const opts = await db.select({ o: listingOptions, unit: units }).from(listingOptions)
    .innerJoin(units, eq(units.id, listingOptions.unitId))
    .where(and(inArray(listingOptions.listingId, ids), eq(listingOptions.status, 'active'), sql`${listingOptions.quantityAvailable} > 0`));
  const photos = await db.select().from(listingPhotos).where(and(inArray(listingPhotos.listingId, ids), eq(listingPhotos.sortOrder, 0)));
  return rows.map((r) => {
    const mine = opts.filter((x) => x.o.listingId === r.id).sort((a, b) => a.o.priceMinor - b.o.priceMinor);
    const cheapest = mine[0];
    const fr = freshness(new Date(r.expires_at), r.shelf_life_days);
    const photo = photos.find((p) => p.listingId === r.id);
    const stockState: StockState = fromStored(cheapest.o.quantityAvailable, cheapest.unit.scale) <= FEED.fewLeftUnits ? 'few_left' : 'in_stock';
    return {
      type: 'listing' as const, id: r.id,
      crop: { id: r.crop_id, name: r.crop_name },
      photoThumbUrl: photo ? photoUrl(photo.thumbKey, photo.externalUrl) : null,
      store: {
        id: r.store_id, name: r.store_name, verified: r.verified, topSeller: !!r.top_seller,
        rating: r.rating_count ? { average: Math.round((r.avg_rating ?? 0) * 10) / 10, count: r.rating_count } : null,
      },
      district: r.district_name,
      freshness: { label: fr.label, daysLeft: fr.daysLeft },
      cheapest: { unit: cheapest.unit.code, priceMinor: cheapest.o.priceMinor, piecesPerSet: cheapest.o.piecesPerSet, stockState },
      otherUnits: mine.slice(1).map((x) => x.unit.code),
    };
  });
}

export type ListingCard = Awaited<ReturnType<typeof buildCards>>[number];

/* ---------- promo slots (RF-27) ---------- */
async function promoItems(p: FeedParams, c: Ctx, placement: string, used: Set<string>) {
  for (const promo of await activePromotions(placement)) {
    if (used.has(promo.id)) continue;
    if (promo.type === 'sponsored_listing' && promo.targetListingId) {
      // the listing must pass the same hard rules AND the buyer's filters (a Fruit filter never shows a cassava ad)
      const [row] = await queryRows(p, { ...c, asOf: null }, { limit: 1, onlyListingId: promo.targetListingId });
      if (!row) continue;
      const [card] = await buildCards([row]);
      used.add(promo.id);
      return { item: { type: 'promo' as const, sponsored: true as const, promoId: promo.id, promoType: promo.type, title: promo.title, listing: card }, promoId: promo.id };
    }
    if (promo.type === 'store_spotlight' && promo.targetStoreId) {
      const [s] = await db.select({ id: stores.id, name: stores.name, verified: stores.verified, status: stores.status, userStatus: users.status, review: vendorProfiles.reviewStatus, rc: vendorStats.ratingCount, avg: vendorStats.avgRating, top: vendorStats.topSeller })
        .from(stores).innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
        .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).innerJoin(users, eq(users.id, profiles.userId))
        .leftJoin(vendorStats, eq(vendorStats.storeId, stores.id)).where(eq(stores.id, promo.targetStoreId));
      if (!s || s.status !== 'active' || s.userStatus !== 'active' || s.review !== 'approved') continue;
      used.add(promo.id);
      return { item: {
        type: 'promo' as const, sponsored: true as const, promoId: promo.id, promoType: promo.type, title: promo.title,
        store: { id: s.id, name: s.name, verified: s.verified, topSeller: !!s.top, rating: s.rc ? { average: Math.round((s.avg ?? 0) * 10) / 10, count: s.rc } : null },
      }, promoId: promo.id };
    }
  }
  return null;
}

/* ---------- the feed ---------- */
/** user is null for a guest: the feed is the same, without blocks or history, and no usage event is recorded. */
export async function getFeed(user: AuthUser | null, p: FeedParams) {
  const hash = filterHash(p);
  if (!p.cursor && user) void track({ id: user.id, role: user.activeRole }, 'feed_viewed');
  const cursor = p.cursor ? readCursor(p.cursor, hash) : null;
  const t = now();
  const c = await buildCtx(user, p, cursor ? new Date(cursor.asOf) : t);
  const rows = await queryRows(p, c, { cursor, limit: p.limit });
  const ordered = diversify(rows, cursor?.tailStores, cursor?.tailCrops);
  const cards = await buildCards(ordered);

  // promo slots: fixed positions, always labelled Sponsored, never the same promo twice on a page
  const items: Array<ListingCard | NonNullable<Awaited<ReturnType<typeof promoItems>>>['item']> = [...cards];
  const used = new Set<string>();
  const shown: string[] = [];
  for (const slot of FEED.promoSlots) {
    if (items.length < slot - 1) continue;
    const promo = await promoItems(p, c, `feed_slot_${slot}`, used);
    if (promo) { items.splice(slot - 1, 0, promo.item); shown.push(promo.promoId); }
  }
  if (shown.length) await db.execute(sql`UPDATE promotions SET impressions = impressions + 1 WHERE id IN (${list(shown)})`);

  const last = rows[rows.length - 1];
  const nextCursor = rows.length === p.limit && last
    ? signCursor({
      asOf: c.asOf!.toISOString(), key: last.sort_key, id: last.id, h: hash,
      tailStores: ordered.slice(-FEED.diversify.maxInRow).map((r) => r.store_id), tailCrops: ordered.slice(-9).map((r) => r.crop_id ?? ''),
    })
    : null;

  const result: { items: typeof items; nextCursor: string | null; suggestions?: Array<{ remove: string; count: number }> } = { items, nextCursor };
  if (!cursor && !rows.length) {
    const active = FILTER_KEYS.filter((k) => p[k] !== undefined && !(k === 'minPrice' || k === 'maxPrice') );
    const priceActive = p.minPrice !== undefined || p.maxPrice !== undefined;
    const candidates: string[] = [...active, ...(priceActive ? ['minPrice'] : [])];
    const sugg: Array<{ remove: string; count: number }> = [];
    for (const k of candidates) {
      const n = await countRows(p, c, k === 'minPrice' ? 'minPrice' : k);
      if (n > 0) sugg.push({ remove: k === 'minPrice' ? 'price' : k, count: n });
    }
    result.suggestions = sugg.sort((a, b) => b.count - a.count).slice(0, 3);
  }
  return result;
}

/* ---------- buyer view of one listing ---------- */
export async function buyerListingDetail(user: AuthUser | null, listingId: string) {
  const c = await buildCtx(user, feedQuery.parse({}), null);
  const rows = await queryRows(feedQuery.parse({}), c, { limit: 1, onlyListingId: idSchema.parse(listingId) });
  if (!rows.length) throw NotFound('Listing not found.');
  const row = rows[0];
  const [l] = await db.select().from(listings).where(eq(listings.id, listingId));
  const opts = await db.select({ o: listingOptions, unit: units }).from(listingOptions)
    .innerJoin(units, eq(units.id, listingOptions.unitId))
    .where(and(eq(listingOptions.listingId, listingId), sql`${listingOptions.status} <> 'hidden'`));
  const photos = await db.select().from(listingPhotos).where(eq(listingPhotos.listingId, listingId)).orderBy(listingPhotos.sortOrder);
  const extras = await db.select({ field: extraFieldDefs.label, value: extraFieldOptions.label }).from(listingExtraValues)
    .innerJoin(extraFieldDefs, eq(extraFieldDefs.id, listingExtraValues.defId))
    .innerJoin(extraFieldOptions, eq(extraFieldOptions.id, listingExtraValues.optionId)).where(eq(listingExtraValues.listingId, listingId));
  const [st] = await db.select().from(stores).where(eq(stores.id, l.storeId));
  const [stats] = await db.select().from(vendorStats).where(eq(vendorStats.storeId, l.storeId));
  const fr = freshness(l.expiresAt, l.shelfLifeDays);
  const daysAgo = Math.max(0, Math.round((new Date(now().toISOString().slice(0, 10)).getTime() - new Date(`${l.harvestedOn}T00:00:00Z`).getTime()) / 86_400_000));
  return {
    id: l.id,
    crop: { id: l.cropId, name: row.crop_name },
    district: row.district_name,
    harvestedDaysAgo: daysAgo,
    freshness: { label: fr.label, daysLeft: fr.daysLeft },
    description: l.description,
    extras,
    photos: photos.map((x) => ({ url: photoUrl(x.storageKey, x.externalUrl), thumbUrl: photoUrl(x.thumbKey, x.externalUrl) })),
    options: opts.map(({ o, unit }) => ({
      id: o.id, unit: { code: unit.code, name: unit.name }, priceMinor: o.priceMinor, piecesPerSet: o.piecesPerSet, note: o.note,
      minOrderQty: fromStored(o.minOrderQty, unit.scale),
      stockState: o.quantityAvailable <= 0 || o.status !== 'active' ? 'sold_out' : fromStored(o.quantityAvailable, unit.scale) <= FEED.fewLeftUnits ? 'few_left' : 'in_stock',
    })),
    store: {
      id: st.id, name: st.name, verified: st.verified, memberSince: st.createdAt, topSeller: !!stats?.topSeller,
      offersPickup: st.offersPickup, offersDelivery: st.offersDelivery,
      rating: stats?.ratingCount ? { average: Math.round(stats.avgRating * 10) / 10, count: stats.ratingCount } : null,
    },
  };
}
