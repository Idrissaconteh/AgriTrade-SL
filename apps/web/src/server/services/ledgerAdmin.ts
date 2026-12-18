// server/services/ledgerAdmin.ts
// What an admin needs to trust the money: the trial balance, what is owed to whom, what needs a decision,
// and (when the tokens allow it) a comparison of our books with the real Monime balance.
import { desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { payments, refundRecords, stores } from '@/server/db/schema';
import { getProvider, ProviderError } from '@/server/payments/provider';
import { owed as asOwed, trialBalance } from './ledger';
import { platformBalance } from './platformMoney';

/** Compare our books with Monime. `inTransit` = withdrawals sent but not finished (Monime may already have taken that money). */
async function cashCheck(cash: number, inTransit: number) {
  let providerBalance: number | null = null;
  try {
    const provider = await getProvider();
    // our own accounts only: AgriTrade's account plus the vendor wallets (the Monime space may be shared with other projects)
    const own = provider.mainAccountId
      ? [provider.mainAccountId, ...(await db.select({ id: stores.monimeAccountId }).from(stores).where(sql`${stores.monimeAccountId} is not null`)).map((s) => s.id!)]
      : undefined;
    providerBalance = await provider.getBalance(own);
  } catch (err) {
    if (!(err instanceof ProviderError)) throw err; // a provider problem is reported as "unknown", not as a crash
  }
  if (providerBalance === null) return { providerBalanceMinor: null, differenceMinor: null, matches: null as boolean | null };
  const diff = providerBalance - cash;
  return { providerBalanceMinor: providerBalance, differenceMinor: diff, matches: diff === 0 || diff === -inTransit };
}

export async function ledgerSummary(opts: { compare?: boolean } = {}) {
  const tb = await trialBalance();
  const k = tb.byKind;
  const [owed] = await db.select({ n: sql<number>`count(*)::int`, s: sql<string>`coalesce(sum(${refundRecords.amountMinor}), 0)::text` }).from(refundRecords).where(eq(refundRecords.status, 'owed'));
  const review = await db.select({ id: payments.id, orderId: payments.orderId, status: payments.status, amountMinor: payments.amountMinor, receivedMinor: payments.receivedMinor, createdAt: payments.createdAt })
    .from(payments).where(inArray(payments.status, ['needs_review', 'mismatch'])).orderBy(desc(payments.createdAt)).limit(50);
  const unknownFees = await db.select({ n: sql<number>`count(*)::int` }).from(payments).where(sql`${payments.status} = 'succeeded' and ${payments.monimeFeeMinor} is null`);
  const cash = k.monime_cash ?? 0;
  return {
    balanced: tb.balanced, trialTotalMinor: tb.total,
    // positive numbers, "who is owed what"
    cashInMonimeMinor: cash,
    owedToVendorsPendingMinor: asOwed(k.vendor_pending ?? 0),
    owedToVendorsAvailableMinor: asOwed(k.vendor_available ?? 0),
    withdrawalsInTransitMinor: asOwed(k.payouts_in_transit ?? 0),
    refundsPayableMinor: asOwed(k.refunds_payable ?? 0),
    unallocatedMinor: asOwed(k.unallocated_funds ?? 0),
    platformRevenueMinor: asOwed(k.platform_revenue ?? 0),
    platformCostsMinor: (k.platform_discount_cost ?? 0) + (k.monime_fees ?? 0) + (k.refund_loss ?? 0),
    refundsOwed: { count: owed.n, amountMinor: Number(owed.s) },
    paymentsNeedingReview: review,
    paymentsWithUnknownFee: unknownFees[0].n,
    platform: await platformBalance(),                                   // earned, costs, taken, what can be withdrawn
    cashCheck: opts.compare ? await cashCheck(cash, asOwed(k.payouts_in_transit ?? 0)) : null, // vendor and platform withdrawals in progress
  };
}

/** Job `ledger-check` (daily). Throws, so the job turns red on the status page, when the books do not add up. */
export async function runLedgerCheck(): Promise<number> {
  const s = await ledgerSummary({ compare: true });
  if (!s.balanced) throw new Error(`The ledger does not balance (total ${s.trialTotalMinor})`);
  if (s.cashCheck && s.cashCheck.matches === false) {
    throw new Error(`Monime balance ${s.cashCheck.providerBalanceMinor} differs from our books ${s.cashInMonimeMinor} by ${s.cashCheck.differenceMinor}`);
  }
  return 0;
}
