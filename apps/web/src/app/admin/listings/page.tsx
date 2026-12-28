'use client';
import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '../_lib/api';
import { dateTime, money } from '../_lib/format';
import { Badge, Btn, Card, DataTable, Field, Loading, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, useLoad } from '../_components/ui';

interface FlagDetail { unitName: string; priceMinor: number; minMinor: number; maxMinor: number; direction: 'below' | 'above' }
interface Row { id: string; status: string; priceFlag: boolean; flagDetails: FlagDetail[]; cropName: string; storeId: string; storeName: string; createdAt: string; expiresAt: string }
interface AiReview { flagged: boolean; flaggedCategories: string[]; disclaimer: string }
type Filter = 'flagged' | 'hidden' | 'all';
type Act = 'hide' | 'restore' | 'clear-price-flag';

const WORDS: Record<Act, { title: string; confirm: string; intro: string; danger?: boolean }> = {
  hide: { title: 'Hide this listing', confirm: 'Hide', danger: true, intro: 'It leaves the feed, search and the store page at once. The vendor is told.' },
  restore: { title: 'Restore this listing', confirm: 'Restore', intro: 'It becomes visible again if it is still fresh.' },
  'clear-price-flag': { title: 'Approve price exception', confirm: 'Approve price', intro: 'This price is outside the configured range, but you approve this listing to be visible to buyers.' },
};

export function ListingsPanel({ initialFilter = 'flagged' }: { initialFilter?: Filter } = {}) {
  const [filter, setFilter] = useState<Filter>(initialFilter);
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState('');
  const qs = new URLSearchParams({ filter, limit: '50', ...(applied ? { search: applied } : {}) });
  const { data, error, reload } = useLoad<{ items: Row[]; aiReviewEnabled: boolean }>(`/api/admin/listings?${qs}`);
  const [dlg, setDlg] = useState<{ row: Row; act: Act } | null>(null);
  const [done, setDone] = useState('');
  const [aiReview, setAiReview] = useState<{ id: string; busy: boolean; result?: AiReview; error?: string } | null>(null);

  async function checkListingWithAi(id: string) {
    setAiReview({ id, busy: true });
    try {
      const { review } = await api<{ review: AiReview }>(`/api/admin/listings/${id}/ai-review`, { method: 'POST' });
      setAiReview({ id, busy: false, result: review });
    } catch (e) {
      setAiReview({ id, busy: false, error: e instanceof Error ? e.message : 'AI review failed. Please try again.' });
    }
  }

  return (
    <>
      {data?.aiReviewEnabled ? <Notice kind="info">AI review is optional and checks only the listing’s crop name and description. That text is sent to OpenAI for analysis. Results are not saved and never take action automatically.</Notice> : null}
      <Tabs value={filter} onChange={setFilter} items={[['flagged', 'Price flags'], ['hidden', 'Hidden by an admin'], ['all', 'All']]} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      <Card>
        <form className="row" onSubmit={(e) => { e.preventDefault(); setApplied(search.trim()); }}>
          <Field label="Crop or store name"><input value={search} onChange={(e) => setSearch(e.target.value)} /></Field>
          <Btn kind="primary" type="submit">Search</Btn>
        </form>
      </Card>
      <DataTable error={error} rows={data?.items} empty="No listings in this list." cols={[
        { header: 'Crop', cell: (l) => <><b>{l.cropName}</b> {l.priceFlag ? <Badge kind="warn">Price flag</Badge> : null}{l.flagDetails.map((f) => <div key={f.unitName} className="small">Per {f.unitName.toLowerCase()}: {money(f.priceMinor)} is {f.direction} the limit ({money(f.minMinor)} to {money(f.maxMinor)})</div>)}<div><Btn kind="link" onClick={() => navigator.clipboard?.writeText(l.id)}>Copy listing ID</Btn></div></> },
        { header: 'Store', cell: (l) => <>{l.storeName}<div><Btn kind="link" onClick={() => navigator.clipboard?.writeText(l.storeId)}>Copy store ID</Btn></div></> },
        { header: 'Status', cell: (l) => <StatusBadge status={l.status} /> },
        { header: 'Posted', cell: (l) => dateTime(l.createdAt) },
        { header: 'Fresh until', cell: (l) => dateTime(l.expiresAt) },
        { header: '', className: 'nowrap', cell: (l) => (
          <>
            <div className="row" style={{ gap: '.4rem' }}>
              {data?.aiReviewEnabled ? <Btn small onClick={() => checkListingWithAi(l.id)} disabled={aiReview?.busy}>AI text check</Btn> : null}
              {['active', 'paused', 'sold_out'].includes(l.status) ? <Btn small onClick={() => setDlg({ row: l, act: 'hide' })}>Hide</Btn> : null}
              {l.status === 'hidden_by_admin' ? <Btn small kind="primary" onClick={() => setDlg({ row: l, act: 'restore' })}>Restore</Btn> : null}
              {l.priceFlag ? <Btn small onClick={() => setDlg({ row: l, act: 'clear-price-flag' })}>Approve price</Btn> : null}
            </div>
            {aiReview?.id === l.id ? (
              <div className="small" role={aiReview.error ? 'alert' : 'status'} style={{ marginTop: '.4rem', maxWidth: '18rem', whiteSpace: 'normal' }}>
                {aiReview.busy ? 'Checking listing text…' : null}
                {aiReview.error ? aiReview.error : null}
                {aiReview.result ? (
                  <>
                    <b>{aiReview.result.flagged ? 'AI suggests review' : 'No supported categories flagged'}</b>
                    {aiReview.result.flagged ? <div>{aiReview.result.flaggedCategories.join(', ')}</div> : null}
                    <div className="muted">{aiReview.result.disclaimer}</div>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        ) },
      ]} />
      {dlg ? (
        <ReasonDialog title={`${WORDS[dlg.act].title}: ${dlg.row.cropName}`} confirmLabel={WORDS[dlg.act].confirm} danger={WORDS[dlg.act].danger} intro={WORDS[dlg.act].intro} onClose={() => setDlg(null)}
          onConfirm={async (reason) => { await api(`/api/admin/listings/${dlg.row.id}/${dlg.act}`, { method: 'POST', body: { reason } }); setDone('Done.'); reload(); }} />
      ) : null}
    </>
  );
}

function ListingsRoute() {
  const params = useSearchParams();
  const requested = params.get('filter');
  const filter: Filter = requested === 'all' || requested === 'hidden' ? requested : 'flagged';
  return <ListingsPanel key={filter} initialFilter={filter} />;
}

export default function ListingsPage() {
  return <><PageHeader title="Listings" subtitle="Review produce, price flags and listing visibility." /><Suspense fallback={<Loading />}><ListingsRoute /></Suspense></>;
}
