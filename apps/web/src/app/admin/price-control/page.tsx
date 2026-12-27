'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { money, toMinor } from '../_lib/format';
import { Badge, Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, ReasonDialog, useLoad } from '../_components/ui';

interface Row {
  cropId: string; cropName: string; category: string; unitId: string; unitName: string;
  minMinor: number | null; maxMinor: number | null; needsReview: boolean; flaggedListings: number;
}
interface Saved { flagged: number; cleared: number }

/** The price limit of each crop and unit of sale. A listing priced outside it is flagged for review (never blocked). */
export function PriceControlPanel() {
  const { data, error, reload } = useLoad<{ items: Row[] }>('/api/admin/price-control');
  const [edit, setEdit] = useState<Row | null>(null);
  const [remove, setRemove] = useState<Row | null>(null);
  const [done, setDone] = useState('');
  const missing = data?.items.filter((r) => r.minMinor === null).length ?? 0;

  const told = (r: Saved, what: string) => setDone(`${what} ${r.flagged ? `${r.flagged} listing(s) now flagged. ` : ''}${r.cleared ? `${r.cleared} listing(s) no longer flagged.` : ''}`.trim());

  return (
    <>
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      {data && missing ? <Notice kind="warn">{missing} unit(s) of sale have no limit yet, so their listings are never flagged. Use Set limit to add one.</Notice> : null}
      <Card>
        <DataTable error={error} onRetry={reload} rows={data?.items} empty="No crops yet." cols={[
          { header: 'Crop', cell: (r) => <b>{r.cropName}</b> },
          { header: 'Category', cell: (r) => r.category },
          { header: 'Unit of sale', cell: (r) => r.unitName },
          { header: 'Lowest', className: 'right', cell: (r) => (r.minMinor === null ? <span className="muted">not set</span> : money(r.minMinor)) },
          { header: 'Highest', className: 'right', cell: (r) => (r.maxMinor === null ? <span className="muted">not set</span> : money(r.maxMinor)) },
          { header: 'Flagged now', className: 'right', cell: (r) => (r.flaggedListings ? <Badge kind="warn">{r.flaggedListings}</Badge> : <span className="muted">0</span>) },
          { header: '', className: 'nowrap', cell: (r) => (
            <div className="row" style={{ gap: '.4rem' }}>
              <Btn small kind={r.minMinor === null ? 'primary' : ''} onClick={() => setEdit(r)}>{r.minMinor === null ? 'Set limit' : 'Edit'}</Btn>
              {r.minMinor !== null ? <Btn small kind="danger" onClick={() => setRemove(r)}>Remove</Btn> : null}
            </div>
          ) },
        ]} />
      </Card>
      {edit ? <LimitDialog row={edit} onClose={() => setEdit(null)} onDone={(r) => { told(r, 'Limit saved.'); reload(); }} /> : null}
      {remove ? (
        <ReasonDialog title={`Remove the limit: ${remove.cropName}, ${remove.unitName}`} danger confirmLabel="Remove limit"
          intro="Listings in this unit will no longer be checked or flagged for this crop."
          onClose={() => setRemove(null)}
          onConfirm={async (reason) => { const r = await api<Saved>('/api/admin/price-control', { method: 'PUT', body: { cropId: remove.cropId, unitId: remove.unitId, minMinor: null, maxMinor: null, reason } }); told(r, 'Limit removed.'); reload(); }} />
      ) : null}
    </>
  );
}

export default function PriceControlPage() {
  return <><PageHeader title="Price limits" subtitle="Set the lowest and highest price a vendor should ask for each crop and unit of sale. A listing outside the limit is flagged for review; it is not blocked." /><PriceControlPanel /></>;
}

function LimitDialog({ row, onClose, onDone }: { row: Row; onClose: () => void; onDone: (r: Saved) => void }) {
  const [low, setLow] = useState(row.minMinor === null ? '' : String(row.minMinor / 100));
  const [high, setHigh] = useState(row.maxMinor === null ? '' : String(row.maxMinor / 100));
  const [reason, setReason] = useState('');
  const lo = toMinor(low); const hi = toMinor(high);
  const ready = lo !== null && lo > 0 && hi !== null && hi >= lo;
  return (
    <FormDialog title={`Price limit: ${row.cropName}, ${row.unitName}`} submitLabel="Save limit" ready={ready} onClose={onClose}
      intro="Vendors can still list outside this range. The listing is flagged so an admin can look at it."
      onSubmit={async () => {
        const r = await api<Saved>('/api/admin/price-control', { method: 'PUT', body: { cropId: row.cropId, unitId: row.unitId, minMinor: lo, maxMinor: hi, ...(reason.trim() ? { reason: reason.trim() } : {}) } });
        onDone(r);
      }}>
      <div className="row">
        <Field label="Lowest price (SLE)"><input value={low} onChange={(e) => setLow(e.target.value)} inputMode="decimal" /></Field>
        <Field label="Highest price (SLE)"><input value={high} onChange={(e) => setHigh(e.target.value)} inputMode="decimal" /></Field>
      </div>
      <Field label="Note (optional)"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
    </FormDialog>
  );
}
