'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime, money, toMinor } from '../_lib/format';
import { Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, ReasonDialog, useAction, useLoad } from '../_components/ui';

interface Options {
  crops: Array<{ id: string; name: string; unitIds: string[] }>; units: Array<{ id: string; code: string; name: string }>;
  districts: Array<{ id: string; name: string }>; markets: Array<{ id: string; name: string; district: string }>;
}
interface Recent { id: string; marketId: string; cropId: string; unitId: string; cropName: string; marketName: string; unitName: string; lowMinor: number; highMinor: number; observedOn: string; source: string; createdAt: string }

export default function PricesPage() {
  const opts = useLoad<Options>('/api/admin/prices/options');
  const recent = useLoad<{ items: Recent[] }>('/api/admin/prices');
  const [add, setAdd] = useState(false);
  const [market, setMarket] = useState(false);
  const [del, setDel] = useState<Recent | null>(null);
  const [edit, setEdit] = useState<Recent | null>(null);
  const act = useAction(() => { recent.reload(); opts.reload(); });
  return (
    <>
      <PageHeader title="Market prices" subtitle="Keep the Price Board current with verified market readings."
        actions={<><Btn onClick={() => setMarket(true)}>New market</Btn> <Btn kind="primary" onClick={() => setAdd(true)} disabled={!opts.data?.markets.length}>Record a price</Btn></>} />
      {opts.error ? <Notice kind="error">{opts.error}</Notice> : null}
      {act.msg ? <Notice kind={act.msg.kind}>{act.msg.text}</Notice> : null}
      {opts.data && !opts.data.markets.length ? <Notice kind="warn">No markets yet. Add a market first (for example Kambia Market in Kambia).</Notice> : null}
      <Card title="Newest prices">
        <DataTable error={recent.error} onRetry={recent.reload} rows={recent.data?.items} empty="No prices recorded yet." cols={[
          { header: 'Crop', cell: (p) => p.cropName },
          { header: 'Market', cell: (p) => p.marketName },
          { header: 'Unit of sale', cell: (p) => p.unitName },
          { header: 'Low', cell: (p) => money(p.lowMinor) },
          { header: 'High', cell: (p) => money(p.highMinor) },
          { header: 'Day', cell: (p) => p.observedOn },
          { header: 'Recorded', cell: (p) => <span className="small">{dateTime(p.createdAt)}</span> },
          { header: '', cell: (p) => <><Btn small onClick={() => setEdit(p)}>Edit</Btn> <Btn small kind="danger" onClick={() => setDel(p)}>Delete</Btn></> },
        ]} />
      </Card>
      {add && opts.data ? <AddPrice o={opts.data} onClose={() => setAdd(false)} onDone={() => { recent.reload(); }} /> : null}
      {edit && opts.data ? <EditPrice o={opts.data} p={edit} onClose={() => setEdit(null)} onDone={() => { recent.reload(); }} /> : null}
      {market && opts.data ? <AddMarket o={opts.data} onClose={() => setMarket(false)} onDone={() => opts.reload()} /> : null}
      {del ? (
        <ReasonDialog title="Delete this price?" danger confirmLabel="Delete price" intro={`${del.cropName} in ${del.marketName}, ${money(del.lowMinor)} to ${money(del.highMinor)} on ${del.observedOn}.`}
          onClose={() => setDel(null)} onConfirm={async (reason) => { await act.run(() => api(`/api/admin/prices/${del.id}`, { method: 'DELETE', body: { reason } }), 'Price deleted.'); }} />
      ) : null}
    </>
  );
}

