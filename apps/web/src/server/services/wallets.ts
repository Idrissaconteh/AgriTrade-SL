// server/services/wallets.ts
// Per-vendor money in Monime. One Monime space, but every store gets its OWN financial account (a "wallet"):
//   - a buyer's payment settles straight into the store's wallet (the checkout carries the wallet id),
//   - the platform's share moves from the wallet to the main account with an internal transfer,
//   - a withdrawal is paid out of the store's own wallet.
// The internal ledger (services/ledger.ts) stays the record of truth for who is owed what; the wallets are the real money,
// and `walletReport` compares the two. Wallets are on only when MONIME_WALLET_TOKEN and MONIME_MAIN_ACCOUNT_ID are set
// (the mock provider always supports them). Everything here is safe to repeat.
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db, type DbOrTx } from '@/server/db';
import { payoutRequests, stores, walletTransfers } from '@/server/db/schema';
import type { SaleSplit } from '@/server/lib/fees';
import { now } from '@/server/lib/time';
import { getProvider, ProviderError } from '@/server/payments/provider';
import { vendorBalances } from './ledger';

/** The store's wallet id, or null when wallets are off or the store has none yet (its payments then go to the main account). */
export async function walletOf(storeId: string): Promise<string | null> {
  const provider = await getProvider();
  if (!provider.walletsEnabled) return null;
  const [s] = await db.select({ id: stores.monimeAccountId }).from(stores).where(eq(stores.id, storeId));
  return s?.id ?? null;
}

/** Make the store's wallet if it has none. Returns its id, or null when wallets are off or Monime could not be reached (the job tries again). */
export async function ensureWallet(storeId: string): Promise<string | null> {
  const provider = await getProvider();
  if (!provider.walletsEnabled) return null;
  const [s] = await db.select({ id: stores.id, name: stores.name, account: stores.monimeAccountId }).from(stores).where(eq(stores.id, storeId));
  if (!s) return null;
  if (s.account) return s.account;
  try {
    const { accountId } = await provider.createWallet({ storeId: s.id, name: s.name });
    // first writer wins; a parallel run made the same wallet (same idempotency key), so the value is the same
    await db.update(stores).set({ monimeAccountId: accountId, updatedAt: now() }).where(and(eq(stores.id, s.id), isNull(stores.monimeAccountId)));
    return accountId;
  } catch (err) {
    if (err instanceof ProviderError) { console.error('wallet: could not make a wallet for one store:', err.message); return null; } // never log tokens
    throw err;
  }
}

/** Give a wallet to every approved store that has none (new approvals that failed, and stores approved before wallets existed). */
async function makeMissingWallets(batch: number): Promise<number> {
  if (!(await getProvider()).walletsEnabled) return 0;
  const missing = await db.select({ id: stores.id }).from(stores)
    .where(and(isNull(stores.monimeAccountId), eq(stores.status, 'active'))).orderBy(asc(stores.createdAt)).limit(batch);
  let made = 0;
  for (const s of missing) if (await ensureWallet(s.id)) made++;
  return made;
}

/* ---------- settling a paid order ---------- */
/**
 * The buyer's money landed in the store's wallet. The wallet should keep exactly what the vendor earned; everything else
 * (the platform's share, adjusted for the Monime fee and any platform-funded discount) belongs to the main account.
 * Call inside the transaction that books the sale. Positive = wallet pays the main account; negative = the main account tops the wallet up.
 */
export async function queueSettlement(tx: DbOrTx, o: { orderId: string; storeId: string; paymentWallet: string | null }, split: SaleSplit) {
  if (!o.paymentWallet) return null; // this payment went to the main account: nothing to move
  const sweep = split.cashReceived - split.vendorNet;
  if (sweep === 0) return null;
  const [row] = await tx.insert(walletTransfers).values({
    orderId: o.orderId, storeId: o.storeId, direction: sweep > 0 ? 'to_platform' : 'to_vendor', amountMinor: Math.abs(sweep),
  }).onConflictDoNothing().returning();
  return row ?? null;
}

/** Tell Monime to move the money. Safe to repeat: our transfer id is the idempotency key. */
export async function dispatchTransfer(id: string): Promise<void> {
  const [t] = await db.select().from(walletTransfers).where(eq(walletTransfers.id, id));
  if (!t || t.status !== 'requested') return;
  const provider = await getProvider();
  const [s] = await db.select({ account: stores.monimeAccountId }).from(stores).where(eq(stores.id, t.storeId));
  const main = provider.mainAccountId;
  if (!provider.walletsEnabled || !s?.account || !main) return; // not possible right now: wait
  const [from, to] = t.direction === 'to_platform' ? [s.account, main] : [main, s.account];
  try {
    const r = await provider.createTransfer({ transferId: t.id, fromAccountId: from, toAccountId: to, amountMinor: t.amountMinor, description: `AgriTrade order ${t.orderId.slice(0, 8)}` });
    await db.update(walletTransfers).set({ providerTransferId: r.transferId, status: r.status === 'failed' ? 'failed' : r.status === 'completed' ? 'completed' : 'processing', failureMessage: r.failureMessage, updatedAt: now() })
      .where(and(eq(walletTransfers.id, t.id), eq(walletTransfers.status, 'requested')));
  } catch (err) {
    if (err instanceof ProviderError && err.kind === 'unavailable') return; // try again later
    const msg = err instanceof Error ? err.message : 'unknown';
    await db.update(walletTransfers).set({ status: 'failed', failureMessage: msg.slice(0, 200), updatedAt: now() }).where(and(eq(walletTransfers.id, t.id), eq(walletTransfers.status, 'requested')));
  }
}

