'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useAdmin } from '../_components/AdminShell';
import { Badge, Btn, Card, DataTable, Empty, Field, FormDialog, Loading, Notice, PageHeader, useLoad } from '../_components/ui';
import { api, errorText } from '../_lib/api';
import { dateTime } from '../_lib/format';

type Kind = 'message' | 'warning' | 'announcement';
interface Thread {
  id: string; vendorUserId: string | null; kind: Kind; subject: string;
  reason: string | null; correctiveActions: string | null; policyText: string | null; deadline: string | null;
  appealStatus: 'none' | 'pending' | 'accepted' | 'rejected'; createdAt: string; updatedAt: string;
}
interface Detail {
  thread: Thread;
  messages: { id: string; authorRole: 'admin' | 'vendor'; kind: 'message' | 'appeal' | 'appeal_review'; body: string; createdAt: string }[];
  evidence: { id: string; createdAt: string }[];
}
interface Vendor { userId: string; displayName: string; storeName: string | null }
interface ThreadList { items: Thread[]; nextCursor: string | null }
const base = '/api/admin/communication';

// Communication messages are independent of support cases. Refresh this workspace
// directly, skipping hidden tabs and checking immediately when the admin returns.
function useCommunicationRefresh(reload: () => void) {
  useEffect(() => {
    const refresh = () => { if (document.visibilityState === 'visible') reload(); };
    const timer = window.setInterval(refresh, 15_000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [reload]);
}

export default function CommunicationPage() {
  const { can } = useAdmin();
  return can('vendors.review') ? <CommunicationWorkspace /> : <Notice kind="error">Vendor review permission is required to use this workspace.</Notice>;
}

function CommunicationWorkspace() {
  const list = useLoad<ThreadList>(base);
  useCommunicationRefresh(list.reload);
  const vendors = useLoad<{ items: Vendor[] }>(`${base}/vendors`);
  const [older, setOlder] = useState<ThreadList | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [compose, setCompose] = useState(false);
  const paging = useRef(false);
  const cursor = older ? older.nextCursor : list.data?.nextCursor;
  const rows = list.data ? [...list.data.items, ...(older?.items ?? []).filter((t) => !list.data!.items.some((latest) => latest.id === t.id))] : undefined;
  function vendorName(id: string | null) {
    if (!id) return 'All vendors';
    const vendor = vendors.data?.items.find((v) => v.userId === id);
    return vendor ? `${vendor.displayName}${vendor.storeName ? ` · ${vendor.storeName}` : ''}` : id;
  }
  async function loadOlder() {
    if (!cursor || paging.current) return;
    paging.current = true; setLoadingOlder(true); setError('');
    try {
      // Treat the server cursor (ISO|uuid) as opaque, encoding the entire value.
      const result = await api<ThreadList>(`${base}?before=${encodeURIComponent(cursor)}`);
      setOlder((previous) => ({ items: [...(previous?.items ?? []), ...result.items], nextCursor: result.nextCursor }));
    } catch (e) { setError(errorText(e)); }
    finally { paging.current = false; setLoadingOlder(false); }
  }
  return <>
    <PageHeader title="Vendor communication & compliance" subtitle="Contact vendors, share announcements, and review warnings and appeals. Communication does not change account or store status."
      actions={<Btn kind="primary" onClick={() => setCompose(true)}>New communication</Btn>} />
    <div className="row"><Link className="btn" href="/admin/stores">Stores & controls</Link><Link className="btn" href="/admin/users">User controls</Link></div>
    <Notice>Use the existing store and user controls for any separately authorized enforcement decision. Nothing here automatically suspends or restricts a vendor.</Notice>
    <p className="muted small">Checks for incoming vendor replies and appeals every 15 seconds while this tab is visible. Threads remain ordered by creation date; latest activity shows reply updates. Use Refresh or Refresh thread to check immediately.</p>
    {error ? <Notice kind="error">{error}</Notice> : null}
    <Card title="Communication history" actions={<Btn small disabled={loadingOlder || list.loading} onClick={list.reload}>Refresh</Btn>}>
      {list.error && rows ? <Notice kind="error">{list.error}</Notice> : null}
      <DataTable rows={rows} error={list.error} onRetry={list.reload} empty="No vendor communications yet." cols={[
        { header: 'Subject', cell: (t) => <Btn kind="link" onClick={() => setSelected(t.id)}>{t.subject}</Btn> },
        { header: 'Recipient', cell: (t) => vendorName(t.vendorUserId) },
        { header: 'Type', cell: (t) => <Badge kind={t.kind === 'warning' ? 'warn' : 'info'}>{t.kind}</Badge> },
        { header: 'Appeal', cell: (t) => t.appealStatus },
        { header: 'Created', cell: (t) => dateTime(t.createdAt) },
        { header: 'Latest activity', cell: (t) => dateTime(t.updatedAt) },
      ]} />
      {cursor ? <div className="actions"><Btn disabled={loadingOlder} onClick={loadOlder}>{loadingOlder ? 'Loading…' : 'Load older threads'}</Btn></div> : null}
    </Card>
    {selected ? <ThreadPanel key={selected} id={selected} vendorName={vendorName} onClose={() => setSelected(null)} onChanged={list.reload} /> : null}
    {compose ? <Compose vendors={vendors.data?.items} vendorError={vendors.error} retryVendors={vendors.reload} onClose={() => setCompose(false)} onCreated={(thread) => { list.reload(); setSelected(thread.id); }} /> : null}
  </>;
}

function Compose({ vendors, vendorError, retryVendors, onClose, onCreated }: {
  vendors?: Vendor[]; vendorError?: string; retryVendors: () => void; onClose: () => void; onCreated: (t: Thread) => void;
}) {
  const [kind, setKind] = useState<Kind>('message');
  const [vendorUserId, setVendor] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [reason, setReason] = useState('');
  const [correctiveActions, setActions] = useState('');
  const [policyText, setPolicy] = useState('');
  const [deadline, setDeadline] = useState('');
  const [deadlineFuture, setDeadlineFuture] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [draft, setDraft] = useState('');
  const [draftError, setDraftError] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const draftLock = useRef(false);
  const warning = kind === 'warning';
  const warningFactsReady = !!vendorUserId && !!subject.trim() && !!reason.trim() && !!correctiveActions.trim() && !!policyText.trim() && deadlineFuture;
  const ready = !!subject.trim() && !!body.trim() && (kind === 'announcement' || !!vendorUserId) &&
    (!warning || warningFactsReady) && (kind === 'message' || confirmed) && !draftBusy && !submitting;
  function warningFields() {
    return { reason: reason.trim(), correctiveActions: correctiveActions.trim(), policyText: policyText.trim(), deadline: new Date(deadline).toISOString() };
  }
  async function draftWarning() {
    if (draftLock.current || !warningFactsReady || submitting) return;
    draftLock.current = true; setDraftBusy(true); setDraftError(''); setConfirmed(false);
    try {
      if (!(new Date(deadline).getTime() > Date.now())) throw new Error('Choose a compliance deadline in the future.');
      const result = await api<{ reply: string }>(`${base}/draft`, { method: 'POST', body: {
        kind: 'warning', vendorUserId, subject: subject.trim(), body: body.trim() || 'Please draft this warning.', ...warningFields(),
      } });
      setDraft(result.reply);
    } catch (e) { setDraftError(errorText(e)); }
    finally { draftLock.current = false; setDraftBusy(false); }
  }
  return <FormDialog title="New vendor communication" submitLabel={kind === 'announcement' ? 'Send to all vendors' : warning ? 'Send warning' : 'Send message'} ready={ready} onClose={onClose} onSubmit={async () => {
    // Recheck on send in case a previously valid deadline passed while reviewing.
    if (warning && !(new Date(deadline).getTime() > Date.now())) throw new Error('Choose a compliance deadline in the future.');
    if (warning && !warningFactsReady) throw new Error('Complete the vendor, subject, reason, corrective actions, approved policy excerpt and future deadline.');
    setSubmitting(true);
    try {
    const result = await api<{ thread: Thread }>(base, { method: 'POST', body: {
      kind, ...(kind !== 'announcement' ? { vendorUserId } : {}), subject: subject.trim(), body: body.trim(),
      ...(warning ? warningFields() : {}),
    } });
    onCreated(result.thread);
    } finally { setSubmitting(false); }
  }}>
    <fieldset disabled={draftBusy || submitting} onChange={() => setConfirmed(false)} style={{ border: 0, padding: 0, minWidth: 0 }}>
      <Field label="Communication type"><select value={kind} onChange={(e) => setKind(e.target.value as Kind)}><option value="message">Direct message</option><option value="warning">Compliance warning</option><option value="announcement">Announcement to all vendors</option></select></Field>
      {kind !== 'announcement' ? <>
        {vendorError ? <Notice kind="error">{vendorError} <Btn small onClick={retryVendors}>Retry vendors</Btn></Notice> : null}
        <Field label="Vendor"><select value={vendorUserId} onChange={(e) => setVendor(e.target.value)} required disabled={!vendors}><option value="">{vendors ? 'Select a vendor' : 'Loading vendors…'}</option>{vendors?.map((v) => <option key={v.userId} value={v.userId}>{v.displayName}{v.storeName ? ` · ${v.storeName}` : ''}</option>)}</select></Field>
        {vendors?.length === 0 ? <Notice>No vendor profiles are available.</Notice> : null}
      </> : null}
      <Field label="Subject" hint="Maximum 160 characters"><input required maxLength={160} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
      <Field label="Message" hint="Maximum 4,000 characters"><textarea required maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} rows={5} /></Field>
      {warning ? <>
        <Field label="Reason" hint="Required for warnings. Maximum 2,000 characters"><textarea required maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Field label="Corrective actions" hint="Required for warnings. Maximum 2,000 characters"><textarea required maxLength={2000} value={correctiveActions} onChange={(e) => setActions(e.target.value)} /></Field>
        <Notice kind="warn">Paste an already-approved policy excerpt. Do not invent policy or use an AI suggestion as an approved policy.</Notice>
        <Field label="Approved policy excerpt" hint="Required for warnings. Maximum 4,000 characters."><textarea required maxLength={4000} value={policyText} onChange={(e) => setPolicy(e.target.value)} rows={4} /></Field>
        <Field label="Compliance deadline" hint="Required: a future date and time. Your local time; sent as an ISO datetime."><input required type="datetime-local" value={deadline} aria-invalid={!!deadline && !deadlineFuture} onChange={(e) => { setDeadline(e.target.value); setDeadlineFuture(new Date(e.target.value).getTime() > Date.now()); }} /></Field>
        {deadline && !deadlineFuture ? <Notice kind="warn">Choose a compliance deadline in the future.</Notice> : null}
      </> : null}
    </fieldset>
    {warning ? <>
      <h3>Draft with the assistant before sending</h3>
      <p className="muted small">Complete the vendor, subject, reason, corrective actions, already-approved policy excerpt and future deadline first. The assistant returns an unsent advisory draft only; it may use a local fallback. No thread or message is created.</p>
      <Btn disabled={!warningFactsReady || draftBusy || submitting} onClick={draftWarning}>{draftBusy ? 'Drafting…' : 'Draft warning with assistant'}</Btn>
      {draftError ? <Notice kind="error">{draftError}</Notice> : null}
      {draft ? <>
        <Field label="Advisory warning draft (editable, not sent)" hint="Review the facts and approved policy. Shorten to 4,000 characters before copying."><textarea rows={6} value={draft} disabled={draftBusy || submitting} onChange={(e) => { setDraft(e.target.value); setConfirmed(false); }} /></Field>
        <Btn disabled={draftBusy || submitting || !draft.trim() || draft.length > 4000} onClick={() => { setBody(draft); setConfirmed(false); }}>Copy to message</Btn>
      </> : null}
    </> : null}
    {kind !== 'message' ? <Field label={warning ? 'Warning confirmation' : 'Announcement confirmation'}><label className="row"><input type="checkbox" disabled={draftBusy || submitting} checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />{warning ? 'I confirm this policy excerpt is already approved and have reviewed the recipient, content and deadline.' : 'I have reviewed this announcement and confirm sending it to all vendors.'}</label></Field> : null}
  </FormDialog>;
}

// A keyed component and useLoad's live guard isolate all detail state and late responses per thread.
function ThreadPanel({ id, vendorName, onClose, onChanged }: { id: string; vendorName: (id: string | null) => string; onClose: () => void; onChanged: () => void }) {
  const detail = useLoad<Detail>(`${base}/${id}`);
  useCommunicationRefresh(detail.reload);
  const [body, setBody] = useState('');
  const [decision, setDecision] = useState<'' | 'accepted' | 'rejected'>('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [draft, setDraft] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [fileKey, setFileKey] = useState(0);
  async function run(action: () => Promise<void>, message: string) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setSuccess('');
    try { await action(); setSuccess(message); }
    catch (e) { setError(errorText(e)); }
    finally { lock.current = false; setBusy(false); }
  }
  function changed() { detail.reload(); onChanged(); }
  const data = detail.data;
  const evidenceFull = (data?.evidence.length ?? 0) >= 5;
  return <Card title="Thread details" actions={<><Btn disabled={busy || detail.loading} onClick={detail.reload}>Refresh thread</Btn><Btn onClick={onClose}>Close thread</Btn></>}>
    {detail.error ? <Notice kind="error">{detail.error} <Btn small onClick={detail.reload}>Retry</Btn></Notice> : null}
    {detail.loading ? <Loading /> : null}
    {data ? <>
      <h2>{data.thread.subject}</h2><p>{vendorName(data.thread.vendorUserId)} · <Badge>{data.thread.kind}</Badge> · Appeal: {data.thread.appealStatus}</p>
      <p className="muted small">Created {dateTime(data.thread.createdAt)} · Updated {dateTime(data.thread.updatedAt)}</p>
      {data.thread.deadline ? <p><b>Deadline:</b> {dateTime(data.thread.deadline)}</p> : null}
      {([['Reason', data.thread.reason], ['Corrective actions', data.thread.correctiveActions], ['Approved policy excerpt', data.thread.policyText]] as const).map(([label, text]) => text ? <div key={label}><h3>{label}</h3><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{text}</p></div> : null)}
      <h3>Messages & appeals</h3>
      {data.thread.kind === 'warning' ? <p className="muted small">A vendor may submit another appeal after a decision. Only one appeal may be pending at a time. Refresh this thread to check for new submissions.</p> : null}
      {!data.messages.length ? <Empty>No messages in this thread.</Empty> : data.messages.map((m) => <article key={m.id} className="card"><p><b>{m.authorRole === 'admin' ? 'Administrator' : 'Vendor'}</b> · {m.kind.replaceAll('_', ' ')} · {dateTime(m.createdAt)}</p><p style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{m.body}</p></article>)}
      <h3>Evidence ({data.evidence.length}/5)</h3><p className="muted small">Up to five private images per thread. Authenticated images are visible to authorized participants.</p>
      <div className="row">{data.evidence.map((e) => <a key={e.id} href={`${base}/${id}/evidence/${e.id}`} target="_blank" rel="noreferrer"><Image unoptimized src={`${base}/${id}/evidence/${e.id}`} width={180} height={140} style={{ objectFit: 'contain' }} alt={`Evidence uploaded ${dateTime(e.createdAt)}`} /><span className="small">{dateTime(e.createdAt)}</span></a>)}</div>
      {!data.evidence.length ? <p className="muted">No evidence uploaded.</p> : null}
      {data.thread.kind === 'announcement' ? <Notice>Announcements are read-only. Create a separate direct message or warning to contact a vendor.</Notice> : <>
      {evidenceFull ? <Notice>This thread has reached its five-image evidence limit.</Notice> : null}
      <Field label="Attach evidence" hint="JPEG, PNG or WebP. Maximum 2 MB per image; five images per thread."><input key={fileKey} type="file" accept="image/jpeg,image/png,image/webp" disabled={busy || evidenceFull || detail.loading || !!detail.error} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setError(''); }} /></Field>
      <Btn disabled={!file || busy || evidenceFull || detail.loading || !!detail.error} onClick={() => run(async () => {
        if (evidenceFull) throw new Error('This thread has reached its five-image evidence limit.');
        if (!file || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error('Choose a JPEG, PNG or WebP image no larger than 2 MB.');
        // Keep multipart headers local; the shared JSON helper must not serialize FormData.
        const auth = await api<{ csrfToken: string }>('/api/admin/auth/me');
        const form = new FormData(); form.append('file', file);
        const response = await fetch(`${base}/${id}/evidence`, { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': auth.csrfToken }, body: form });
        if (response.status === 401) window.dispatchEvent(new Event('admin-unauthorized'));
        if (!response.ok) { const result = await response.json().catch(() => null); throw new Error(result?.error?.message ?? 'Evidence upload failed. Please try again.'); }
        setFile(null); setFileKey((k) => k + 1); changed();
      }, 'Evidence uploaded.')}>Upload evidence</Btn>
      <h3>Advisory assistant</h3><p className="muted">Drafts and summaries only. Review facts and approved policy yourself. Nothing is sent automatically. The assistant may use a local fallback when providers are unavailable.</p>
      <div className="row">{(['draft_warning', 'suggest_reply', 'summarize'] as const).map((task) => <Btn key={task} disabled={busy} onClick={() => run(async () => { const result = await api<{ reply: string }>(`${base}/${id}/assist`, { method: 'POST', body: { task } }); setDraft(result.reply); }, 'Assistant draft ready for review.')}>{task === 'draft_warning' ? 'Draft warning' : task === 'suggest_reply' ? 'Suggest reply' : 'Summarize'}</Btn>)}</div>
      {draft ? <><Field label="Advisory draft (editable, not sent)"><textarea rows={6} value={draft} onChange={(e) => setDraft(e.target.value)} disabled={busy} /></Field><Btn disabled={busy || draft.length > 4000} onClick={() => { setBody(draft); setDecision(''); }}>Copy draft to reply</Btn>{draft.length > 4000 ? <p className="muted">Shorten to 4,000 characters before copying.</p> : null}</> : null}
      <h3>Reply or review appeal</h3>
      <Field label="Action"><select value={decision} disabled={busy} onChange={(e) => setDecision(e.target.value as typeof decision)}><option value="">Send a message</option>{data.thread.appealStatus === 'pending' ? <><option value="accepted">Accept appeal</option><option value="rejected">Reject appeal</option></> : null}</select></Field>
      {decision ? <Notice kind="warn">You are recording an appeal decision. Explain your decision below. This does not change account or store restrictions.</Notice> : null}
      <Field label={decision ? 'Appeal decision explanation' : 'Reply'} hint="Maximum 4,000 characters"><textarea maxLength={4000} rows={4} value={body} disabled={busy} onChange={(e) => setBody(e.target.value)} /></Field>
      <Btn kind="primary" disabled={busy || detail.loading || !!detail.error || !body.trim() || (!!decision && data.thread.appealStatus !== 'pending')} onClick={() => run(async () => {
        await api(`${base}/${id}/messages`, { method: 'POST', body: { body: body.trim(), kind: decision ? 'appeal_review' : 'message', ...(decision ? { decision } : {}) } });
        setBody(''); setDecision(''); changed();
      }, decision ? 'Appeal decision recorded.' : 'Message sent.')}>{busy ? 'Working…' : decision ? `Record decision: ${decision}` : 'Send reply'}</Btn>
      </>}
    </> : null}
    {error ? <Notice kind="error">{error}</Notice> : null}
    {success ? <Notice kind="ok">{success}</Notice> : null}
  </Card>;
}
