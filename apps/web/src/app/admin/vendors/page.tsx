'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { ago, dateTime } from '../_lib/format';
import { useAdmin } from '../_components/AdminShell';
import { Btn, Card, DataTable, Modal, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, useAction, useLoad } from '../_components/ui';

interface Vendor {
  vendorProfileId: string; userId: string; displayName: string; email: string | null; phone: string | null; ninLast3: string | null;
  reviewStatus: string; submittedAt: string | null; rejectionReason: string | null; storeId: string | null; storeName: string | null;
  storeStatus: string | null; verified: boolean | null; district: string | null;
}
type Status = 'pending_review' | 'approved' | 'rejected' | 'incomplete';

export default function VendorsPage() {
  const { can, reloadCounts } = useAdmin();
  const [status, setStatus] = useState<Status>('pending_review');
  const { data, error, reload } = useLoad<{ items: Vendor[] }>(`/api/admin/vendors?status=${status}`);
  const [reject, setReject] = useState<Vendor | null>(null);
  const [reveal, setReveal] = useState<Vendor | null>(null);
  const [nin, setNin] = useState<string | null>(null);
  const act = useAction(() => { reload(); reloadCounts(); });

  return (
    <>
      <PageHeader title="Vendor review" subtitle="Review applications, verify vendors and manage marketplace access." />
      <Tabs value={status} onChange={setStatus} items={[['pending_review', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['incomplete', 'Not finished']]} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {act.msg ? <Notice kind={act.msg.kind}>{act.msg.text}</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} empty="Nobody in this list." cols={[
          { header: 'Vendor', cell: (v) => <><b>{v.displayName}</b><div className="muted small">{v.email ?? v.phone ?? ''}</div></> },
          { header: 'Store', cell: (v) => <>{v.storeName ?? '—'}<div className="muted small">{v.district ?? ''} {v.storeStatus ? <StatusBadge status={v.storeStatus} /> : null} {v.verified ? <StatusBadge status="verified" /> : null}</div></> },
          { header: 'ID ends with', cell: (v) => <span className="mono">…{v.ninLast3 ?? '—'}</span> },
          { header: 'Sent', cell: (v) => <span title={dateTime(v.submittedAt)}>{ago(v.submittedAt)}</span> },
          { header: '', className: 'nowrap', cell: (v) => (
            <div className="row" style={{ gap: '.4rem' }}>
              {v.reviewStatus === 'pending_review' ? <>
                <Btn small kind="primary" disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/vendors/${v.vendorProfileId}/approve`, { method: 'POST' }), 'Vendor approved.')}>Approve</Btn>
                <Btn small onClick={() => setReject(v)}>Reject</Btn>
              </> : null}
              {v.reviewStatus === 'approved' ? (
                <Btn small disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/vendors/${v.vendorProfileId}/verify`, { method: 'POST', body: { verified: !v.verified } }), v.verified ? 'Verified badge removed.' : 'Verified badge given.')}>{v.verified ? 'Remove Verified' : 'Give Verified'}</Btn>
              ) : null}
              {can('vendors.view_nin') ? <Btn small onClick={() => setReveal(v)}>Show ID</Btn> : null}
              {v.rejectionReason ? <span className="muted small" title={v.rejectionReason}>Reason given</span> : null}
            </div>
          ) },
        ]} />
      </Card>
      {reject ? (
        <ReasonDialog title={`Reject ${reject.displayName}`} danger confirmLabel="Reject vendor" minLength={10} onClose={() => setReject(null)}
          intro="The vendor will see this reason and can fix the problem and send the application again."
          onConfirm={async (reason) => { await api(`/api/admin/vendors/${reject.vendorProfileId}/reject`, { method: 'POST', body: { reason } }); act.run(async () => {}, 'Vendor rejected.'); }} />
      ) : null}
      {reveal ? (
        <ReasonDialog title={`Show the ID of ${reveal.displayName}`} confirmLabel="Show ID" onClose={() => { setReveal(null); }}
          intro="Showing a full ID number is recorded in the audit log with your name and this reason."
          onConfirm={async (reason) => { const r = await api<{ nin: string }>(`/api/admin/vendors/${reveal.vendorProfileId}/reveal-nin`, { method: 'POST', body: { reason } }); setNin(r.nin); }} />
      ) : null}
      {nin ? (
        <Modal title="ID number" onClose={() => { setNin(null); setReveal(null); }}>
          <p className="mono" style={{ fontSize: '1.4rem' }}>{nin}</p>
          <p className="muted small">This is shown once and is not kept on this page.</p>
          <div className="actions"><Btn kind="primary" onClick={() => { setNin(null); setReveal(null); }}>Close</Btn></div>
        </Modal>
      ) : null}
    </>
  );
}
