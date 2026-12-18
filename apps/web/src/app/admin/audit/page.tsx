'use client';
import { Fragment, useState } from 'react';
import { api, errorText } from '../_lib/api';
import { dateTime } from '../_lib/format';
import { Btn, Card, Empty, Field, Loading, Notice, PageHeader, useLoad } from '../_components/ui';

interface Row {
  id: string; adminUserId: string | null; action: string; targetType: string; targetId: string | null; reason: string | null;
  before: unknown; after: unknown; ip: string | null; createdAt: string;
}

export default function AuditPage() {
  const [action, setAction] = useState('');
  const [targetType, setTargetType] = useState('');
  const [applied, setApplied] = useState({ action: '', targetType: '' });
  const [more, setMore] = useState<Row[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const qs = new URLSearchParams({ limit: '50', ...(applied.action ? { action: applied.action } : {}), ...(applied.targetType ? { targetType: applied.targetType } : {}) });
  const { data, error, loading } = useLoad<{ items: Row[] }>(`/api/admin/audit?${qs}`);
  const rows = [...(data?.items ?? []), ...more];

  async function loadMore() {
    const last = rows[rows.length - 1];
    if (!last || loadingMore) return;
    setLoadingMore(true); setErr('');
    try {
      const q = new URLSearchParams(qs); q.set('before', last.createdAt);
      const r = await api<{ items: Row[] }>(`/api/admin/audit?${q}`);
      setMore((m) => [...m, ...r.items]); setHasMore(r.items.length === 50);
    } catch (e) { setErr(errorText(e)); } finally { setLoadingMore(false); }
  }
  function apply(e: React.FormEvent) { e.preventDefault(); setMore([]); setHasMore(true); setApplied({ action: action.trim(), targetType: targetType.trim() }); }

  return (
    <>
      <PageHeader title="Audit log" subtitle="Everything an admin changed. Rows are never edited or deleted." />
      {error || err ? <Notice kind="error">{error ?? err}</Notice> : null}
      <Card>
        <form className="row" onSubmit={apply}>
          <Field label="Action (for example user.suspend)"><input value={action} onChange={(e) => setAction(e.target.value)} placeholder="any" /></Field>
          <Field label="About (for example order, user, setting)"><input value={targetType} onChange={(e) => setTargetType(e.target.value)} placeholder="anything" /></Field>
          <Btn kind="primary" type="submit">Filter</Btn>
        </form>
      </Card>
      {loading && !rows.length ? <Card><Loading /></Card> : !rows.length && !error ? <Card><Empty>No audit rows match.</Empty></Card> : (
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>When</th><th>Action</th><th>About</th><th>Reason</th><th>Details</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <Fragment key={r.id}>
                  <tr>
                    <td className="nowrap">{dateTime(r.createdAt)}</td>
                    <td><span className="mono">{r.action}</span></td>
                    <td>{r.targetType}{r.targetId ? <span className="mono muted"> {r.targetId.slice(0, 8)}</span> : null}</td>
                    <td>{r.reason ?? ''}</td>
                    <td><Btn kind="link" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? 'Hide' : 'Details'}</Btn></td>
                  </tr>
                  {open === r.id ? (
                    <tr><td colSpan={5}>
                      <div className="grid cols-2">
                        <div><h3>Before</h3><pre className="mono small" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(r.before, null, 2) ?? 'none'}</pre></div>
                        <div><h3>After</h3><pre className="mono small" style={{ whiteSpace: 'pre-wrap' }}>{JSON.stringify(r.after, null, 2) ?? 'none'}</pre></div>
                      </div>
                      <p className="muted small">By admin {r.adminUserId ? r.adminUserId.slice(0, 8) : 'the system'} · from {r.ip ?? 'unknown'}</p>
                    </td></tr>
                  ) : null}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {rows.length >= 50 && hasMore ? <p style={{ marginTop: '1rem' }}><Btn onClick={loadMore} disabled={loadingMore}>{loadingMore ? 'Loading...' : 'Load older rows'}</Btn></p> : null}
    </>
  );
}
