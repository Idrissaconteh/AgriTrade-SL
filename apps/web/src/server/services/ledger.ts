// server/services/ledger.ts
// The internal double-entry ledger. All money in the app is tracked here; Monime only holds one pool of cash.
// Rules (also enforced by database triggers, see migration 0006): every journal sums to 0, nothing is ever changed or deleted,
// every journal has a unique key so a retry posts once. Debit is positive, credit is negative, integer SLE minor units.
// Design: agritrade-context/context/content/commerce/internal-ledger.md
import { and, eq, isNull, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { ledgerAccounts, ledgerEntries, ledgerJournals, orders, payoutRequests, type LedgerKind } from '@/server/db/schema';
import type { SaleSplit } from '@/server/lib/fees';

type Tx = DbOrTx;
type OrderRow = typeof orders.$inferSelect;
type PayoutRow = typeof payoutRequests.$inferSelect;

export interface JournalLine { account: LedgerKind; storeId?: string | null; amountMinor: number }
export interface JournalInput {
  kind: string; key: string; lines: JournalLine[];
  orderId?: string | null; storeId?: string | null; refId?: string | null; memo?: string | null; createdByUserId?: string | null;
}

/** Find the account, or create it the first time it is needed. Safe when two requests race. */
export async function accountId(tx: Tx, kind: LedgerKind, storeId: string | null = null): Promise<string> {
  const find = () => tx.select({ id: ledgerAccounts.id }).from(ledgerAccounts)
    .where(and(eq(ledgerAccounts.kind, kind), storeId ? eq(ledgerAccounts.storeId, storeId) : isNull(ledgerAccounts.storeId)));
  const [a] = await find();
  if (a) return a.id;
  const [made] = await tx.insert(ledgerAccounts).values({ kind, storeId }).onConflictDoNothing().returning({ id: ledgerAccounts.id });
  if (made) return made.id;
  return (await find())[0].id;
}

/**
 * Post one balanced journal. Returns created:false when the key was already posted (a retry), without posting again.
 * Lines of 0 are dropped. The journal must keep at least two lines and sum to 0.
 */
export async function postJournal(tx: Tx, j: JournalInput): Promise<{ created: boolean; journalId: string }> {
  const lines = j.lines.filter((l) => l.amountMinor !== 0);
  for (const l of lines) if (!Number.isSafeInteger(l.amountMinor)) throw new Error(`Journal ${j.key}: amounts must be whole numbers`);
  if (lines.length < 2) throw new Error(`Journal ${j.key} needs at least two non-zero lines`);
  const sum = lines.reduce((a, l) => a + l.amountMinor, 0);
  if (sum !== 0) throw new Error(`Journal ${j.key} does not balance (sum ${sum})`);

  const [row] = await tx.insert(ledgerJournals).values({
    kind: j.kind, key: j.key, orderId: j.orderId ?? null, storeId: j.storeId ?? null, refId: j.refId ?? null,
    memo: j.memo ?? null, createdByUserId: j.createdByUserId ?? null,
  }).onConflictDoNothing({ target: ledgerJournals.key }).returning({ id: ledgerJournals.id });
  if (!row) {
    const [existing] = await tx.select({ id: ledgerJournals.id }).from(ledgerJournals).where(eq(ledgerJournals.key, j.key));
    return { created: false, journalId: existing.id };
  }
  for (const l of lines) {
    await tx.insert(ledgerEntries).values({ journalId: row.id, accountId: await accountId(tx, l.account, l.storeId ?? null), amountMinor: l.amountMinor });
  }
  return { created: true, journalId: row.id };
}

/* ---------- reading balances ---------- */
/** Raw signed balance of one account: debit positive, credit negative. */
export async function rawBalance(conn: Tx, kind: LedgerKind, storeId: string | null = null): Promise<number> {
  const [r] = await conn.select({ s: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}), 0)::text` }).from(ledgerEntries)
    .innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId))
    .where(and(eq(ledgerAccounts.kind, kind), storeId ? eq(ledgerAccounts.storeId, storeId) : isNull(ledgerAccounts.storeId)));
  return Number(r.s);
}

/** Flip the sign for display (a liability is stored as a credit). Never returns -0. */
export const owed = (raw: number) => (raw === 0 ? 0 : -raw);

/** What the platform owes a vendor, as positive numbers. Pending = paid but not yet completed; available = can be withdrawn (may be below zero after a refund). */
export async function vendorBalances(conn: Tx, storeId: string) {
  return { pendingMinor: owed(await rawBalance(conn, 'vendor_pending', storeId)), availableMinor: owed(await rawBalance(conn, 'vendor_available', storeId)) };
}

/** Lock the vendor's available account for this transaction, so two withdrawals cannot spend the same money. */
export async function lockVendorAvailable(tx: Tx, storeId: string): Promise<void> {
  const id = await accountId(tx, 'vendor_available', storeId);
  await tx.execute(sql`select id from ledger_accounts where id = ${id} for update`);
}

/** The vendor's statement: every movement of their money, newest first, with the balances after it. */
export async function vendorStatement(storeId: string, opts: { limit?: number; beforeSeq?: number } = {}) {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const rows = await db.execute<{
    seq: string; id: string; kind: string; created_at: Date; order_id: string | null; memo: string | null;
    pending_change: string; available_change: string; pending_after: string; available_after: string;
  }>(sql`
    with j as (
      select lj.seq, lj.id, lj.kind, lj.created_at, lj.order_id, lj.memo,
        -coalesce(sum(case when a.kind = 'vendor_pending' then e.amount_minor else 0 end), 0) as pending_change,
        -coalesce(sum(case when a.kind = 'vendor_available' then e.amount_minor else 0 end), 0) as available_change
      from ledger_entries e
      join ledger_accounts a on a.id = e.account_id
      join ledger_journals lj on lj.id = e.journal_id
      where a.store_id = ${storeId}
      group by lj.seq, lj.id, lj.kind, lj.created_at, lj.order_id, lj.memo
    ), r as (
      select *, sum(pending_change) over (order by seq) as pending_after, sum(available_change) over (order by seq) as available_after from j
    )
    select * from r
    where ${opts.beforeSeq === undefined ? sql`true` : sql`seq < ${opts.beforeSeq}`}
    order by seq desc limit ${limit}
  `);
  return rows.rows.map((r) => ({
    seq: Number(r.seq), id: r.id, type: r.kind, at: r.created_at, orderId: r.order_id, note: r.memo,
    pendingChangeMinor: Number(r.pending_change), availableChangeMinor: Number(r.available_change),
    pendingAfterMinor: Number(r.pending_after), availableAfterMinor: Number(r.available_after),
  }));
}

/** Every account kind with its balance, and the total, which must always be 0. */
export async function trialBalance(conn: Tx = db) {
  const rows = await conn.select({ kind: ledgerAccounts.kind, s: sql<string>`coalesce(sum(${ledgerEntries.amountMinor}), 0)::text` })
    .from(ledgerEntries).innerJoin(ledgerAccounts, eq(ledgerAccounts.id, ledgerEntries.accountId)).groupBy(ledgerAccounts.kind);
  const byKind: Record<string, number> = {};
  for (const r of rows) byKind[r.kind] = Number(r.s);
  const total = Object.values(byKind).reduce((a, b) => a + b, 0);
  return { byKind, total, balanced: total === 0 };
}

/* ---------- the journals ---------- */
/** A paid order: the cash arrives, the vendor is owed their net (pending), we keep our fee. */
export async function postSale(tx: Tx, order: OrderRow, s: SaleSplit, paymentId: string) {
  return postJournal(tx, {
    kind: 'sale', key: `sale:${order.id}`, orderId: order.id, storeId: order.storeId, refId: paymentId,
    memo: `Order paid: sale ${s.vendorGross}, platform fee ${s.platformFee}, Monime fee ${s.monimeFeeVendor + s.monimeFeePlatform}, vendor net ${s.vendorNet}`,
    lines: [
      { account: 'monime_cash', amountMinor: s.cashReceived },
      { account: 'monime_fees', amountMinor: s.monimeFeePlatform },
      { account: 'platform_discount_cost', amountMinor: s.platformDiscount },
      { account: 'vendor_pending', storeId: order.storeId, amountMinor: -s.vendorNet },
      { account: 'platform_revenue', amountMinor: -s.platformFee },
    ],
  });
}

/** Money arrived that does not belong to a live order (late payment, wrong amount). It waits for an admin. */
export async function postUnallocated(tx: Tx, order: OrderRow, paymentId: string, netReceivedMinor: number, why: string) {
  return postJournal(tx, {
    kind: 'unalloc', key: `unalloc:${paymentId}`, orderId: order.id, refId: paymentId, memo: why,
    lines: [{ account: 'monime_cash', amountMinor: netReceivedMinor }, { account: 'unallocated_funds', amountMinor: -netReceivedMinor }],
  });
}

/** The order is completed: the vendor's net moves from pending to available. */
export async function postRelease(tx: Tx, order: OrderRow) {
  const net = order.vendorNetMinor ?? 0;
  if (net <= 0) return { created: false, journalId: null };
  return postJournal(tx, {
    kind: 'release', key: `release:${order.id}`, orderId: order.id, storeId: order.storeId, memo: 'Order completed: earnings are now available',
    lines: [{ account: 'vendor_pending', storeId: order.storeId, amountMinor: net }, { account: 'vendor_available', storeId: order.storeId, amountMinor: -net }],
  });
}

export async function postWithdrawalRequested(tx: Tx, p: PayoutRow, userId: string) {
  return postJournal(tx, {
    kind: 'wd_req', key: `wd_req:${p.id}`, storeId: p.storeId, refId: p.id, createdByUserId: userId, memo: 'Withdrawal requested',
    lines: [{ account: 'vendor_available', storeId: p.storeId, amountMinor: p.amountMinor }, { account: 'payouts_in_transit', amountMinor: -p.amountMinor }],
  });
}

export async function postWithdrawalDone(tx: Tx, p: PayoutRow) {
  return postJournal(tx, {
    kind: 'wd_done', key: `wd_done:${p.id}`, storeId: p.storeId, refId: p.id, memo: 'Withdrawal paid out',
    lines: [{ account: 'payouts_in_transit', amountMinor: p.amountMinor }, { account: 'monime_cash', amountMinor: -p.amountMinor }],
  });
}

/** Monime's fee for a payout, charged on top of the amount: the vendor pays it. */
export async function postWithdrawalFee(tx: Tx, p: PayoutRow, feeMinor: number) {
  if (feeMinor <= 0) return { created: false, journalId: null };
  return postJournal(tx, {
    kind: 'wd_fee', key: `wd_fee:${p.id}`, storeId: p.storeId, refId: p.id, memo: 'Monime payout fee',
    lines: [{ account: 'vendor_available', storeId: p.storeId, amountMinor: feeMinor }, { account: 'monime_cash', amountMinor: -feeMinor }],
  });
}

export async function postWithdrawalFailed(tx: Tx, p: PayoutRow) {
  return postJournal(tx, {
    kind: 'wd_fail', key: `wd_fail:${p.id}`, storeId: p.storeId, refId: p.id, memo: 'Withdrawal failed: money returned to the vendor',
    lines: [{ account: 'payouts_in_transit', amountMinor: p.amountMinor }, { account: 'vendor_available', storeId: p.storeId, amountMinor: -p.amountMinor }],
  });
}

export async function postRefund(tx: Tx, o: { order: OrderRow; refundId: string; amountMinor: number; vendorShare: number; feeShare: number; loss: number; fromAvailable: boolean; adminUserId: string; reason: string }) {
  return postJournal(tx, {
    kind: 'refund', key: `refund:${o.refundId}`, orderId: o.order.id, storeId: o.order.storeId, refId: o.refundId, createdByUserId: o.adminUserId, memo: `Refund recorded: ${o.reason}`.slice(0, 300),
    lines: [
      { account: 'refunds_payable', amountMinor: -o.amountMinor },
      { account: o.fromAvailable ? 'vendor_available' : 'vendor_pending', storeId: o.order.storeId, amountMinor: o.vendorShare },
      { account: 'platform_revenue', amountMinor: o.feeShare },
      { account: 'refund_loss', amountMinor: o.loss },
    ],
  });
}

export async function postRefundPaid(tx: Tx, o: { orderId: string; storeId: string; refundId: string; amountMinor: number; adminUserId: string; reference: string }) {
  return postJournal(tx, {
    kind: 'refund_paid', key: `refund_paid:${o.refundId}`, orderId: o.orderId, storeId: o.storeId, refId: o.refundId, createdByUserId: o.adminUserId, memo: `Refund paid by hand: ${o.reference}`.slice(0, 300),
    lines: [{ account: 'refunds_payable', amountMinor: o.amountMinor }, { account: 'monime_cash', amountMinor: -o.amountMinor }],
  });
}

/* ---------- the platform taking its own earnings out ---------- */
type PlatformWithdrawalRef = { id: string; amountMinor: number };

export async function postPlatformWithdrawalRequested(tx: Tx, w: PlatformWithdrawalRef, adminUserId: string) {
  return postJournal(tx, {
    kind: 'pw_req', key: `pw_req:${w.id}`, refId: w.id, createdByUserId: adminUserId, memo: 'Platform withdrawal requested',
    lines: [{ account: 'platform_withdrawn', amountMinor: w.amountMinor }, { account: 'payouts_in_transit', amountMinor: -w.amountMinor }],
  });
}

export async function postPlatformWithdrawalDone(tx: Tx, w: PlatformWithdrawalRef) {
  return postJournal(tx, {
    kind: 'pw_done', key: `pw_done:${w.id}`, refId: w.id, memo: 'Platform withdrawal paid out',
    lines: [{ account: 'payouts_in_transit', amountMinor: w.amountMinor }, { account: 'monime_cash', amountMinor: -w.amountMinor }],
  });
}

/** Monime's fee on a platform payout, charged on top: the platform pays its own fee. */
export async function postPlatformWithdrawalFee(tx: Tx, w: PlatformWithdrawalRef, feeMinor: number) {
  if (feeMinor <= 0) return { created: false, journalId: null };
  return postJournal(tx, {
    kind: 'pw_fee', key: `pw_fee:${w.id}`, refId: w.id, memo: 'Monime payout fee on a platform withdrawal',
    lines: [{ account: 'monime_fees', amountMinor: feeMinor }, { account: 'monime_cash', amountMinor: -feeMinor }],
  });
}

export async function postPlatformWithdrawalFailed(tx: Tx, w: PlatformWithdrawalRef) {
  return postJournal(tx, {
    kind: 'pw_fail', key: `pw_fail:${w.id}`, refId: w.id, memo: 'Platform withdrawal failed: money back with the platform',
    lines: [{ account: 'payouts_in_transit', amountMinor: w.amountMinor }, { account: 'platform_withdrawn', amountMinor: -w.amountMinor }],
  });
}
