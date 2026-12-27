'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../_lib/api';
import { OSMMap } from '../_components/OSMMap';
import { PriceControlPanel } from '../price-control/page';
import { ListingsPanel } from '../listings/page';
import { SupportCasesPanel } from '../support/page';
import { Btn, Card, Notice, PageHeader, StatusBadge, Tabs, useAction, useLoad } from '../_components/ui';

interface StoreRow {
  vendorProfileId: string; displayName: string; storeId: string | null; storeName: string | null; storeStatus: string | null;
  verified: boolean | null; district: string | null; address: string | null; latitude: number | null; longitude: number | null;
  locationLabel: string | null; locationConfidence: number | null; locationPrecision: string | null; locationApprovedAt: string | null;
}
type View = 'stores' | 'flags' | 'limits' | 'troubleshooting';

export default function StoresPage() {
  const { data, error, reload } = useLoad<{ items: StoreRow[] }>('/api/admin/vendors?status=approved');
  const flagged = useLoad<{ items: unknown[] }>('/api/admin/listings?filter=flagged&limit=50');
  const limits = useLoad<{ items: Array<{ minMinor: number | null }> }>('/api/admin/price-control');
  const support = useLoad<{ items: unknown[] }>('/api/admin/support-cases?status=open');
  const [view, setView] = useState<View>('stores');
  const [selected, setSelected] = useState<StoreRow | null>(null);
  const act = useAction(reload);
  const stores = data?.items ?? [];

  async function locate(v: StoreRow) {
    const result = await api<{ candidate: { latitude: number; longitude: number; label: string; confidence: number; precision: string } | null }>(
      `/api/admin/vendors/${v.vendorProfileId}/location`, { method: 'POST', body: { refresh: true } },
    );
    if (!result.candidate) throw new Error('OpenStreetMap could not find this address. Add a nearby town, chiefdom, or landmark.');
    setSelected({ ...v, ...result.candidate });
  }

  async function togglePublished(v: StoreRow) {
    const published = !v.locationApprovedAt;
    await api(`/api/admin/vendors/${v.vendorProfileId}/location`, { method: 'POST', body: { approved: published } });
    setSelected({ ...v, locationApprovedAt: published ? new Date().toISOString() : null });
  }

  return <>
    <PageHeader title="Vendors, stores & controls" subtitle="Manage the vendor-owned store, publish its map point, and keep price exceptions under one marketplace workspace."
      actions={<Link className="btn primary" href="/admin/vendors">Review vendor applications</Link>} />
    {error ? <Notice kind="error">{error}</Notice> : null}
    {act.msg ? <Notice kind={act.msg.kind}>{act.msg.text}</Notice> : null}
    <div className="store-control-stats">
      <button type="button" className={`store-control-stat ${view === 'stores' ? 'active' : ''}`} onClick={() => setView('stores')}><strong>{stores.length}</strong><span>Approved stores</span><small>Vendor-owned locations</small></button>
      <button type="button" className={`store-control-stat ${view === 'flags' ? 'active' : ''}`} onClick={() => setView('flags')}><strong>{flagged.data?.items.length ?? '—'}</strong><span>Price flags</span><small>Hidden until approved</small></button>
      <button type="button" className={`store-control-stat ${view === 'limits' ? 'active' : ''}`} onClick={() => setView('limits')}><strong>{limits.data?.items.filter((r) => r.minMinor !== null).length ?? '—'}</strong><span>Active limits</span><small>Controls applied to listings</small></button>
      <button type="button" className={`store-control-stat ${view === 'troubleshooting' ? 'active' : ''}`} onClick={() => setView('troubleshooting')}><strong>{support.data?.items.length ?? '—'}</strong><span>Store troubleshooting</span><small>Vendor and assistant cases</small></button>
    </div>
    <Tabs value={view} onChange={setView} items={[['stores', 'Stores & map'], ['flags', 'Flagged listings'], ['limits', 'Price limits'], ['troubleshooting', 'Troubleshooting']]} />
    {view === 'stores' ? <div className="overview-columns stores-map-layout">
      <Card title={`Approved vendor stores (${stores.length})`} actions={<span className="muted small">Select a store to inspect it</span>}>
        {!data ? <p className="muted">Loading stores...</p> : null}
        {data && !stores.length ? <Notice kind="info">No approved vendors yet. Approve a vendor first, then their store will appear here.</Notice> : null}
        <div className="store-list">
        {stores.map((v) => <button key={v.vendorProfileId} type="button" className={`store-list-row ${selected?.vendorProfileId === v.vendorProfileId ? 'selected' : ''}`} onClick={() => setSelected(v)}>
          <span className="store-list-copy"><b>{v.storeName ?? 'Unnamed store'}</b><small>{v.displayName} · {v.district ?? 'No district'} · {v.address ?? 'No address'}</small></span>
          <span className="store-list-status">{v.latitude !== null && v.longitude !== null ? <StatusBadge status={v.locationApprovedAt ? 'published' : 'located'} /> : <StatusBadge status="not located" />}</span>
        </button>)}
        </div>
      </Card>
      <Card title={selected?.storeName ?? 'Store details'}>
        {!selected ? <p className="muted">Choose a store to inspect its map point.</p> : <>
          <p><b>{selected.displayName}</b><br /><span className="muted">{selected.address ?? 'No address'} · {selected.district ?? 'No district'}</span></p>
          {selected.latitude !== null && selected.longitude !== null
            ? <OSMMap key={`${selected.latitude},${selected.longitude}`} point={{ latitude: selected.latitude, longitude: selected.longitude, label: selected.locationLabel }} height={340} />
            : <Notice kind="warn">No OpenStreetMap point has been found for this address. Run address lookup or ask the vendor for a more specific landmark.</Notice>}
          <p className="muted small">{selected.locationConfidence ?? '—'}% confidence · {selected.locationPrecision ?? 'not located'} {selected.verified ? <StatusBadge status="verified" /> : null}</p>
          <div className="actions">
            <Btn disabled={act.busy} onClick={() => act.run(() => locate(selected), 'Map point found and saved.')}>Find map point</Btn>
            {selected.latitude !== null && selected.longitude !== null ? <Btn kind="primary" disabled={act.busy} onClick={() => act.run(() => togglePublished(selected), selected.locationApprovedAt ? 'Map point hidden from customers.' : 'Map point published to customers.')}>{selected.locationApprovedAt ? 'Hide from customers' : 'Publish for customers'}</Btn> : null}
          </div>
        </>}
      </Card>
    </div> : null}
    {view === 'flags' ? <ListingsPanel /> : null}
    {view === 'limits' ? <PriceControlPanel /> : null}
    {view === 'troubleshooting' ? <Card title="Vendor store troubleshooting"><SupportCasesPanel compact /></Card> : null}
  </>;
}
