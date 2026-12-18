// Price history for one crop, one unit and (optionally) one market, as a small SVG chart plus a table. No scripts.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { crops, markets, units } from '@/server/db/schema';
import { board, history } from '@/server/services/prices';
import '../../price-board.css';
import { Brand } from '../../brand';
import { sle, when } from '../../price-format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Price history, AgriTrade SL' };

type Props = { params: Promise<{ cropId: string }>; searchParams: Promise<{ unit?: string; market?: string }> };

function Chart({ points }: { points: Array<{ day: string; low: number; high: number; typical: number }> }) {
  const W = 640, H = 220, P = 36;
  const lo = Math.min(...points.map((p) => p.low)); const hi = Math.max(...points.map((p) => p.high));
  const span = Math.max(hi - lo, 1);
  const x = (i: number) => P + (points.length === 1 ? (W - 2 * P) / 2 : (i * (W - 2 * P)) / (points.length - 1));
  const y = (v: number) => H - P - ((v - lo) / span) * (H - 2 * P);
  const band = [...points.map((p, i) => `${x(i)},${y(p.high)}`), ...points.map((p, i) => `${x(points.length - 1 - i)},${y(points[points.length - 1 - i].low)}`)].join(' ');
  const line = points.map((p, i) => `${x(i)},${y(p.typical)}`).join(' ');
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Typical price from ${sle(points[0].typical)} to ${sle(points[points.length - 1].typical)}`}>
      <polygon points={band} fill="#cfe8d5" />
      <polyline points={line} fill="none" stroke="#1b7f3b" strokeWidth="3" />
      {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.typical)} r="4" fill="#1b7f3b" />)}
      <text x={P} y={16} fontSize="12" fill="#4a5a4d">{sle(hi)}</text>
      <text x={P} y={H - 8} fontSize="12" fill="#4a5a4d">{sle(lo)}</text>
      <text x={W - P} y={H - 8} fontSize="12" fill="#4a5a4d" textAnchor="end">{when(points[points.length - 1].day)}</text>
      <text x={P + 60} y={H - 8} fontSize="12" fill="#4a5a4d">{when(points[0].day)}</text>
    </svg>
  );
}

export default async function History({ params, searchParams }: Props) {
  const { cropId } = await params;
  const sp = await searchParams;
  if (!z.string().uuid().safeParse(cropId).success) notFound();
  const [crop] = await db.select({ name: crops.nameEn }).from(crops).where(eq(crops.id, cropId));
  if (!crop) notFound();
  const options = await board({ cropId });
  if (!options.length) notFound();
  const unitId = options.find((o) => o.unitId === sp.unit)?.unitId ?? options[0].unitId;
  const marketId = options.find((o) => o.marketId === sp.market && o.unitId === unitId)?.marketId;
  const [unit] = await db.select({ name: units.name }).from(units).where(eq(units.id, unitId));
  const [market] = marketId ? await db.select({ name: markets.name }).from(markets).where(eq(markets.id, marketId)) : [];
  const rows = await history({ cropId, unitId, marketId });
  const unitsHere = [...new Map(options.map((o) => [o.unitId, o.unitName])).entries()];
  const marketsHere = [...new Map(options.filter((o) => o.unitId === unitId).map((o) => [o.marketId, o.marketName])).entries()];
  return (
    <main className="pb">
      <Brand />
      <p><Link href="/prices">‹ All prices</Link></p>
      <h1>{crop.name}</h1>
      <p className="sub">Unit of sale: {unit?.name.toLowerCase()}{market ? ` in ${market.name}` : ' in all markets'}, last 90 days.</p>
      <nav aria-label="Unit">
        {unitsHere.map(([id, name]) => <Link key={id} href={`/prices/${cropId}?unit=${id}`} aria-current={id === unitId}>{name}</Link>)}
      </nav>
      <nav aria-label="Market">
        <Link href={`/prices/${cropId}?unit=${unitId}`} aria-current={!marketId}>All markets</Link>
        {marketsHere.map(([id, name]) => <Link key={id} href={`/prices/${cropId}?unit=${unitId}&market=${id}`} aria-current={id === marketId}>{name}</Link>)}
      </nav>
      {rows.length === 0 ? <p className="empty">No prices in the last 90 days.</p> : (
        <>
          <Chart points={rows.map((r) => ({ day: r.observedOn, low: r.lowMinor, high: r.highMinor, typical: r.typicalMinor }))} />
          <table>
            <thead><tr><th>Day</th><th>Market</th><th>Low</th><th>High</th></tr></thead>
            <tbody>{[...rows].reverse().map((r) => <tr key={r.id}><td>{when(r.observedOn)}</td><td>{r.marketName}</td><td className="num">{sle(r.lowMinor)}</td><td className="num">{sle(r.highMinor)}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </main>
  );
}