function AddPrice({ o, onClose, onDone }: { o: Options; onClose: () => void; onDone: () => void }) {
  const [marketId, setMarketId] = useState(o.markets[0]?.id ?? '');
  const [cropId, setCropId] = useState('');
  const crop = o.crops.find((c) => c.id === cropId);
  const unitChoices = o.units.filter((u) => !crop || !crop.unitIds.length || crop.unitIds.includes(u.id));
  const [unitId, setUnitId] = useState('');
  const [low, setLow] = useState('');
  const [high, setHigh] = useState('');
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const lo = toMinor(low); const hi = toMinor(high);
  const unit = unitChoices.find((u) => u.id === unitId) ? unitId : '';
  const ready = !!marketId && !!cropId && !!unit && lo !== null && lo > 0 && hi !== null && hi >= lo && !!day;
  return (
    <FormDialog title="Record a market price" submitLabel="Save price" ready={ready} onClose={onClose}
      onSubmit={async () => { await api('/api/admin/prices', { method: 'POST', body: { marketId, cropId, unitId: unit, lowMinor: lo, highMinor: hi, observedOn: day } }); onDone(); }}>
      <Field label="Market"><select value={marketId} onChange={(e) => setMarketId(e.target.value)}>{o.markets.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.district})</option>)}</select></Field>
      <Field label="Crop"><select value={cropId} onChange={(e) => { setCropId(e.target.value); setUnitId(''); }}><option value="">Choose…</option>{o.crops.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Unit of sale"><select value={unit} onChange={(e) => setUnitId(e.target.value)}><option value="">Choose…</option>{unitChoices.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <div className="row">
        <Field label="Lowest price (SLE)"><input value={low} onChange={(e) => setLow(e.target.value)} inputMode="decimal" /></Field>
        <Field label="Highest price (SLE)"><input value={high} onChange={(e) => setHigh(e.target.value)} inputMode="decimal" /></Field>
      </div>
      <Field label="Day seen"><input type="date" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDay(e.target.value)} /></Field>
    </FormDialog>
  );
}

/** Correct a recorded price. A reason is required; the old values stay in the audit log. */
function EditPrice({ o, p, onClose, onDone }: { o: Options; p: Recent; onClose: () => void; onDone: () => void }) {
  const [marketId, setMarketId] = useState(p.marketId);
  const [cropId, setCropId] = useState(p.cropId);
  const crop = o.crops.find((c) => c.id === cropId);
  const unitChoices = o.units.filter((u) => !crop || !crop.unitIds.length || crop.unitIds.includes(u.id) || u.id === p.unitId);
  const [unitId, setUnitId] = useState(p.unitId);
  const [low, setLow] = useState(String(p.lowMinor / 100));
  const [high, setHigh] = useState(String(p.highMinor / 100));
  const [day, setDay] = useState(p.observedOn);
  const [reason, setReason] = useState('');
  const lo = toMinor(low); const hi = toMinor(high);
  const unit = unitChoices.find((u) => u.id === unitId) ? unitId : '';
  const ready = !!marketId && !!cropId && !!unit && lo !== null && lo > 0 && hi !== null && hi >= lo && !!day && reason.trim().length >= 10;
  return (
    <FormDialog title="Edit market price" submitLabel="Save changes" ready={ready} onClose={onClose}
      onSubmit={async () => { await api(`/api/admin/prices/${p.id}`, { method: 'PUT', body: { marketId, cropId, unitId: unit, lowMinor: lo, highMinor: hi, observedOn: day, reason: reason.trim() } }); onDone(); }}>
      <Field label="Market"><select value={marketId} onChange={(e) => setMarketId(e.target.value)}>{o.markets.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.district})</option>)}</select></Field>
      <Field label="Crop"><select value={cropId} onChange={(e) => { setCropId(e.target.value); setUnitId(''); }}>{o.crops.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Unit of sale"><select value={unit} onChange={(e) => setUnitId(e.target.value)}><option value="">Choose…</option>{unitChoices.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}</select></Field>
      <div className="row">
        <Field label="Lowest price (SLE)"><input value={low} onChange={(e) => setLow(e.target.value)} inputMode="decimal" /></Field>
        <Field label="Highest price (SLE)"><input value={high} onChange={(e) => setHigh(e.target.value)} inputMode="decimal" /></Field>
      </div>
      <Field label="Day seen"><input type="date" value={day} max={new Date().toISOString().slice(0, 10)} onChange={(e) => setDay(e.target.value)} /></Field>
      <Field label="Reason for the change (at least 10 characters)"><input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} /></Field>
    </FormDialog>
  );
}

function AddMarket({ o, onClose, onDone }: { o: Options; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [districtId, setDistrictId] = useState(o.districts[0]?.id ?? '');
  return (
    <FormDialog title="New market" submitLabel="Add market" ready={name.trim().length >= 2 && !!districtId} onClose={onClose}
      onSubmit={async () => { await api('/api/admin/markets', { method: 'POST', body: { name: name.trim(), districtId } }); onDone(); }}>
      <Field label="Market name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field label="District"><select value={districtId} onChange={(e) => setDistrictId(e.target.value)}>{o.districts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
    </FormDialog>
  );
}
