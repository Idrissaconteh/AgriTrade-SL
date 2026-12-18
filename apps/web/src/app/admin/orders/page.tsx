'use client';
import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, errorText } from '../_lib/api';
import { dateTime, money } from '../_lib/format';
import { Btn, Card, DataTable, Field, Notice, PageHeader, StatusBadge, useLoad } from '../_components/ui';

export interface OrderRow {
  id: string; status: string; totalMinor: number; createdAt: string; paidAt: string | null; buyerName: string; buyerEmail: string | null; storeName: string; vendorStatus: string;
}
const STATUSES = ['pending_payment', 'paid', 'fulfilled', 'completed', 'disputed', 'paid_needs_review', 'refund_pending', 'refunded', 'expired', 'cancelled'];

export default function OrdersPage() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [applied, setApplied] = useState({ search: '', status: '' });
  const [more, setMore] = useState<{ items: OrderRow[]; next: string | null } | null>(null);
  const [err, setErr] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const qs = new URLSearchParams({ limit: '30', ...(applied.search ? { search: applied.search } : {}), ...(applied.status ? { status: applied.status } : {}) });
  const { data, error } = useLoad<{ items: OrderRow[]; next: string | null }>(`/api/admin/orders?${qs}`);
  const rows = data ? [...data.items, ...(more?.items ?? [])] : undefined;
  const next = more ? more.next : data?.next;

  async function loadMore() {
    if (!next || loadingMore) return;
    setLoadingMore(true); setErr('');
    try {
      const q = new URLSearchParams(qs); q.set('before', next);
      const r = await api<{ items: OrderRow[]; next: string | null }>(`/api/admin/orders?${q}`);
      setMore({ items: [...(more?.items ?? []), ...r.items], next: r.next });
    } catch (e) { setErr(errorText(e)); } finally { setLoadingMore(false); }
  }

  return (
    <>
      <PageHeader title="Orders" subtitle="Track purchases from checkout to completion."
        actions={<Link className="btn" href="/admin/orders/queue">Resolution queue</Link>} />
      {error || err ? <Notice kind="error">{error ?? err}</Notice> : null}
      <Card>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setMore(null); setApplied({ search: search.trim(), status }); }}>
          <Field label="Order number (start of it) or buyer email"><input value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}</select></Field>
          <Btn kind="primary" type="submit">Search</Btn>
        </form>
      </Card>
      <DataTable error={error} rows={rows} empty="No orders match." onRowClick={(o) => router.push(`/admin/orders/${o.id}`)} cols={[
        { header: 'Order', cell: (o) => <span className="mono">{o.id.slice(0, 8)}</span> },
        { header: 'Placed', cell: (o) => dateTime(o.createdAt) },
        { header: 'Buyer', cell: (o) => <>{o.buyerName}<div className="muted small">{o.buyerEmail ?? ''}</div></> },
        { header: 'Store', cell: (o) => <>{o.storeName} {o.vendorStatus !== 'active' ? <StatusBadge status={o.vendorStatus} /> : null}</> },
        { header: 'Total', className: 'right', cell: (o) => money(o.totalMinor) },
        { header: 'Status', cell: (o) => <StatusBadge status={o.status} /> },
      ]} />
      {next ? <p style={{ marginTop: '1rem' }}><Btn onClick={loadMore} disabled={loadingMore}>{loadingMore ? 'Loading...' : 'Load more'}</Btn></p> : null}
    </>
  );
}
