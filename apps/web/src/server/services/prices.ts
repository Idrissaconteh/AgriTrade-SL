// server/services/prices.ts
// Market prices (E1). An admin with prices.manage records what a crop costs in a market (a low and a high for one unit, on a day).
// The Price Board shows the latest price per crop, market and unit. "Typical" = the middle of low and high (Q13, proposed rule).
// A price older than the setting price_stale_days is shown as old (Q1). An admin may edit or delete a price, both with a reason;
// the audit log keeps the old values, so the history stays honest. One price per market, crop, unit and day.
// Everyone may read the board; only admins write.
import { and, asc, desc, eq, gte, lte, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { crops, locations, markets, marketPrices, priceAlerts, units } from '@/server/db/schema';
import { Conflict, Invalid, NotFound } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { addDays, now } from '@/server/lib/time';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { notify } from './notifications';
import { listCrops, listDistricts, listUnits } from './catalog';
import { getSettingValues } from './settings';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use the form 2026-10-01');
const todayStr = () => now().toISOString().slice(0, 10);
export const typicalOf = (low: number, high: number) => Math.round((low + high) / 2);

export const marketInput = z.object({ name: z.string().trim().min(2).max(80), districtId: idSchema }).strict();
export const priceInput = z.object({
  marketId: idSchema, cropId: idSchema, unitId: idSchema,
  lowMinor: z.number().int().min(1).max(1_000_000_000), highMinor: z.number().int().min(1).max(1_000_000_000),
  observedOn: day, source: z.enum(['admin', 'collector', 'import']).optional(),
}).strict();
export const alertInput = z.object({
  cropId: idSchema, unitId: idSchema,
  direction: z.enum(['above', 'below']).nullable().optional(), thresholdMinor: z.number().int().min(1).max(1_000_000_000).nullable().optional(),
}).strict().refine((v) => !v.direction || !!v.thresholdMinor, { message: 'Choose a price to compare with', path: ['thresholdMinor'] });

/* ---------- markets ---------- */
export async function listMarkets() {
  return db.select({ id: markets.id, name: markets.name, districtId: markets.locationId, district: locations.name })
    .from(markets).innerJoin(locations, eq(locations.id, markets.locationId)).orderBy(asc(locations.name), asc(markets.name));
}

export async function createMarket(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = marketInput.parse(raw);
  const [d] = await db.select({ id: locations.id }).from(locations).where(and(eq(locations.id, input.districtId), eq(locations.type, 'district')));
  if (!d) throw Invalid('Choose a district from the list.');
  return db.transaction(async (tx) => {
    const dupe = await tx.select({ id: markets.id }).from(markets).where(and(eq(markets.locationId, input.districtId), sql`lower(${markets.name}) = lower(${input.name})`));
    if (dupe.length) throw Conflict('MARKET_EXISTS', 'That market is already in the list.');
    const [row] = await tx.insert(markets).values({ name: input.name, locationId: input.districtId }).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: 'market.create', targetType: 'market', targetId: row.id, after: row, ip: meta.ip, userAgent: meta.userAgent });
    return row;
  });
}

/* ---------- recording ---------- */
/** Check one price entry and load the market, crop and unit it names. Shared by "record" and "edit". */
async function checkPriceInput(input: z.infer<typeof priceInput>) {
  if (input.highMinor < input.lowMinor) throw Invalid('The highest price cannot be lower than the lowest price.');
  if (input.observedOn > todayStr()) throw Invalid('The date cannot be in the future.');
  if (input.observedOn < addDays(now(), -366).toISOString().slice(0, 10)) throw Invalid('The date is too far in the past.');
  const [[m], [c], [u]] = await Promise.all([
    db.select({ id: markets.id, name: markets.name }).from(markets).where(eq(markets.id, input.marketId)),
    db.select({ id: crops.id, name: crops.nameEn }).from(crops).where(eq(crops.id, input.cropId)),
    db.select({ id: units.id, name: units.name }).from(units).where(eq(units.id, input.unitId)),
  ]);
  if (!m) throw NotFound('Market not found.');
  if (!c) throw NotFound('Crop not found.');
  if (!u) throw NotFound('Unit not found.');
  return { m, c, u };
}

