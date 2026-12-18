// server/services/vendorSales.ts
// The vendor's sales for the dashboard chart: produce sold per day over the last 7 or 30 days, compared with the period before.
// "Sales" is what the buyers paid for the produce itself (discounts taken off, delivery fees not counted: that is shown separately).
import { and, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { orders, profiles, stores } from '@/server/db/schema';
import { Forbidden, NotFound } from '@/server/lib/errors';
import { addDays, now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';

export const salesQuery = z.object({ days: z.union([z.literal(7), z.literal(30)]).default(7) });
const PAID = ['paid', 'fulfilled', 'completed', 'disputed', 'refund_pending'] as const;

export async function salesSummary(user: AuthUser, daysRaw: unknown) {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors have sales.');
  const { days } = salesQuery.parse({ days: Number(daysRaw ?? 7) });
  const [store] = await db.select({ id: stores.id }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId))
    .where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!store) throw NotFound('You have no store yet.');

  const today = now().toISOString().slice(0, 10);
  const start = addDays(new Date(`${today}T00:00:00Z`), -(days - 1));
  const prevStart = addDays(start, -days);
  const rows = await db.select({
    day: sql<string>`to_char(${orders.paidAt} at time zone 'UTC', 'YYYY-MM-DD')`,
    sales: sql<string>`coalesce(sum(${orders.subtotalMinor} - ${orders.discountMinor}), 0)::text`,
    n: sql<number>`count(*)::int`,
  }).from(orders).where(and(eq(orders.storeId, store.id), inArray(orders.status, PAID), gte(orders.paidAt, prevStart), lt(orders.paidAt, addDays(new Date(`${today}T00:00:00Z`), 1))))
    .groupBy(sql`1`);
  const byDay = new Map(rows.map((r) => [r.day, { sales: Number(r.sales), n: r.n }]));
  const series = Array.from({ length: days }, (_, i) => {
    const d = addDays(start, i).toISOString().slice(0, 10);
    return { date: d, salesMinor: byDay.get(d)?.sales ?? 0, orders: byDay.get(d)?.n ?? 0 };
  });
  let previous = 0;
  for (let i = 0; i < days; i++) previous += byDay.get(addDays(prevStart, i).toISOString().slice(0, 10))?.sales ?? 0;
  const total = series.reduce((a, d) => a + d.salesMinor, 0);
  const count = series.reduce((a, d) => a + d.orders, 0);
  return {
    days, series, totalMinor: total, orders: count, averageOrderMinor: count ? Math.round(total / count) : 0,
    // percent change against the period before; null when there is nothing to compare with
    changePercent: previous > 0 ? Math.round(((total - previous) / previous) * 1000) / 10 : null,
  };
}
