'use client';
import Link from 'next/link';
import { useState } from 'react';
import { api } from '../_lib/api';
import { dateTime, money } from '../_lib/format';
import { Badge, Btn, Card, DataTable, Field, KV, Notice, PageHeader, ReasonDialog, StatusBadge, Tabs, Loading, useLoad } from '../_components/ui';

interface Summary {
  balanced: boolean; trialTotalMinor: number; cashInMonimeMinor: number; owedToVendorsPendingMinor: number; owedToVendorsAvailableMinor: number;
  withdrawalsInTransitMinor: number; refundsPayableMinor: number; unallocatedMinor: number; platformRevenueMinor: number; platformCostsMinor: number;
  refundsOwed: { count: number; amountMinor: number }; paymentsWithUnknownFee: number;
  cashCheck: { providerBalanceMinor: number | null; differenceMinor: number | null; matches: boolean | null } | null;
}
interface Refund { id: string; orderId: string; amountMinor: number; reason: string; status: string; createdAt: string; paidAt: string | null; paidReference: string | null }
interface VendorBalance { storeId: string; storeName: string; ownerName: string; ownerStatus: string; pendingMinor: number; availableMinor: number; inProgressMinor: number; withdrawnMinor: number }

interface WalletRow { storeId: string; storeName: string; accountId: string; ledgerOwedMinor: number; transfersWaitingMinor: number; expectedMinor: number; walletMinor: number | null; driftMinor: number | null }
interface WalletReport { enabled: boolean; mainAccountId: string | null; failedTransfers: number; rows: WalletRow[] }

