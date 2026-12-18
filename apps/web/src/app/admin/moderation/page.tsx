'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime, label } from '../_lib/format';
import { Btn, Card, DataTable, Field, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, useLoad } from '../_components/ui';

interface Report { id: string; targetType: string; targetId: string; reason: string; note: string | null; status: string; createdAt: string; decisionNote: string | null }
interface Complaint { id: string; orderId: string; storeName: string; note: string | null; status: string; createdAt: string; decisionNote: string | null }
interface Flagged { storeId: string; name: string; ratingCount: number; avgRating: number }

export default function ModerationPage() {
  const [tab, setTab] = useState<'reports' | 'complaints' | 'flagged'>('reports');
  const [status, setStatus] = useState<'open' | 'done'>('open');
  const reports = useLoad<{ items: Report[] }>(tab === 'reports' ? `/api/admin/reports?status=${status === 'open' ? 'open' : 'actioned'}` : null);
  const dismissed = useLoad<{ items: Report[] }>(tab === 'reports' && status === 'done' ? '/api/admin/reports?status=dismissed' : null);
  const complaints = useLoad<{ items: Complaint[] }>(tab === 'complaints' ? `/api/admin/complaints?status=${status === 'open' ? 'open' : 'upheld'}` : null);
  const flagged = useLoad<{ items: Flagged[] }>(tab === 'flagged' ? '/api/admin/ratings/flagged' : null);
  const [rep, setRep] = useState<{ r: Report; decision: 'actioned' | 'dismissed' } | null>(null);
  const [rm, setRm] = useState<Report | null>(null);
  const [cmp, setCmp] = useState<{ c: Complaint; decision: 'upheld' | 'dismissed' } | null>(null);
  const [note, setNote] = useState('');
  const reportRows = reports.data ? [...reports.data.items, ...(dismissed.data?.items ?? [])] : undefined;
  const reload = () => { reports.reload(); dismissed.reload(); complaints.reload(); };

  return (
    <>
      <PageHeader title="Ratings and reports" subtitle="Reports from buyers and vendors, freshness complaints, and stores with odd rating patterns." />
      <Tabs value={tab} onChange={setTab} items={[['reports', 'Reports'], ['complaints', 'Freshness complaints'], ['flagged', 'Flagged stores']]} />
      {tab !== 'flagged' ? <Tabs value={status} onChange={setStatus} items={[['open', 'Waiting'], ['done', 'Decided']]} /> : null}
      {reports.error || complaints.error || flagged.error ? <Notice kind="error">{reports.error ?? complaints.error ?? flagged.error}</Notice> : null}

      {tab === 'reports' ? (
        <Card><DataTable error={reports.error ?? dismissed.error} onRetry={reload} rows={status === 'done' && !dismissed.data ? undefined : reportRows} empty="No reports in this list." cols={[
          { header: 'When', cell: (r) => dateTime(r.createdAt) },
          { header: 'About', cell: (r) => <>{label(r.targetType)} <span className="mono muted small">{r.targetId.slice(0, 8)}</span></> },
          { header: 'Why', cell: (r) => <>{label(r.reason)}{r.note ? <div className="muted small">{r.note}</div> : null}</> },
          { header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
          { header: '', className: 'nowrap', cell: (r) => r.status === 'open' ? (
            <div className="row" style={{ gap: '.4rem' }}>
              <Btn small kind="primary" onClick={() => { setNote(''); setRep({ r, decision: 'actioned' }); }}>Action taken</Btn>
              <Btn small onClick={() => { setNote(''); setRep({ r, decision: 'dismissed' }); }}>Dismiss</Btn>
              {r.targetType === 'rating' ? <Btn small kind="danger" onClick={() => setRm(r)}>Remove rating</Btn> : null}
            </div>
          ) : <span className="muted small">{r.decisionNote ?? ''}</span> },
        ]} /></Card>
      ) : null}

      {tab === 'complaints' ? (
        <Card>
          <p className="muted small">A freshness complaint only counts against a vendor after you uphold it, and only for 30 days.</p>
          <DataTable error={complaints.error} onRetry={complaints.reload} rows={complaints.data?.items} empty="No complaints in this list." cols={[
            { header: 'When', cell: (c) => dateTime(c.createdAt) },
            { header: 'Store', cell: (c) => c.storeName },
            { header: 'Order', cell: (c) => <a href={`/admin/orders/${c.orderId}`} className="mono">{c.orderId.slice(0, 8)}</a> },
            { header: 'What the buyer said', cell: (c) => c.note ?? '' },
            { header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
            { header: '', className: 'nowrap', cell: (c) => c.status === 'open' ? (
              <div className="row" style={{ gap: '.4rem' }}>
                <Btn small kind="primary" onClick={() => { setNote(''); setCmp({ c, decision: 'upheld' }); }}>Uphold</Btn>
                <Btn small onClick={() => { setNote(''); setCmp({ c, decision: 'dismissed' }); }}>Dismiss</Btn>
              </div>
            ) : <span className="muted small">{c.decisionNote ?? ''}</span> },
          ]} />
        </Card>
      ) : null}

      {tab === 'flagged' ? (
        <Card>
          <p className="muted small">A sudden burst of 5-star ratings from brand new accounts. Look at the store’s ratings and remove any that look fake (from a report, or ask the developer for the rating number).</p>
          <DataTable error={flagged.error} onRetry={flagged.reload} rows={flagged.data?.items} empty="No stores are flagged." cols={[
            { header: 'Store', cell: (s) => s.name }, { header: 'Ratings', className: 'right', cell: (s) => s.ratingCount }, { header: 'Average', className: 'right', cell: (s) => s.avgRating.toFixed(2) },
          ]} />
        </Card>
      ) : null}

      {rep ? (
        <ReasonDialog title={rep.decision === 'actioned' ? 'Mark as acted on' : 'Dismiss this report'} noReason confirmLabel="Save" onClose={() => setRep(null)}
          onConfirm={async () => { await api(`/api/admin/reports/${rep.r.id}/resolve`, { method: 'POST', body: { status: rep.decision, ...(note.trim() ? { note: note.trim() } : {}) } }); reload(); }}
          extra={<Field label="Note (optional)"><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>} />
      ) : null}
      {cmp ? (
        <ReasonDialog title={cmp.decision === 'upheld' ? 'Uphold the complaint' : 'Dismiss the complaint'} noReason confirmLabel="Save" onClose={() => setCmp(null)}
          intro={cmp.decision === 'upheld' ? 'This lowers the vendor’s ranking for 30 days and can stop them being a Top Seller.' : 'Nothing changes for the vendor.'}
          onConfirm={async () => { await api(`/api/admin/complaints/${cmp.c.id}/decide`, { method: 'POST', body: { decision: cmp.decision, ...(note.trim() ? { note: note.trim() } : {}) } }); reload(); }}
          extra={<Field label="Note (optional)"><textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} /></Field>} />
      ) : null}
      {rm ? (
        <ReasonDialog title="Remove this rating" danger confirmLabel="Remove rating" onClose={() => setRm(null)}
          intro="The rating stops counting at once and the store’s numbers are worked out again."
          onConfirm={async (reason) => { await api(`/api/admin/ratings/${rm.targetId}/remove`, { method: 'POST', body: { reason } }); reload(); }} />
      ) : null}
    </>
  );
}
