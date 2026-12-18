'use client';
import { useState } from 'react';
import { api, newKey } from '../_lib/api';
import { dateTime, money, toMinor } from '../_lib/format';
import { Btn, Card, DataTable, Field, KV, Notice, PageHeader, ReasonDialog, StatusBadge, useLoad } from '../_components/ui';

interface Balance {
  earnedMinor: number; costsMinor: number; costs: { discountsMinor: number; monimeFeesMinor: number; refundLossMinor: number };
  netProfitMinor: number; takenMinor: number; inProgressMinor: number; withdrawableMinor: number; canWithdrawMinor: number; feePercent: number;
  destination: { providerId: string; phone: string } | null;
}
interface Withdrawal { id: string; amountMinor: number; feeMinor: number | null; reason: string; status: string; phone: string; providerId: string; failureMessage: string | null; createdAt: string; completedAt: string | null }

export default function PlatformPage() {
  const { data, error, reload } = useLoad<{ balance: Balance; withdrawals: Withdrawal[] }>('/api/admin/platform');
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [key, setKey] = useState(newKey());
  const [done, setDone] = useState('');
  const b = data?.balance;
  const minor = toMinor(amount);
  const tooMuch = minor !== null && b ? minor > b.canWithdrawMinor : false;

  return (
    <>
      <PageHeader title="Platform earnings" subtitle={b ? `Current platform fee · ${b.feePercent}% of eligible produce sales. Delivery fees are excluded.` : undefined}
        actions={<Btn kind="primary" disabled={!b || !b.destination || b.canWithdrawMinor <= 0} onClick={() => { setAmount(''); setKey(newKey()); setOpen(true); }}>Withdraw earnings</Btn>} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      {b && !b.destination ? <Notice kind="warn">No payout phone is set. Ask an admin with the settings permission to set the platform payout network and phone number under Settings.</Notice> : null}
      {b ? (
        <div className="grid cols-2">
          <Card title="Available to withdraw">
            <p style={{ fontSize: '1.8rem', fontWeight: 700, margin: 0 }}>{money(b.canWithdrawMinor)}</p>
            <p className="muted small">Goes to {b.destination ? `${b.destination.providerId} ${b.destination.phone}` : 'no phone set'}.</p>
            <dl className="finance-summary">
              <div><dt>Net profit</dt><dd>{money(b.netProfitMinor)}</dd></div>
              <div><dt>Withdrawals in progress</dt><dd>{money(b.inProgressMinor)}</dd></div>
            </dl>
          </Card>
          <Card title="Earnings breakdown">
            <KV rows={[
              ['Earned (our fees)', money(b.earnedMinor)],
              ['Costs: discounts we funded', money(b.costs.discountsMinor)],
              ['Costs: Monime fees we paid', money(b.costs.monimeFeesMinor)],
              ['Costs: lost on refunds', money(b.costs.refundLossMinor)],
              ['Net profit after costs', money(b.netProfitMinor)],
              ['Already taken out', money(b.takenMinor)],
              ['Of that, still on its way', money(b.inProgressMinor)],
              ['Left to withdraw', money(b.withdrawableMinor)],
            ]} />
          </Card>
        </div>
      ) : null}
      <Card title="Withdrawal history">
        <DataTable error={error} rows={data?.withdrawals} empty="No platform withdrawals yet." cols={[
          { header: 'When', cell: (w) => dateTime(w.createdAt) },
          { header: 'Amount', className: 'right', cell: (w) => money(w.amountMinor) },
          { header: 'Fee', className: 'right', cell: (w) => (w.feeMinor === null ? '—' : money(w.feeMinor)) },
          { header: 'To', cell: (w) => `${w.providerId} ${w.phone}` },
          { header: 'Reason', cell: (w) => w.reason },
          { header: 'Status', cell: (w) => <><StatusBadge status={w.status} />{w.failureMessage ? <div className="small muted">{w.failureMessage}</div> : null}</> },
        ]} />
      </Card>
      {open && b ? (
        <ReasonDialog title="Withdraw platform earnings" confirmLabel="Withdraw" onClose={() => setOpen(false)} extraReady={minor !== null && minor > 0 && !tooMuch}
          intro={`You can take out at most ${money(b.canWithdrawMinor)}. The money is sent through Monime to ${b.destination?.providerId} ${b.destination?.phone}. This is recorded in the audit log.`}
          onConfirm={async (reason) => {
            await api('/api/admin/platform/withdrawals', { method: 'POST', idempotencyKey: key, body: { amountMinor: minor, reason } });
            setDone('The withdrawal was sent to Monime. It shows as completed when Monime confirms it (usually within a few minutes).'); reload();
          }}
          extra={<Field label="Amount in SLE (for example 250.00)" hint={tooMuch ? 'That is more than the platform has earned.' : undefined}><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" autoFocus /></Field>} />
      ) : null}
    </>
  );
}
