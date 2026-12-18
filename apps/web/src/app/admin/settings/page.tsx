'use client';
import { useState } from 'react';
import { api } from '../_lib/api';
import { money, toMinor, dateTime } from '../_lib/format';
import { Badge, Btn, Card, Field, Notice, PageHeader, ReasonDialog, Loading, useLoad } from '../_components/ui';

interface Setting {
  key: string; group: string; label: string; description: string; kind: 'int' | 'enum' | 'phone'; unit?: 'bps' | 'minor' | 'days';
  min?: number; max?: number; values?: string[]; nullable?: boolean; default: unknown; value: unknown; isDefault: boolean; updatedAt: string | null;
}
const GROUPS: Record<string, string> = { fees: 'Fees', withdrawals: 'Withdrawals', platform_payout: 'Where the platform receives its earnings', prices: 'Market prices', data: 'Data kept' };

/** How a stored value is shown to a person. Fee rates are stored in basis points (100 = 1%) and shown as percent. */
function show(s: Setting, v: unknown): string {
  if (v === null || v === undefined) return 'not set';
  if (s.unit === 'bps') return `${(Number(v) / 100).toString()}%`;
  if (s.unit === 'minor') return money(Number(v));
  return String(v);
}

function Editor({ s, onClose, onSaved }: { s: Setting; onClose: () => void; onSaved: () => void }) {
  const initial = s.value === null || s.value === undefined ? '' : s.unit === 'bps' ? String(Number(s.value) / 100) : s.unit === 'minor' ? (Number(s.value) / 100).toFixed(2) : String(s.value);
  const [text, setText] = useState(initial);
  // turn what was typed into the stored value; null means "not valid yet"
  let value: unknown = null; let ready = false; let problem = '';
  if (s.kind === 'int') {
    if (s.unit === 'bps') {
      const n = Number(text);
      const bps = Math.round(n * 100);
      ready = text.trim() !== '' && Number.isFinite(n) && Math.abs(n * 100 - bps) < 1e-9;
      value = bps;
      if (ready && (bps < (s.min ?? 0) || bps > (s.max ?? 10_000))) { ready = false; problem = `Allowed from ${(s.min ?? 0) / 100}% to ${(s.max ?? 0) / 100}%.`; }
    } else if (s.unit === 'minor') {
      const m = toMinor(text); ready = m !== null; value = m;
      if (ready && ((m as number) < (s.min ?? 0) || (m as number) > (s.max ?? Infinity))) { ready = false; problem = 'That amount is outside the allowed range.'; }
    } else {
      const n = Number(text); value = n;
      ready = text.trim() !== '' && Number.isSafeInteger(n) && n >= (s.min ?? 0) && n <= (s.max ?? Number.MAX_SAFE_INTEGER);
      if (!ready && text.trim()) problem = 'Enter a whole number within the allowed range.';
    }
  } else if (s.kind === 'enum') {
    value = text === '' ? null : text; ready = text !== '' || !!s.nullable;
  } else {
    value = text.trim() === '' ? null : text.trim(); ready = text.trim() !== '' ? /^\+[0-9]{8,15}$/.test(text.trim()) : !!s.nullable;
    if (!ready && text.trim()) problem = 'Use the international form, for example +23276123456.';
  }
  return (
    <ReasonDialog title={s.label} confirmLabel="Save setting" extraReady={ready && String(value) !== String(s.value)}
      onClose={onClose}
      intro={s.description}
      onConfirm={async (reason) => { await api(`/api/admin/settings/${s.key}`, { method: 'PUT', body: { value, reason } }); onSaved(); }}
      extra={
        <Field label={s.unit === 'bps' ? 'Percent (for example 1, 0.5 or 5)' : s.unit === 'minor' ? 'Amount in SLE (for example 10.00)' : 'Value'}
          hint={s.unit === 'bps' ? `Now ${show(s, s.value)}. Default ${show(s, s.default)}.` : `Now ${show(s, s.value)}. Default ${show(s, s.default)}.`}>
          {s.kind === 'enum' ? (
            <select value={text} onChange={(e) => setText(e.target.value)}>
              {s.nullable ? <option value="">Not set</option> : null}
              {s.values?.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
          ) : <input value={text} onChange={(e) => setText(e.target.value)} inputMode={s.kind === 'int' ? 'decimal' : 'tel'} />}
          {problem ? <div className="hint" style={{ color: 'var(--c-danger)' }}>{problem}</div> : null}
        </Field>
      } />
  );
}

export default function SettingsPage() {
  const { data, error, reload } = useLoad<{ items: Setting[] }>('/api/admin/settings');
  const [edit, setEdit] = useState<Setting | null>(null);
  const [saved, setSaved] = useState(false);
  const groups = [...new Set(data?.items.map((i) => i.group))];
  return (
    <>
      <PageHeader title="Settings" subtitle="Manage marketplace rules. Every change is recorded in the audit log." />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {saved ? <Notice kind="ok">Saved. The change applies right away; orders already placed keep the fee they were placed with.</Notice> : null}
      {!data && !error ? <Card><Loading /></Card> : null}
      {groups.map((g) => (
        <Card key={g} title={GROUPS[g] ?? g}>
          <div className="stack">
            {data?.items.filter((i) => i.group === g).map((s) => (
              <div key={s.key} className="row between" style={{ borderBottom: '1px solid var(--c-border)', paddingBottom: '.75rem' }}>
                <div style={{ flex: 1, minWidth: 220 }}>
                  <b>{s.label}</b> {s.isDefault ? <Badge>Default</Badge> : <Badge kind="info">Changed</Badge>}
                  <p className="muted small" style={{ margin: '.25rem 0 0' }}>{s.description}</p>
                  {s.updatedAt ? <p className="muted small" style={{ margin: 0 }}>Last changed {dateTime(s.updatedAt)}</p> : null}
                </div>
                <div className="row"><b style={{ fontSize: '1.15rem' }}>{show(s, s.value)}</b><Btn small onClick={() => { setSaved(false); setEdit(s); }}>Change</Btn></div>
              </div>
            ))}
          </div>
        </Card>
      ))}
      {edit ? <Editor s={edit} onClose={() => setEdit(null)} onSaved={() => { setSaved(true); reload(); }} /> : null}
    </>
  );
}
