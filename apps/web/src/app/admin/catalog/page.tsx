'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime } from '../_lib/format';
import { Badge, Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, useLoad } from '../_components/ui';

interface Category { id: string; nameEn: string; active: boolean }
interface Unit { id: string; code: string; name: string }
interface Range { unitId: string; minMinor: number; maxMinor: number }
interface Crop { id: string; nameEn: string; categoryId: string; shelfLifeDays: number; shelfLifeNeedsReview: boolean; active: boolean; unitIds: string[]; priceRanges: Range[] }
interface Req { id: string; name: string; categoryGuessId: string | null; note: string | null; status: string; createdAt: string; vendorName: string; decisionNote: string | null }
interface Other { name: string; listings: number; stores: number }
type Tab = 'requests' | 'other' | 'crops';
type ReqStatus = 'pending' | 'approved' | 'rejected' | 'duplicate';

export default function CatalogPage() {
  const [tab, setTab] = useState<Tab>('requests');
  const [rs, setRs] = useState<ReqStatus>('pending');
  const cats = useLoad<{ items: Category[] }>('/api/admin/catalog/categories');
  const units = useLoad<{ items: Unit[] }>('/api/admin/catalog/units');
  const crops = useLoad<{ items: Crop[] }>('/api/admin/catalog/crops');
  const reqs = useLoad<{ items: Req[] }>(tab === 'requests' ? `/api/admin/crop-requests?status=${rs}` : null);
  const others = useLoad<{ items: Other[] }>(tab === 'other' ? '/api/admin/catalog/other-names' : null);
  const [done, setDone] = useState('');
  const [approve, setApprove] = useState<Req | null>(null);
  const [reject, setReject] = useState<Req | null>(null);
  const [dup, setDup] = useState<Req | null>(null);
  const [map, setMap] = useState<Other | null>(null);
  const [edit, setEdit] = useState<Crop | 'new' | null>(null);
  const catName = (id: string | null) => cats.data?.items.find((c) => c.id === id)?.nameEn ?? '—';
  const reloadAll = () => { reqs.reload(); others.reload(); crops.reload(); };

  return (
    <>
      <PageHeader title="Catalog and crop requests" subtitle="Manage crops, shelf life and price ranges. Review requests from vendors."
        actions={<Btn kind="primary" onClick={() => setEdit('new')}>New crop</Btn>} />
      <Tabs value={tab} onChange={setTab} items={[['requests', 'Crop requests'], ['other', '“Other” names'], ['crops', 'Crops']]} />
      {done ? <Notice kind="ok">{done}</Notice> : null}
      {reqs.error || others.error || crops.error ? <Notice kind="error">{reqs.error ?? others.error ?? crops.error}</Notice> : null}

      {tab === 'requests' ? (
        <>
          <Tabs value={rs} onChange={setRs} items={[['pending', 'Waiting'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['duplicate', 'Duplicates']]} />
          <Card><DataTable error={reqs.error} onRetry={reqs.reload} rows={reqs.data?.items} empty="No requests in this list." cols={[
            { header: 'Crop asked for', cell: (r) => <><b>{r.name}</b><div className="muted small">{r.note ?? ''}</div></> },
            { header: 'Vendor', cell: (r) => r.vendorName },
            { header: 'Category guess', cell: (r) => catName(r.categoryGuessId) },
            { header: 'Sent', cell: (r) => dateTime(r.createdAt) },
            { header: '', className: 'nowrap', cell: (r) => r.status === 'pending' ? (
              <div className="row" style={{ gap: '.4rem' }}>
                <Btn small kind="primary" onClick={() => setApprove(r)}>Approve</Btn>
                <Btn small onClick={() => setDup(r)}>Already exists</Btn>
                <Btn small onClick={() => setReject(r)}>Reject</Btn>
              </div>
            ) : <><StatusBadge status={r.status} /> <span className="muted small">{r.decisionNote ?? ''}</span></> },
          ]} /></Card>
        </>
      ) : null}

      {tab === 'other' ? (
        <Card>
          <p className="muted small">Names vendors typed when their crop was not in the list, most used first. Map a name to a real crop and every listing with that name follows the crop’s shelf life.</p>
          <DataTable error={others.error} onRetry={others.reload} rows={others.data?.items} empty="Nobody used a custom crop name." cols={[
            { header: 'Name', cell: (o) => <b>{o.name}</b> }, { header: 'Listings', className: 'right', cell: (o) => o.listings }, { header: 'Stores', className: 'right', cell: (o) => o.stores },
            { header: '', cell: (o) => <Btn small onClick={() => setMap(o)}>Map to a crop</Btn> },
          ]} />
        </Card>
      ) : null}

      {tab === 'crops' ? (
        <Card>
          <DataTable error={crops.error} onRetry={crops.reload} rows={crops.data?.items} empty="No crops yet." cols={[
            { header: 'Crop', cell: (c) => <><b>{c.nameEn}</b> {!c.active ? <Badge kind="bad">Hidden</Badge> : null}</> },
            { header: 'Category', cell: (c) => catName(c.categoryId) },
            { header: 'Fresh for', className: 'right', cell: (c) => <>{c.shelfLifeDays} days {c.shelfLifeNeedsReview ? <Badge kind="warn">estimate</Badge> : null}</> },
            { header: 'Price limits', cell: (c) => (c.priceRanges.length ? `${c.priceRanges.length} set` : <span className="muted">none (set under Price control)</span>) },
            { header: '', cell: (c) => <Btn small onClick={() => setEdit(c)}>Edit</Btn> },
          ]} />
        </Card>
      ) : null}

      {approve ? <ApproveDialog req={approve} cats={cats.data?.items ?? []} units={units.data?.items ?? []} onClose={() => setApprove(null)} onDone={() => { setDone('Crop approved and added to the catalog.'); reloadAll(); }} /> : null}
      {reject ? (
        <ReasonDialog title={`Reject “${reject.name}”`} danger confirmLabel="Reject" onClose={() => setReject(null)} intro="The vendor is told the reason."
          onConfirm={async (reason) => { await api(`/api/admin/crop-requests/${reject.id}/reject`, { method: 'POST', body: { reason } }); setDone('Request rejected.'); reloadAll(); }} />
      ) : null}
      {dup ? <DuplicateDialog req={dup} crops={crops.data?.items ?? []} onClose={() => setDup(null)} onDone={() => { setDone('Marked as already existing.'); reloadAll(); }} /> : null}
      {map ? <MapDialog other={map} crops={crops.data?.items ?? []} onClose={() => setMap(null)} onDone={() => { setDone('Listings now use the real crop.'); reloadAll(); }} /> : null}
      {edit ? <CropDialog crop={edit === 'new' ? null : edit} cats={cats.data?.items ?? []} units={units.data?.items ?? []} onClose={() => setEdit(null)} onDone={() => { setDone('Saved.'); reloadAll(); }} /> : null}
    </>
  );
}

function UnitPicker({ units, value, onChange }: { units: Unit[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <Field label="Units a vendor may sell it in">
      <div className="row">
        {units.map((u) => (
          <label key={u.id} className="row" style={{ gap: '.3rem' }}>
            <input type="checkbox" checked={value.includes(u.id)} onChange={(e) => onChange(e.target.checked ? [...value, u.id] : value.filter((x) => x !== u.id))} /> {u.name}
          </label>
        ))}
      </div>
    </Field>
  );
}

function ApproveDialog({ req, cats, units, onClose, onDone }: { req: Req; cats: Category[]; units: Unit[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(req.name);
  const [cat, setCat] = useState(req.categoryGuessId ?? '');
  const [days, setDays] = useState('5');
  const [unitIds, setUnitIds] = useState<string[]>([]);
  const d = Number(days);
  return (
    <FormDialog title={`Approve “${req.name}”`} submitLabel="Add to the catalog" onClose={onClose} ready={!!cat && unitIds.length > 0 && Number.isInteger(d) && d >= 1 && d <= 365 && name.trim().length >= 2}
      intro="This creates the crop. The shelf life is your best estimate; you can change it later."
      onSubmit={async () => { await api(`/api/admin/crop-requests/${req.id}/approve`, { method: 'POST', body: { nameEn: name.trim(), categoryId: cat, shelfLifeDays: d, shelfLifeNeedsReview: true, unitIds } }); onDone(); }}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field label="Category"><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Choose…</option>{cats.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></Field>
      <Field label="Days it stays fresh"><input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" /></Field>
      <UnitPicker units={units} value={unitIds} onChange={setUnitIds} />
    </FormDialog>
  );
}

function DuplicateDialog({ req, crops, onClose, onDone }: { req: Req; crops: Crop[]; onClose: () => void; onDone: () => void }) {
  const [cropId, setCropId] = useState('');
  const [note, setNote] = useState('');
  return (
    <FormDialog title={`“${req.name}” already exists`} submitLabel="Save" ready={!!cropId} onClose={onClose}
      intro="The vendor is told which crop to use instead."
      onSubmit={async () => { await api(`/api/admin/crop-requests/${req.id}/duplicate`, { method: 'POST', body: { duplicateOfCropId: cropId, ...(note.trim() ? { note: note.trim() } : {}) } }); onDone(); }}>
      <Field label="The crop that already exists"><select value={cropId} onChange={(e) => setCropId(e.target.value)}><option value="">Choose…</option>{crops.map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></Field>
      <Field label="Note (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} /></Field>
    </FormDialog>
  );
}

function MapDialog({ other, crops, onClose, onDone }: { other: Other; crops: Crop[]; onClose: () => void; onDone: () => void }) {
  const [cropId, setCropId] = useState('');
  return (
    <FormDialog title={`Map “${other.name}” to a crop`} submitLabel="Map it" ready={!!cropId} onClose={onClose}
      intro={`${other.listings} listing(s) use this name. They will become the crop you choose, with its shelf life.`}
      onSubmit={async () => { await api('/api/admin/catalog/other-names/map', { method: 'POST', body: { name: other.name, cropId } }); onDone(); }}>
      <Field label="Real crop"><select value={cropId} onChange={(e) => setCropId(e.target.value)}><option value="">Choose…</option>{crops.map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></Field>
    </FormDialog>
  );
}

function CropDialog({ crop, cats, units, onClose, onDone }: { crop: Crop | null; cats: Category[]; units: Unit[]; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(crop?.nameEn ?? '');
  const [cat, setCat] = useState(crop?.categoryId ?? '');
  const [days, setDays] = useState(String(crop?.shelfLifeDays ?? 5));
  const [unitIds, setUnitIds] = useState<string[]>(crop?.unitIds ?? []);
  const [active, setActive] = useState(crop?.active ?? true);
  const d = Number(days);
  const ready = name.trim().length >= 2 && !!cat && unitIds.length > 0 && Number.isInteger(d) && d >= 1 && d <= 365;
  return (
    <FormDialog title={crop ? `Edit ${crop.nameEn}` : 'New crop'} submitLabel="Save" ready={ready} onClose={onClose}
      onSubmit={async () => {
        const body = { nameEn: name.trim(), categoryId: cat, shelfLifeDays: d, shelfLifeNeedsReview: false, unitIds, ...(crop ? { active } : {}) };
        if (crop) await api(`/api/admin/catalog/crops/${crop.id}`, { method: 'PATCH', body });
        else await api('/api/admin/catalog/crops', { method: 'POST', body });
        onDone();
      }}>
      <Field label="Name"><input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></Field>
      <Field label="Category"><select value={cat} onChange={(e) => setCat(e.target.value)}><option value="">Choose…</option>{cats.filter((c) => c.active).map((c) => <option key={c.id} value={c.id}>{c.nameEn}</option>)}</select></Field>
      <Field label="Days it stays fresh" hint="Saving this confirms the number, so the “estimate” tag goes away."><input value={days} onChange={(e) => setDays(e.target.value)} inputMode="numeric" /></Field>
      <UnitPicker units={units} value={unitIds} onChange={setUnitIds} />
      <p className="small muted">The lowest and highest allowed price for each unit of sale are set under Price control.</p>
      {crop ? <label className="row" style={{ gap: '.4rem' }}><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Visible to vendors</label> : null}
    </FormDialog>
  );
}
