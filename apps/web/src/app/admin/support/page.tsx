'use client';
import { api } from '../_lib/api';
import { dateTime } from '../_lib/format';
import { Badge, Btn, Card, DataTable, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, useLoad } from '../_components/ui';
import { useState } from 'react';

export interface SupportCase { id: string; userId: string; conversationId: string | null; orderId: string | null; category: string; summary: string; status: string; adminUserId: string | null; resolutionNote: string | null; createdAt: string; updatedAt: string }
type CaseStatus = 'open' | 'in_progress' | 'resolved' | 'closed';

export function SupportCasesPanel({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<CaseStatus>('open');
  const { data, error, reload } = useLoad<{ items: SupportCase[] }>(`/api/admin/support-cases?status=${status}`);
  const [selected, setSelected] = useState<{ row: SupportCase; next: 'in_progress' | 'resolved' | 'closed' } | null>(null);
  return <div className={compact ? 'support-panel compact' : undefined}>
    {!compact ? <Tabs value={status} onChange={setStatus} items={[['open', 'Open'], ['in_progress', 'In progress'], ['resolved', 'Resolved'], ['closed', 'Closed']]} /> : null}
    {compact ? <p className="muted small">Vendor-reported problems and assistant escalations appear here. Resolve them after contacting the vendor.</p> : null}
    {error ? <Notice kind="error">{error}</Notice> : null}
    <Card>
      <DataTable error={error} onRetry={reload} rows={data?.items} empty="No support cases in this view." cols={[
        { header: 'Category', cell: (r) => <><b>{r.category}</b>{r.orderId ? <div className="muted small">Order {r.orderId.slice(0, 8)}</div> : null}</> },
        { header: 'AI summary', cell: (r) => <span style={{ whiteSpace: 'normal' }}>{r.summary}</span> },
        { header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
        { header: 'Created', cell: (r) => dateTime(r.createdAt) },
        { header: '', className: 'nowrap', cell: (r) => r.status === 'open' ? <div className="row" style={{ gap: '.4rem' }}><Btn small onClick={() => setSelected({ row: r, next: 'in_progress' })}>Take case</Btn><Btn small kind="primary" onClick={() => setSelected({ row: r, next: 'resolved' })}>Resolve</Btn></div> : r.status === 'in_progress' ? <Btn small kind="primary" onClick={() => setSelected({ row: r, next: 'resolved' })}>Resolve</Btn> : <Badge kind="good">Handled</Badge> },
      ]} />
    </Card>
    {selected ? <ReasonDialog title={`${selected.next === 'resolved' ? 'Resolve' : 'Update'} support case`} confirmLabel={selected.next === 'resolved' ? 'Resolve case' : 'Take case'} intro="Add a short note so the user-facing support history and audit trail explain what happened." onClose={() => setSelected(null)} onConfirm={async (note) => { await api(`/api/admin/support-cases/${selected.row.id}/resolve`, { method: 'POST', body: { status: selected.next, note } }); setSelected(null); reload(); }} /> : null}
  </div>;
}

export default function SupportPage() {
  return <>
    <PageHeader title="AgriTrade support" subtitle="Review AI-escalated support cases. The assistant can explain and guide, but an admin makes account, payment and marketplace decisions." />
    <SupportCasesPanel />
  </>;
}