export default function MoneyPage() {
  const [tab, setTab] = useState<'overview' | 'balances' | 'wallets' | 'refunds'>('overview');
  const [compare, setCompare] = useState(false);
  const sum = useLoad<{ summary: Summary }>(`/api/admin/ledger/summary${compare ? '?compare=1' : ''}`);
  const bal = useLoad<{ items: VendorBalance[] }>(tab === 'balances' ? '/api/admin/vendor-balances' : null);
  const wal = useLoad<WalletReport>(tab === 'wallets' ? '/api/admin/wallets' : null);
  const ref = useLoad<{ items: Refund[] }>(tab === 'refunds' ? '/api/admin/refunds' : null);
  const [pay, setPay] = useState<Refund | null>(null);
  const [reference, setReference] = useState('');
  const [done, setDone] = useState('');
  const s = sum.data?.summary;

  return (
    <>
      <PageHeader title="Money and balances" subtitle="Review ledger balances, compare Monime cash and track refunds." />
      <Tabs value={tab} onChange={setTab} items={[['overview', 'Overview'], ['balances', 'Vendor balances'], ['wallets', 'Vendor wallets'], ['refunds', 'Refunds']]} />
      {sum.error ? <Notice kind="error">{sum.error}</Notice> : null}
      {done ? <Notice kind="ok">{done}</Notice> : null}

      {tab === 'overview' && !s && !sum.error ? <Card><Loading /></Card> : null}
      {tab === 'overview' && s ? (
        <>
          <Notice kind={s.balanced ? 'ok' : 'error'}>{s.balanced ? 'The books balance.' : `The books do NOT balance (off by ${money(s.trialTotalMinor)}). Do not make changes and call the developer.`}</Notice>
          <div className="grid cols-2">
            <Card title="Monime cash · ledger balance">
              <p style={{ fontSize: '1.6rem', fontWeight: 700, margin: 0 }}>{money(s.cashInMonimeMinor)}</p>
              <p className="muted small">Recorded in the ledger. Compare with Monime to verify cash held.</p>
              <KV rows={[
                ['Owed to vendors, available', money(s.owedToVendorsAvailableMinor)],
                ['Owed to vendors, pending', money(s.owedToVendorsPendingMinor)],
                ['Withdrawals in progress', money(s.withdrawalsInTransitMinor)],
                ['Refunds owed to buyers', money(s.refundsPayableMinor)],
                ['Unallocated funds', money(s.unallocatedMinor)],
                ['The platform (earned minus costs)', money(s.platformRevenueMinor - s.platformCostsMinor)],
              ]} />
            </Card>
            <Card title="Reconcile with Monime" actions={<Btn small onClick={() => { setCompare(true); sum.reload(); }}>Compare now</Btn>}>
              {!s.cashCheck ? <p className="muted">Press “Compare now” to read the real Monime balance and compare it with our books.</p>
                : s.cashCheck.matches === null ? <Notice kind="warn">The Monime balance cannot be read with the tokens we have (it needs the optional Financial Account viewer token).</Notice>
                : s.cashCheck.matches ? <Notice kind="ok">Matches. Monime says {money(s.cashCheck.providerBalanceMinor)}.</Notice>
                : <Notice kind="error">Does not match. Monime says {money(s.cashCheck.providerBalanceMinor)}; our books say {money(s.cashInMonimeMinor)} (difference {money(s.cashCheck.differenceMinor)}).</Notice>}
              {s.paymentsWithUnknownFee ? <Notice kind="warn">Payments with unconfirmed Monime fees · {s.paymentsWithUnknownFee}. Verify fees before closing reconciliation.</Notice> : null}
            </Card>
          </div>
        </>
      ) : null}

      {tab === 'balances' ? (
        <Card>
          {bal.error ? <Notice kind="error">{bal.error}</Notice> : null}
          <DataTable error={bal.error} onRetry={bal.reload} rows={bal.data?.items} empty="No vendor has earned anything yet." cols={[
            { header: 'Store', cell: (r) => <>{r.storeName} <span className="muted small">{r.ownerName}</span> {r.ownerStatus !== 'active' ? <StatusBadge status={r.ownerStatus} /> : null}</> },
            { header: 'Available', className: 'right', cell: (r) => money(r.availableMinor) },
            { header: 'Pending', className: 'right', cell: (r) => money(r.pendingMinor) },
            { header: 'In progress', className: 'right', cell: (r) => money(r.inProgressMinor) },
            { header: 'Withdrawn', className: 'right', cell: (r) => money(r.withdrawnMinor) },
          ]} />
        </Card>
      ) : null}

      {tab === 'wallets' ? (
        <Card title="Vendor wallets">
          <p className="muted small">Every approved vendor has their own Monime wallet. A buyer pays straight into it, our share moves to the main account, and a withdrawal is paid out of it. A wallet should hold what the ledger says the vendor is owed. Earnings paid before a vendor had a wallet show as a difference until they are withdrawn.</p>
          {wal.error ? <Notice kind="error">{wal.error}</Notice> : null}
          {wal.data && !wal.data.enabled ? <Notice kind="warn">Wallets are off. Set MONIME_WALLET_TOKEN and MONIME_MAIN_ACCOUNT_ID on the server to turn them on. Until then every payment goes to the main account.</Notice> : null}
          {wal.data && wal.data.failedTransfers > 0 ? <Notice kind="error">{wal.data.failedTransfers} transfer(s) between a wallet and the main account failed. Check the Monime dashboard.</Notice> : null}
          <DataTable error={wal.error} onRetry={wal.reload} rows={wal.data?.rows} empty="No vendor wallets yet. They are made when a vendor is approved." cols={[
            { header: 'Store', cell: (r) => <>{r.storeName} <span className="muted small mono">{r.accountId}</span></> },
            { header: 'Ledger owes', className: 'right', cell: (r) => money(r.ledgerOwedMinor) },
            { header: 'Moving to us', className: 'right', cell: (r) => money(r.transfersWaitingMinor) },
            { header: 'Wallet should hold', className: 'right', cell: (r) => money(r.expectedMinor) },
            { header: 'Wallet holds', className: 'right', cell: (r) => (r.walletMinor === null ? 'unknown' : money(r.walletMinor)) },
            { header: 'Difference', className: 'right', cell: (r) => (r.driftMinor === null ? '' : r.driftMinor === 0 ? <Badge kind="good">matches</Badge> : <Badge kind="warn">{money(r.driftMinor)}</Badge>) },
          ]} />
        </Card>
      ) : null}

      {tab === 'refunds' ? (
        <Card title="Refunds" actions={<Badge kind="warn">{s ? `${s.refundsOwed.count} to pay (${money(s.refundsOwed.amountMinor)})` : ''}</Badge>}>
          <p className="muted small">Monime has no refund call in its documentation, so you pay the buyer by hand (for example from the Monime dashboard) and then mark the refund as paid here with the reference.</p>
          {ref.error ? <Notice kind="error">{ref.error}</Notice> : null}
          <DataTable error={ref.error} onRetry={ref.reload} rows={ref.data?.items} empty="No refunds recorded." cols={[
            { header: 'When', cell: (r) => dateTime(r.createdAt) },
            { header: 'Order', cell: (r) => <Link href={`/admin/orders/${r.orderId}`} className="mono">{r.orderId.slice(0, 8)}</Link> },
            { header: 'Amount', className: 'right', cell: (r) => money(r.amountMinor) },
            { header: 'Reason', cell: (r) => r.reason },
            { header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
            { header: '', cell: (r) => r.status === 'owed' ? <Btn small kind="primary" onClick={() => { setReference(''); setPay(r); }}>Mark as paid</Btn> : <span className="muted small">{r.paidReference}</span> },
          ]} />
        </Card>
      ) : null}

      {pay ? (
        <ReasonDialog title="Mark refund as paid" confirmLabel="Mark as paid" noReason extraReady={reference.trim().length >= 3} onClose={() => setPay(null)}
          intro={`Only do this after you have really sent ${money(pay.amountMinor)} to the buyer. The reference below is the transfer number or a short note.`}
          onConfirm={async () => { await api(`/api/admin/refunds/${pay.id}/paid`, { method: 'POST', body: { reference: reference.trim() } }); setDone('The refund is marked as paid.'); ref.reload(); sum.reload(); }}
          extra={<Field label="Reference of the transfer"><input value={reference} onChange={(e) => setReference(e.target.value)} maxLength={120} /></Field>} />
      ) : null}
    </>
  );
}
