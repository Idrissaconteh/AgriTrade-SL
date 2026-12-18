// The public Price Board: what crops cost in the markets, newest price first. Server rendered, no scripts, no images (light on slow phones).
import type { Metadata } from 'next';
import Link from 'next/link';
import { board, listMarkets } from '@/server/services/prices';
import { listDistricts } from '@/server/services/catalog';
import '../price-board.css';
import { Brand } from '../brand';
import { sle, when } from '../price-format';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'AgriTrade SL Price Board', description: 'Market prices for crops in Sierra Leone.' };

type Props = { searchParams: Promise<{ district?: string }> };

export default async function PriceBoard({ searchParams }: Props) {
  const { district } = await searchParams;
  const [districts, marketList] = await Promise.all([listDistricts(), listMarkets()]);
  const active = districts.find((d) => d.id === district)?.id;
  const rows = await board({ districtId: active });
  const withMarkets = new Set(marketList.map((m) => m.districtId));
  const shown = districts.filter((d) => withMarkets.has(d.id));
  return (
    <main className="pb">
      <Brand />
      <h1>Market prices</h1>
      <p className="sub">What crops cost in the markets. Each price is a low and a high for one unit, on the day it was seen.</p>
      <nav aria-label="Choose a district">
        <Link href="/prices" aria-current={!active}>All districts</Link>
        {shown.map((d) => <Link key={d.id} href={`/prices?district=${d.id}`} aria-current={active === d.id}>{d.name}</Link>)}
      </nav>
      {rows.length === 0 ? <p className="empty">No prices yet. Please check again soon.</p> : (
        <div className="cards">
          {rows.map((r) => (
            <Link key={`${r.cropId}${r.marketId}${r.unitId}`} className="card" href={`/prices/${r.cropId}?unit=${r.unitId}&market=${r.marketId}`}>
              <div className="crop"><span>{r.cropName}</span>{r.stale ? <span className="old">old</span> : null}</div>
              <div className="price">{sle(r.lowMinor)} to {sle(r.highMinor)} <small>per {r.unitName.toLowerCase()}</small></div>
              <div className="meta">
                <span>{r.marketName}, {r.district} · {when(r.observedOn)}</span>
                {r.changePct === null || r.changePct === 0 ? null : <span className={r.changePct > 0 ? 'up' : 'down'}>{r.changePct > 0 ? '+' : ''}{r.changePct}%</span>}
              </div>
            </Link>
          ))}
        </div>
      )}
      <footer>Prices are readings from the market and may differ from what a seller asks. Get the app to buy and sell fresh produce.</footer>
    </main>
  );
}
