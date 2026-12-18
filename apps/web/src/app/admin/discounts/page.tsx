'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime, money, toMinor } from '../_lib/format';
import { Btn, Card, DataTable, Field, FormDialog, Notice, PageHeader, StatusBadge, useAction, useLoad } from '../_components/ui';

interface Code {
  id: string; code: string; scope: 'platform' | 'store'; kind: 'percent' | 'fixed'; value: number; minOrderMinor: number; maxUses: number | null; maxUsesPerBuyer: number;
  startsAt: string; expiresAt: string; status: string; fundedBy: string;
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

export default function DiscountsPage() {
  const { data, error, reload } = useLoad<{ items: Code[] }>('/api/admin/discount-codes');
  const [add, setAdd] = useState(false);
  const act = useAction(reload);
  return (
    <>
      <PageHeader title="Discount codes" subtitle="Manage platform and vendor discount codes. The funding source stays visible on each code."
        actions={<Btn kind="primary" onClick={() => setAdd(true)}>New platform code</Btn>} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {act.msg ? <Notice kind={act.msg.kind}>{act.msg.text}</Notice> : null}
      <Card>
        <DataTable error={error} rows={data?.items} empty="No codes yet." cols={[
          { header: 'Code', cell: (c) => <span className="mono"><b>{c.code}</b></span> },
          { header: 'Who pays', cell: (c) => (c.scope === 'platform' ? 'Platform' : 'Vendor (store code)') },
          { header: 'Discount', cell: (c) => (c.kind === 'percent' ? `${c.value}%` : money(c.value)) },
          { header: 'Rules', cell: (c) => <span className="small">{c.minOrderMinor ? `Order of ${money(c.minOrderMinor)}+ · ` : ''}{c.maxUses ? `${c.maxUses} uses · ` : 'unlimited · '}{c.maxUsesPerBuyer} per buyer</span> },
          { header: 'Valid', cell: (c) => <span className="small">{dateTime(c.startsAt)} to {dateTime(c.expiresAt)}</span> },
          { header: 'Status', cell: (c) => <StatusBadge status={c.status} /> },
          { header: '', cell: (c) => <Btn small disabled={act.busy} onClick={() => act.run(() => api(`/api/admin/discount-codes/${c.id}`, { method: 'PATCH', body: { action: c.status === 'active' ? 'pause' : 'resume' } }), c.status === 'active' ? 'Paused.' : 'Resumed.')}>{c.status === 'active' ? 'Pause' : 'Resume'}</Btn> },
        ]} />
      </Card>
      {add ? <AddDialog onClose={() => setAdd(false)} onDone={reload} /> : null}
    </>
  );
}

function AddDialog({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'percent' | 'fixed'>('percent');
  const [value, setValue] = useState('10');
  const [min, setMin] = useState('');
  const [maxUses, setMaxUses] = useState('');
  const [perBuyer, setPerBuyer] = useState('1');
  const [from, setFrom] = useState(day(0));
  const [to, setTo] = useState(day(30));
  const v = kind === 'percent' ? Number(value) : toMinor(value);
  const valueOk = kind === 'percent' ? Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 50 : v !== null && v > 0;
  const minMinor = min.trim() === '' ? undefined : toMinor(min);
  const ready = /^[A-Za-z0-9_-]{4,20}$/.test(code.trim()) && valueOk && minMinor !== null && (maxUses === '' || Number(maxUses) > 0) && Number(perBuyer) > 0 && to > from;
  return (
    <FormDialog title="New platform discount code" submitLabel="Create code" ready={ready} onClose={onClose}
      onSubmit={async () => {
        await api('/api/admin/discount-codes', { method: 'POST', body: {
          code: code.trim().toUpperCase(), kind, value: v, ...(minMinor ? { minOrderMinor: minMinor } : {}), ...(maxUses ? { maxUses: Number(maxUses) } : {}),
          maxUsesPerBuyer: Number(perBuyer), startsAt: new Date(`${from}T00:00:00`).toISOString(), expiresAt: new Date(`${to}T23:59:59`).toISOString(),
        } });
        onDone();
      }}>
      <Field label="Code (4 to 20 letters or numbers)"><input value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} maxLength={20} /></Field>
      <div className="row">
        <Field label="Type"><select value={kind} onChange={(e) => { setKind(e.target.value as 'percent' | 'fixed'); setValue(e.target.value === 'percent' ? '10' : '5.00'); }}><option value="percent">Percent off</option><option value="fixed">Fixed amount off</option></select></Field>
        <Field label={kind === 'percent' ? 'Percent (1 to 50)' : 'Amount in SLE'}><input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" /></Field>
      </div>
      <Field label="Smallest order in SLE (optional)"><input value={min} onChange={(e) => setMin(e.target.value)} inputMode="decimal" /></Field>
      <div className="row">
        <Field label="Total uses (empty = unlimited)"><input value={maxUses} onChange={(e) => setMaxUses(e.target.value)} inputMode="numeric" /></Field>
        <Field label="Uses per buyer"><input value={perBuyer} onChange={(e) => setPerBuyer(e.target.value)} inputMode="numeric" /></Field>
      </div>
      <div className="row">
        <Field label="From"><input type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="Until"><input type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </div>
    </FormDialog>
  );
}
