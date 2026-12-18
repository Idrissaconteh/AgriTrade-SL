'use client';
import { useState } from 'react';
import { useParams } from 'next/navigation';
import { api } from '../../_lib/api';
import { dateTime, label, money, toMinor } from '../../_lib/format';
import { Btn, Card, DataTable, Field, KV, Notice, PageHeader, ReasonDialog, StatusBadge, Loading, useLoad } from '../../_components/ui';

interface Detail {
  id: string; status: string; buyerName: string; buyerEmail: string | null; storeName: string; vendorStatus: string; createdAt: string; paidAt: string | null;
  money: { subtotalMinor: number; discountMinor: number; totalMinor: number; platformFeeMinor: number; vendorGrossMinor: number; monimeFeeMinor: number; vendorNetMinor: number | null; refundedMinor: number; refundableMinor: number };
  fulfilment: { method: string; note: string | null };
  items: Array<{ id: string; cropName: string; unitName: string; unitScale: number; unitPriceMinor: number; quantity: number; lineTotalMinor: number }>;
  timeline: Array<{ id: string; fromStatus: string | null; toStatus: string; reason: string | null; createdAt: string }>;
  payments: Array<{ id: string; status: string; amountMinor: number; receivedMinor: number | null; monimeFeeMinor: number | null; createdAt: string }>;
  refunds: Array<{ id: string; amountMinor: number; reason: string; status: string; paidReference: string | null; createdAt: string }>;
  complaint: { status: string; note: string | null } | null;
  rating: { stars: number; comment: string | null; removedAt: string | null } | null;
  ledger: Array<{ id: string; kind: string; memo: string | null; createdAt: string; entries: Array<{ account: string; amountMinor: number }> }>;
}

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { data, error, reload } = useLoad<{ order: Detail }>(`/api/admin/orders/${id}`);
  const [dlg, setDlg] = useState<'finish' | 'refund' | null>(null);
  const [amount, setAmount] = useState('');
  const [done, setDone] = useState('');
  const o = data?.order;
  const finishable = !!o && ['paid', 'fulfilled', 'disputed', 'paid_needs_review'].includes(o.status) && o.money.vendorNetMinor !== null;
  const refundable = !!o && ['paid', 'fulfilled', 'completed', 'disputed', 'refund_pending', 'paid_needs_review'].includes(o.status) && o.money.vendorNetMinor !== null && o.money.refundableMinor > 0;
  const minor = amount.trim() === '' ? undefined : toMinor(amount);
  const amountBad = amount.trim() !== '' && (minor === null || (minor ?? 0) <= 0 || (minor ?? 0) > (o?.money.refundableMinor ?? 0));

  return (
    <>
      <PageHeader title={`Order ${id.slice(0, 8)}`} subtitle={o ? <>{o.storeName} · {o.buyerName} ({o.buyerEmail ?? 'no email'})</> : undefined}
        actions={o ? <>
          {finishable ? <Btn kind="primary" onClick={() => setDlg('finish')}>Finish order (pay the vendor)</Btn> : null}
          {refundable ? <Btn onClick={() => { setAmount(''); setDlg('refund'); }}>Refund the buyer</Btn> : null}
        </> : undefined} />
      {error ? <Notice kind="error">{error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}
      {!data && !error ? <Card><Loading /></Card> : null}
      {o && o.vendorStatus !== 'active' ? <Notice kind="warn">The vendor’s account is {o.vendorStatus}. Finish the order to pay them, or refund the buyer.</Notice> : null}
      {o ? (
        <>
          <div className="grid cols-2">
            <Card title="Order"><KV rows={[
              ['Status', <StatusBadge key="s" status={o.status} />], ['Placed', dateTime(o.createdAt)], ['Paid', dateTime(o.paidAt)],
              ['Handover', `${label(o.fulfilment.method)}${o.fulfilment.note ? ` · ${o.fulfilment.note}` : ''}`],
              ...(o.complaint ? [['Freshness complaint', <><StatusBadge key="c" status={o.complaint.status} /> {o.complaint.note ?? ''}</>] as [string, React.ReactNode]] : []),
              ...(o.rating ? [['Rating', `${o.rating.stars} stars${o.rating.removedAt ? ' (removed)' : ''}${o.rating.comment ? ` · ${o.rating.comment}` : ''}`] as [string, string]] : []),
            ]} /></Card>
            <Card title="Money"><KV rows={[
              ['Items', money(o.money.subtotalMinor)], ['Discount', money(-o.money.discountMinor)], ['Buyer paid', <b key="t">{money(o.money.totalMinor)}</b>],
              ['Our fee', money(o.money.platformFeeMinor)], ['Monime fee', money(o.money.monimeFeeMinor)],
              ['Vendor earns', o.money.vendorNetMinor === null ? 'not settled yet' : money(o.money.vendorNetMinor)],
              ['Refunded so far', money(o.money.refundedMinor)],
            ]} /></Card>
          </div>
          <Card title="Items"><DataTable rows={o.items} cols={[
            { header: 'Crop', cell: (i) => `${i.cropName} (${i.unitName.toLowerCase()})` },
            { header: 'Price', className: 'right', cell: (i) => money(i.unitPriceMinor) },
            { header: 'Quantity', className: 'right', cell: (i) => i.quantity / i.unitScale },
            { header: 'Line total', className: 'right', cell: (i) => money(i.lineTotalMinor) },
          ]} /></Card>
          <Card title="What happened"><DataTable rows={o.timeline} cols={[
            { header: 'When', cell: (e) => dateTime(e.createdAt) },
            { header: 'Change', cell: (e) => <>{e.fromStatus ? <StatusBadge status={e.fromStatus} /> : 'new'} → <StatusBadge status={e.toStatus} /></> },
            { header: 'Note', cell: (e) => e.reason ?? '' },
          ]} /></Card>
          <div className="grid cols-2">
            <Card title="Payments"><DataTable rows={o.payments} empty="No payment attempt." cols={[
              { header: 'Status', cell: (p) => <StatusBadge status={p.status} /> },
              { header: 'Asked', className: 'right', cell: (p) => money(p.amountMinor) },
              { header: 'Received', className: 'right', cell: (p) => money(p.receivedMinor) },
              { header: 'Monime fee', className: 'right', cell: (p) => money(p.monimeFeeMinor) },
            ]} /></Card>
            <Card title="Refunds"><DataTable rows={o.refunds} empty="No refunds." cols={[
              { header: 'Amount', className: 'right', cell: (r) => money(r.amountMinor) },
              { header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
              { header: 'Reason', cell: (r) => r.reason },
            ]} /></Card>
          </div>
          <Card title="Ledger entries for this order">
            <DataTable rows={o.ledger} empty="No money has moved yet." cols={[
              { header: 'When', cell: (j) => dateTime(j.createdAt) },
              { header: 'What', cell: (j) => <>{label(j.kind)}<div className="muted small">{j.memo ?? ''}</div></> },
              { header: 'Lines (debit +, credit −)', cell: (j) => <div className="small mono">{j.entries.map((e, i) => <div key={i}>{e.account}: {e.amountMinor > 0 ? '+' : ''}{(e.amountMinor / 100).toFixed(2)}</div>)}</div> },
            ]} />
          </Card>
        </>
      ) : null}

      {dlg === 'finish' && o ? (
        <ReasonDialog title="Finish this order" confirmLabel="Finish and pay the vendor" onClose={() => setDlg(null)}
          intro={`The order is marked completed and the vendor’s earnings (${money(o.money.vendorNetMinor)}) become available to them. Use this when the order was fine.`}
          onConfirm={async (reason) => { await api(`/api/admin/orders/${id}/resolve`, { method: 'POST', body: { decision: 'finish', reason } }); setDone('The order is finished and the vendor is paid.'); reload(); }} />
      ) : null}
      {dlg === 'refund' && o ? (
        <ReasonDialog title="Refund the buyer" danger confirmLabel="Record the refund" onClose={() => setDlg(null)} extraReady={!amountBad}
          intro={`This records that the buyer is owed money. The vendor’s share leaves their balance now. You then pay the buyer by hand and mark it paid under Money > Refunds. At most ${money(o.money.refundableMinor)} can still be refunded.`}
          onConfirm={async (reason) => { await api(`/api/admin/orders/${id}/resolve`, { method: 'POST', body: { decision: 'refund', reason, ...(minor ? { amountMinor: minor } : {}) } }); setDone('The refund is recorded. Pay the buyer and mark it as paid under Money.'); reload(); }}
          extra={<Field label="Amount in SLE (leave empty to refund everything that is left)" hint={amountBad ? 'Enter an amount such as 250.00, no more than what is left.' : undefined}><input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" /></Field>} />
      ) : null}
    </>
  );
}