/** Send what is waiting and ask Monime about what is in progress. */
export async function reconcileTransfers(batch: number): Promise<number> {
  let changed = 0;
  const waiting = await db.select({ id: walletTransfers.id }).from(walletTransfers).where(eq(walletTransfers.status, 'requested')).orderBy(asc(walletTransfers.createdAt)).limit(batch);
  for (const w of waiting) { await dispatchTransfer(w.id); changed++; }

  const provider = await getProvider();
  const running = await db.select().from(walletTransfers).where(eq(walletTransfers.status, 'processing')).orderBy(asc(walletTransfers.createdAt)).limit(batch);
  for (const t of running) {
    if (!t.providerTransferId) continue;
    try {
      const s = await provider.getTransfer(t.providerTransferId);
      if (s.status === 'completed' || s.status === 'failed') {
        await db.update(walletTransfers).set({ status: s.status, failureMessage: s.failureMessage, updatedAt: now() }).where(and(eq(walletTransfers.id, t.id), eq(walletTransfers.status, 'processing')));
        changed++;
      }
    } catch (err) {
      console.error('wallet-sync: one transfer could not be checked', err instanceof Error ? err.message : err); // never log tokens
    }
  }
  return changed;
}

/** Job `wallet-sync`: make missing wallets, then settle transfers. */
export async function syncWallets(batch: number): Promise<number> {
  return (await makeMissingWallets(batch)) + (await reconcileTransfers(batch));
}

/* ---------- paying out of a wallet ---------- */
/**
 * Which account pays this withdrawal. The wallet when it holds enough, else the main account (that covers earnings paid into the main
 * account before the store had a wallet). Chosen ONCE and kept on the request, so a retry sends exactly the same request to Monime.
 */
export async function chooseWithdrawalSource(payoutId: string, reserveMinor: number): Promise<string | null> {
  const [p] = await db.select().from(payoutRequests).where(eq(payoutRequests.id, payoutId));
  if (!p) return null;
  if (p.sourceChosenAt) return p.sourceAccountId;
  let source: string | null = null;
  const provider = await getProvider();
  if (provider.walletsEnabled) {
    const wallet = await walletOf(p.storeId);
    if (wallet) {
      const balance = await provider.getWalletBalance(wallet).catch(() => null);
      if (balance !== null && balance >= p.amountMinor + reserveMinor) source = wallet;
    }
  }
  await db.update(payoutRequests).set({ sourceAccountId: source, sourceChosenAt: now() }).where(and(eq(payoutRequests.id, p.id), isNull(payoutRequests.sourceChosenAt)));
  const [again] = await db.select().from(payoutRequests).where(eq(payoutRequests.id, payoutId));
  return again?.sourceAccountId ?? null;
}

/* ---------- what the admin sees ---------- */
export interface WalletRow {
  storeId: string; storeName: string; accountId: string;
  ledgerOwedMinor: number;       // what the ledger says the vendor is owed (pending + available + withdrawals being paid)
  transfersWaitingMinor: number; // platform share still to leave the wallet (negative = a top-up still to arrive)
  expectedMinor: number;         // what the wallet should hold
  walletMinor: number | null;    // what Monime says it holds (null = cannot be read)
  driftMinor: number | null;     // wallet - expected. Not 0 = look into it (earnings paid before the wallet existed show up here too)
}

export async function walletReport(limit = 200): Promise<{ enabled: boolean; mainAccountId: string | null; failedTransfers: number; rows: WalletRow[] }> {
  const provider = await getProvider();
  const [failed] = await db.select({ n: sql<number>`count(*)::int` }).from(walletTransfers).where(eq(walletTransfers.status, 'failed'));
  if (!provider.walletsEnabled) return { enabled: false, mainAccountId: null, failedTransfers: failed.n, rows: [] };
  const list = await db.select({ id: stores.id, name: stores.name, account: stores.monimeAccountId }).from(stores)
    .where(sql`${stores.monimeAccountId} is not null`).orderBy(asc(stores.name)).limit(limit);
  const rows: WalletRow[] = [];
  for (const s of list) {
    const bal = await vendorBalances(db, s.id);
    const [out] = await db.select({ n: sql<string>`coalesce(sum(${payoutRequests.amountMinor}), 0)::text` }).from(payoutRequests)
      .where(and(eq(payoutRequests.storeId, s.id), inArray(payoutRequests.status, ['requested', 'processing']), eq(payoutRequests.sourceAccountId, s.account!)));
    const [open] = await db.select({
      toPlatform: sql<string>`coalesce(sum(case when ${walletTransfers.direction} = 'to_platform' then ${walletTransfers.amountMinor} else -${walletTransfers.amountMinor} end), 0)::text`,
    }).from(walletTransfers).where(and(eq(walletTransfers.storeId, s.id), inArray(walletTransfers.status, ['requested', 'processing'])));
    const ledgerOwed = bal.pendingMinor + bal.availableMinor + Number(out.n);
    const waiting = Number(open.toPlatform);
    const expected = ledgerOwed + waiting;
    const wallet = await provider.getWalletBalance(s.account!).catch(() => null);
    rows.push({ storeId: s.id, storeName: s.name, accountId: s.account!, ledgerOwedMinor: ledgerOwed, transfersWaitingMinor: waiting, expectedMinor: expected, walletMinor: wallet, driftMinor: wallet === null ? null : wallet - expected });
  }
  return { enabled: true, mainAccountId: provider.mainAccountId, failedTransfers: failed.n, rows };
}