/**
 * One price per market, crop, unit of sale and day. A second one is refused with a pointer to the existing one, so the
 * admin edits it instead. The advisory lock makes two admins saving the same entry at the same moment safe (no unique
 * index is used because older data may already hold repeats).
 */
async function assertNoDuplicate(tx: DbOrTx, k: { marketId: string; cropId: string; unitId: string; observedOn: string }, exceptId?: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`price|${k.marketId}|${k.cropId}|${k.unitId}|${k.observedOn}`}))`);
  const [dupe] = await tx.select({ id: marketPrices.id }).from(marketPrices).where(and(
    eq(marketPrices.marketId, k.marketId), eq(marketPrices.cropId, k.cropId), eq(marketPrices.unitId, k.unitId), eq(marketPrices.observedOn, k.observedOn),
    exceptId ? ne(marketPrices.id, exceptId) : undefined,
  )).limit(1);
  if (dupe) throw Conflict('PRICE_EXISTS', 'A price for this market, crop, unit of sale and date is already recorded. Edit that one instead.');
}

export async function recordPrice(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = priceInput.parse(raw);
  const { m, c, u } = await checkPriceInput(input);
  const row = await db.transaction(async (tx) => {
    await assertNoDuplicate(tx, input);
    const [r] = await tx.insert(marketPrices).values({
      marketId: m.id, cropId: c.id, unitId: u.id, lowMinor: input.lowMinor, highMinor: input.highMinor,
      observedOn: input.observedOn, source: input.source ?? 'admin', recordedById: admin.id,
    }).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: 'price.record', targetType: 'market_price', targetId: r.id, after: r, ip: meta.ip, userAgent: meta.userAgent });
    return r;
  });
  await fireAlerts({ cropId: c.id, cropName: c.name, unitId: u.id, unitName: u.name, marketName: m.name, typicalMinor: typicalOf(row.lowMinor, row.highMinor) });
  return row;
}

export const priceEditInput = priceInput.omit({ source: true }).extend({ reason: z.string().trim().min(10, 'Please give a reason (at least 10 characters).').max(300) }).strict();

/** Correct a recorded price. The old values are kept in the audit log (before and after), with the reason. */
export async function updatePrice(admin: AdminUser, id: string, raw: unknown, meta: ReqMeta) {
  const { reason, ...input } = priceEditInput.parse(raw);
  const priceId = idSchema.parse(id);
  const { m, c, u } = await checkPriceInput(input);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(marketPrices).where(eq(marketPrices.id, priceId)).for('update');
    if (!before) throw NotFound('Price not found.');
    await assertNoDuplicate(tx, input, priceId);
    const [after] = await tx.update(marketPrices).set({
      marketId: m.id, cropId: c.id, unitId: u.id, lowMinor: input.lowMinor, highMinor: input.highMinor, observedOn: input.observedOn,
    }).where(eq(marketPrices.id, priceId)).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: 'price.update', targetType: 'market_price', targetId: priceId, reason, before, after, ip: meta.ip, userAgent: meta.userAgent });
    return after;
  });
}

export async function deletePrice(admin: AdminUser, id: string, reasonRaw: unknown, meta: ReqMeta) {
  const reason = z.string().trim().min(10, 'Please give a reason (at least 10 characters).').max(300).parse(reasonRaw);
  return db.transaction(async (tx) => {
    const [row] = await tx.delete(marketPrices).where(eq(marketPrices.id, idSchema.parse(id))).returning();
    if (!row) throw NotFound('Price not found.');
    await recordAudit(tx, { adminUserId: admin.id, action: 'price.delete', targetType: 'market_price', targetId: row.id, reason, before: row, ip: meta.ip, userAgent: meta.userAgent });
    return { ok: true };
  });
}

/** Tell the people whose alert fits this new price. One notice per alert. */
async function fireAlerts(p: { cropId: string; cropName: string; unitId: string; unitName: string; marketName: string; typicalMinor: number }) {
  const alerts = await db.select().from(priceAlerts).where(and(eq(priceAlerts.cropId, p.cropId), eq(priceAlerts.unitId, p.unitId), eq(priceAlerts.active, true))).limit(2000);
  for (const a of alerts) {
    const hit = !a.direction || (a.direction === 'above' && p.typicalMinor >= (a.thresholdMinor ?? Infinity)) || (a.direction === 'below' && p.typicalMinor <= (a.thresholdMinor ?? 0));
    if (!hit) continue;
    await notify(db, a.userId, 'price_alert', { alertId: a.id, cropId: p.cropId, cropName: p.cropName, unitName: p.unitName, marketName: p.marketName, typicalMinor: p.typicalMinor });
  }
}

/* ---------- the Price Board ---------- */
export interface BoardRow {
  cropId: string; cropName: string; marketId: string; marketName: string; districtId: string; district: string;
  unitId: string; unitName: string; lowMinor: number; highMinor: number; typicalMinor: number; observedOn: string; stale: boolean;
  /** change of the typical price since the one before it, in percent; null when there is no earlier price */
  changePct: number | null;
}

export async function board(q: { cropId?: string; marketId?: string; districtId?: string } = {}): Promise<BoardRow[]> {
  const { price_stale_days } = await getSettingValues();
  const r = await db.execute<{
    crop_id: string; crop_name: string; market_id: string; market_name: string; district_id: string; district: string; unit_id: string; unit_name: string;
    low_minor: number; high_minor: number; observed_on: string; rn: number;
  }>(sql`
    select * from (
      select mp.crop_id, c.name_en as crop_name, mp.market_id, m.name as market_name, l.id as district_id, l.name as district,
             mp.unit_id, u.name as unit_name, mp.low_minor, mp.high_minor, mp.observed_on::text as observed_on,
             row_number() over (partition by mp.crop_id, mp.market_id, mp.unit_id order by mp.observed_on desc, mp.created_at desc) as rn
      from market_prices mp
      join crops c on c.id = mp.crop_id
      join markets m on m.id = mp.market_id
      join locations l on l.id = m.location_id
      join units u on u.id = mp.unit_id
      where true
        ${q.cropId ? sql`and mp.crop_id = ${idSchema.parse(q.cropId)}` : sql``}
        ${q.marketId ? sql`and mp.market_id = ${idSchema.parse(q.marketId)}` : sql``}
        ${q.districtId ? sql`and l.id = ${idSchema.parse(q.districtId)}` : sql``}
    ) x where rn <= 2 order by crop_name, market_name, unit_name, rn limit 1000`);
  const cutoff = addDays(now(), -price_stale_days).toISOString().slice(0, 10);
  const out: BoardRow[] = [];
  const prevOf = new Map<string, number>();
  for (const x of r.rows) if (Number(x.rn) === 2) prevOf.set(`${x.crop_id}|${x.market_id}|${x.unit_id}`, typicalOf(x.low_minor, x.high_minor));
  for (const x of r.rows) {
    if (Number(x.rn) !== 1) continue;
    const typical = typicalOf(x.low_minor, x.high_minor);
    const prev = prevOf.get(`${x.crop_id}|${x.market_id}|${x.unit_id}`);
    out.push({
      cropId: x.crop_id, cropName: x.crop_name, marketId: x.market_id, marketName: x.market_name, districtId: x.district_id, district: x.district,
      unitId: x.unit_id, unitName: x.unit_name, lowMinor: x.low_minor, highMinor: x.high_minor, typicalMinor: typical, observedOn: x.observed_on,
      stale: x.observed_on < cutoff, changePct: prev ? Math.round(((typical - prev) / prev) * 1000) / 10 : null,
    });
  }
  return out;
}

export async function history(q: { cropId: string; unitId: string; marketId?: string; from?: string; to?: string }) {
  const from = q.from ? day.parse(q.from) : addDays(now(), -90).toISOString().slice(0, 10);
  const to = q.to ? day.parse(q.to) : todayStr();
  const rows = await db.select({
    id: marketPrices.id, observedOn: marketPrices.observedOn, lowMinor: marketPrices.lowMinor, highMinor: marketPrices.highMinor,
    marketId: marketPrices.marketId, marketName: markets.name,
  }).from(marketPrices).innerJoin(markets, eq(markets.id, marketPrices.marketId)).where(and(
    eq(marketPrices.cropId, idSchema.parse(q.cropId)), eq(marketPrices.unitId, idSchema.parse(q.unitId)),
    q.marketId ? eq(marketPrices.marketId, idSchema.parse(q.marketId)) : undefined,
    gte(marketPrices.observedOn, from), lte(marketPrices.observedOn, to),
  )).orderBy(asc(marketPrices.observedOn), asc(marketPrices.createdAt)).limit(400);
  return rows.map((r) => ({ ...r, typicalMinor: typicalOf(r.lowMinor, r.highMinor) }));
}

/** Admin list of the newest recorded prices (so a wrong one can be found and deleted). */
export async function recentPrices(limit = 100) {
  return db.select({
    id: marketPrices.id, marketId: marketPrices.marketId, cropId: marketPrices.cropId, unitId: marketPrices.unitId,
    cropName: crops.nameEn, marketName: markets.name, unitName: units.name, lowMinor: marketPrices.lowMinor, highMinor: marketPrices.highMinor,
    observedOn: marketPrices.observedOn, source: marketPrices.source, createdAt: marketPrices.createdAt,
  }).from(marketPrices).innerJoin(crops, eq(crops.id, marketPrices.cropId)).innerJoin(markets, eq(markets.id, marketPrices.marketId))
    .innerJoin(units, eq(units.id, marketPrices.unitId)).orderBy(desc(marketPrices.createdAt)).limit(Math.min(limit, 200));
}

/** How many crop, market and unit combinations have no price newer than the stale limit (admin home page). */
export async function stalePriceCount(): Promise<number> {
  const { price_stale_days } = await getSettingValues();
  const cutoff = addDays(now(), -price_stale_days).toISOString().slice(0, 10);
  const r = await db.execute<{ n: number }>(sql`
    select count(*)::int as n from (
      select max(observed_on) as last from market_prices group by crop_id, market_id, unit_id
    ) x where x.last < ${cutoff}`);
  return r.rows[0].n;
}

/* ---------- alerts ---------- */
export async function createAlert(user: AuthUser, raw: unknown) {
  const input = alertInput.parse(raw);
  const mine = await db.select({ id: priceAlerts.id }).from(priceAlerts).where(eq(priceAlerts.userId, user.id));
  if (mine.length >= 20) throw Conflict('TOO_MANY_ALERTS', 'You can keep up to 20 price alerts. Remove one first.');
  const [row] = await db.insert(priceAlerts).values({
    userId: user.id, cropId: input.cropId, unitId: input.unitId, direction: input.direction ?? null, thresholdMinor: input.thresholdMinor ?? null,
  }).returning();
  return row;
}

export async function listAlerts(user: AuthUser) {
  return db.select({
    id: priceAlerts.id, cropId: priceAlerts.cropId, cropName: crops.nameEn, unitId: priceAlerts.unitId, unitName: units.name,
    direction: priceAlerts.direction, thresholdMinor: priceAlerts.thresholdMinor, active: priceAlerts.active,
  }).from(priceAlerts).innerJoin(crops, eq(crops.id, priceAlerts.cropId)).innerJoin(units, eq(units.id, priceAlerts.unitId))
    .where(eq(priceAlerts.userId, user.id)).orderBy(desc(priceAlerts.createdAt));
}

export async function deleteAlert(user: AuthUser, id: string) {
  const r = await db.delete(priceAlerts).where(and(eq(priceAlerts.id, idSchema.parse(id)), eq(priceAlerts.userId, user.id))).returning({ id: priceAlerts.id });
  if (!r.length) throw NotFound('Alert not found.');
  return { ok: true };
}

/** Everything the admin "record a price" form needs, in one call (so it works with prices.manage alone). */
export async function priceOptions() {
  const [cropRows, unitRows, districtRows, marketRows] = await Promise.all([
    listCrops(), listUnits(), listDistricts(), listMarkets(),
  ]);
  return {
    crops: cropRows.map((c) => ({ id: c.id, name: c.nameEn, unitIds: c.unitIds })),
    units: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
    districts: districtRows,
    markets: marketRows,
  };
}
