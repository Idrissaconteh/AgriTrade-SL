'use client';
import { useRouter } from 'next/navigation';
import { dateTime, money } from '../../_lib/format';
import { Card, DataTable, Notice, PageHeader, StatusBadge, useLoad } from '../../_components/ui';
import type { OrderRow } from '../page';

type QueueRow = OrderRow & { why: string };

export default function QueuePage() {
  const router = useRouter();
  const { data, error } = useLoad<{ items: QueueRow[] }>('/api/admin/orders/resolution-queue');
  return (
    <>
      <PageHeader title="Resolution queue" subtitle="Paid orders that cannot finish the normal way. For each one you either finish it (the vendor is paid) or refund the buyer." />
      {error ? <Notice kind="error">{error}</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} empty="Nothing needs a decision right now." onRowClick={(o) => router.push(`/admin/orders/${o.id}`)} cols={[
          { header: 'Order', cell: (o) => <span className="mono">{o.id.slice(0, 8)}</span> },
          { header: 'Why it is here', cell: (o) => o.why },
          { header: 'Buyer', cell: (o) => o.buyerName },
          { header: 'Store', cell: (o) => <>{o.storeName} {o.vendorStatus !== 'active' ? <StatusBadge status={o.vendorStatus} /> : null}</> },
          { header: 'Total', className: 'right', cell: (o) => money(o.totalMinor) },
          { header: 'Paid', cell: (o) => dateTime(o.paidAt) },
          { header: 'Status', cell: (o) => <StatusBadge status={o.status} /> },
        ]} />
      </Card>
    </>
  );
}
