'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { dateTime, money } from '../_lib/format';
import { Card, DataTable, Notice, PageHeader, StatusBadge, Tabs, useLoad } from '../_components/ui';

interface Payment {
  id: string; orderId: string; status: string; amountMinor: number; receivedMinor: number | null; monimeFeeMinor: number | null; createdAt: string; confirmedAt: string | null; orderStatus: string; buyerEmail: string | null;
}
type Filter = 'attention' | 'pending' | 'succeeded' | 'all';

export default function PaymentsPage() {
  const router = useRouter();
  const [tab, setTab] = useState<Filter>('attention');
  const path = tab === 'attention' ? '/api/admin/payments?status=needs_review' : tab === 'pending' ? '/api/admin/payments?status=pending' : tab === 'succeeded' ? '/api/admin/payments?status=succeeded' : '/api/admin/payments';
  const main = useLoad<{ items: Payment[] }>(path);
  const mismatch = useLoad<{ items: Payment[] }>(tab === 'attention' ? '/api/admin/payments?status=mismatch' : null);
  const rows = tab === 'attention' && main.data && mismatch.data ? [...main.data.items, ...mismatch.data.items] : tab === 'attention' ? undefined : main.data?.items;

  return (
    <>
      <PageHeader title="Payments" subtitle="Track Monime payments and review anything that needs a decision." />
      <Tabs value={tab} onChange={setTab} items={[['attention', 'Needs a decision'], ['pending', 'Waiting for Monime'], ['succeeded', 'Paid'], ['all', 'All']]} />
      {main.error || mismatch.error ? <Notice kind="error">{main.error ?? mismatch.error}</Notice> : null}
      <Card>
        <DataTable error={main.error ?? mismatch.error} onRetry={() => { main.reload(); mismatch.reload(); }} rows={rows} empty="No payments match this view." onRowClick={(p) => router.push(`/admin/orders/${p.orderId}`)} cols={[
          { header: 'When', cell: (p) => dateTime(p.createdAt) },
          { header: 'Order', cell: (p) => <><span className="mono">{p.orderId.slice(0, 8)}</span> <StatusBadge status={p.orderStatus} /></> },
          { header: 'Buyer', cell: (p) => p.buyerEmail ?? '' },
          { header: 'Asked', className: 'right', cell: (p) => money(p.amountMinor) },
          { header: 'Received', className: 'right', cell: (p) => money(p.receivedMinor) },
          { header: 'Monime fee', className: 'right', cell: (p) => (p.monimeFeeMinor === null ? 'unknown' : money(p.monimeFeeMinor)) },
          { header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
        ]} />
      </Card>
    </>
  );
}
