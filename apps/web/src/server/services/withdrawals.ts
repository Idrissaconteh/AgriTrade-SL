// server/services/withdrawals.ts
// A vendor cashes out their available balance to mobile money with a Monime Payout (the Payout token).
// The money leaves the vendor's available balance in the same transaction as the request, under a lock, so the
// same money can never be spent twice. The job `payout-reconcile` asks Monime how it went. Design: content/commerce/internal-ledger.md
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { orders, payoutRequests, profiles, stores } from '@/server/db/schema';
import { Conflict, Forbidden, Invalid, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { now } from '@/server/lib/time';
import { loadPaymentConfig } from '@/server/payments/config';
import { getProvider, ProviderError } from '@/server/payments/provider';
import type { AuthUser } from '@/server/auth/types';
import { lockVendorAvailable, postWithdrawalDone, postWithdrawalFailed, postWithdrawalFee, postWithdrawalRequested, vendorBalances, vendorStatement } from './ledger';
import { notify } from './notifications';
import { chooseWithdrawalSource } from './wallets';

type PayoutRow = typeof payoutRequests.$inferSelect;

export const withdrawalInput = z.object({
  amountMinor: z.number().int().positive(),
  providerId: z.enum(['m17', 'm18']),                                   // Monime's mobile money networks
  phoneNumber: z.string().trim().transform((s) => s.replace(/[\s-]/g, '')).pipe(z.string().regex(/^\+?[0-9]{8,15}$/, 'Use a phone number such as +23276123456')),
}).strict();

const keySchema = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/);

/** The store of a signed-in vendor, or an error. */
export async function vendorStoreOf(user: AuthUser) {
  if (!user.roles.includes('vendor')) throw Forbidden('Only vendors have earnings.');
  const [s] = await db.select({ id: stores.id, status: stores.status, name: stores.name }).from(stores)
    .innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(profiles.userId, user.id)).limit(1);
  if (!s) throw NotFound('You do not have a store yet.');
  return s;
}

const maskPhone = (p: string) => (p.length > 5 ? `${p.slice(0, 4)}${'*'.repeat(p.length - 7)}${p.slice(-3)}` : p);
const view = (p: PayoutRow) => ({
  id: p.id, amountMinor: p.amountMinor, feeMinor: p.feeMinor, status: p.status, providerId: p.providerId, phone: maskPhone(p.phoneNumber),
  failureMessage: p.status === 'failed' ? (p.failureMessage ?? 'The payout did not go through. The money is back in your balance.') : null,
  createdAt: p.createdAt, completedAt: p.completedAt,
});

/* ---------- requesting ---------- */
export async function requestWithdrawal(user: AuthUser, raw: unknown, keyRaw: string | null) {
  const store = await vendorStoreOf(user);
  if (store.status !== 'active') throw Forbidden('Your store must be active to withdraw.');
  const input = withdrawalInput.parse(raw);
  const parsedKey = keySchema.safeParse(keyRaw ?? '');
  if (!parsedKey.success) throw Invalid('Send an Idempotency-Key header (8 to 100 letters, numbers or - _ . :).');
  const key = parsedKey.data;
  const cfg = await loadPaymentConfig();
  if (input.amountMinor < cfg.minWithdrawalMinor) throw Invalid(`The smallest withdrawal is SLE ${(cfg.minWithdrawalMinor / 100).toFixed(2)}.`);

  const [again] = await db.select().from(payoutRequests).where(and(eq(payoutRequests.storeId, store.id), eq(payoutRequests.idempotencyKey, key)));
  if (again) {
    if (again.amountMinor !== input.amountMinor) throw Conflict('IDEMPOTENCY_MISMATCH', 'This key was used for a different withdrawal.');
    return view(again);
  }

  let payout: PayoutRow;
  try {
    payout = await db.transaction(async (tx) => {
      await lockVendorAvailable(tx, store.id); // one withdrawal at a time per vendor
      const { availableMinor } = await vendorBalances(tx, store.id);
      if (availableMinor - cfg.payoutFeeReserveMinor < input.amountMinor) {
        throw Conflict('INSUFFICIENT_BALANCE', 'You do not have enough available balance for this withdrawal.');
      }
      const [p] = await tx.insert(payoutRequests).values({
        storeId: store.id, requestedByUserId: user.id, amountMinor: input.amountMinor, providerId: input.providerId,
        phoneNumber: input.phoneNumber, idempotencyKey: key, status: 'requested',
      }).returning();
      await postWithdrawalRequested(tx, p, user.id);
      return p;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const [dup] = await db.select().from(payoutRequests).where(and(eq(payoutRequests.storeId, store.id), eq(payoutRequests.idempotencyKey, key)));
      if (dup) return view(dup);
    }
    throw err;
  }
  await dispatchWithdrawal(payout.id); // best effort now; the job retries if Monime is unreachable
  const [fresh] = await db.select().from(payoutRequests).where(eq(payoutRequests.id, payout.id));
  return view(fresh);
}

/** Tell Monime to pay. Safe to repeat: our request id is the idempotency key, so Monime never pays twice. */
export async function dispatchWithdrawal(payoutId: string): Promise<void> {
  const [p] = await db.select().from(payoutRequests).where(eq(payoutRequests.id, payoutId));
  if (!p || p.status !== 'requested') return;
  const provider = await getProvider();
  try {
    const sourceAccountId = await chooseWithdrawalSource(p.id, (await loadPaymentConfig()).payoutFeeReserveMinor); // the vendor's own wallet when it holds enough
    const s = await provider.createPayout({ payoutRequestId: p.id, amountMinor: p.amountMinor, currency: 'SLE', providerId: p.providerId, phoneNumber: p.phoneNumber, sourceAccountId });
    await db.update(payoutRequests).set({ providerPayoutId: s.payoutId, status: 'processing', updatedAt: now() })
      .where(and(eq(payoutRequests.id, p.id), eq(payoutRequests.status, 'requested')));
  } catch (err) {
    if (err instanceof ProviderError && err.kind === 'unavailable') return; // try again later
    const msg = err instanceof Error ? err.message : 'unknown';
    await failWithdrawal(p.id, 'rejected', msg.slice(0, 200)); // Monime refused: give the money back
  }
}

/** The payout did not happen: mark it failed and return the money to the vendor (one journal, once). */
async function failWithdrawal(payoutId: string, code: string, message: string) {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(payoutRequests).where(eq(payoutRequests.id, payoutId)).for('update');
    if (!p || p.status === 'completed' || p.status === 'failed') return;
    const [done] = await tx.update(payoutRequests).set({ status: 'failed', failureCode: code, failureMessage: message, updatedAt: now() }).where(eq(payoutRequests.id, p.id)).returning();
    await postWithdrawalFailed(tx, done);
    const [owner] = await tx.select({ userId: profiles.userId }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(stores.id, p.storeId));
    if (owner) await notify(tx, owner.userId, 'withdrawal_failed', { payoutId: p.id, amountMinor: p.amountMinor });
  });
}

/* ---------- finishing (job) ---------- */
async function completeWithdrawal(payoutId: string, feeMinor: number | null) {
  await db.transaction(async (tx) => {
    const [p] = await tx.select().from(payoutRequests).where(eq(payoutRequests.id, payoutId)).for('update');
    if (!p || p.status === 'completed' || p.status === 'failed') return;
    const [done] = await tx.update(payoutRequests).set({ status: 'completed', feeMinor, completedAt: now(), updatedAt: now() }).where(eq(payoutRequests.id, p.id)).returning();
    await postWithdrawalDone(tx, done);
    if ((await loadPaymentConfig(tx)).payoutFeeMode === 'on_top' && feeMinor) await postWithdrawalFee(tx, done, feeMinor); // the vendor also pays Monime's fee
    const [owner] = await tx.select({ userId: profiles.userId }).from(stores).innerJoin(profiles, eq(profiles.id, stores.vendorProfileId)).where(eq(stores.id, p.storeId));
    if (owner) await notify(tx, owner.userId, 'withdrawal_completed', { payoutId: p.id, amountMinor: p.amountMinor });
  });
}

/** Job `payout-reconcile`: send what was not sent yet, and ask Monime about everything in progress. */
export async function reconcileWithdrawals(batch: number): Promise<number> {
  let changed = 0;
  const toSend = await db.select({ id: payoutRequests.id }).from(payoutRequests).where(eq(payoutRequests.status, 'requested')).orderBy(asc(payoutRequests.createdAt)).limit(batch);
  for (const r of toSend) { await dispatchWithdrawal(r.id); changed++; }

  const provider = await getProvider();
  const running = await db.select().from(payoutRequests).where(eq(payoutRequests.status, 'processing')).orderBy(asc(payoutRequests.createdAt)).limit(batch);
  for (const p of running) {
    if (!p.providerPayoutId) continue;
    try {
      const s = await provider.getPayout(p.providerPayoutId);
      if (s.status === 'completed') { await completeWithdrawal(p.id, s.feesMinor); changed++; }
      else if (s.status === 'failed') { await failWithdrawal(p.id, s.failureCode ?? 'unknown', s.failureMessage ?? 'The payout failed.'); changed++; }
    } catch (err) {
      console.error('payout-reconcile: one payout could not be checked', err instanceof Error ? err.message : err); // never log tokens
    }
  }
  return changed;
}

/* ---------- what the vendor sees ---------- */
export async function listWithdrawals(user: AuthUser) {
  const store = await vendorStoreOf(user);
  const rows = await db.select().from(payoutRequests).where(eq(payoutRequests.storeId, store.id)).orderBy(desc(payoutRequests.createdAt)).limit(50);
  return rows.map(view);
}

/** The vendor's money at a glance: what they can take out, what is coming, what they have taken, and how fees were applied. */
export async function vendorOverview(user: AuthUser) {
  const store = await vendorStoreOf(user);
  const bal = await vendorBalances(db, store.id);
  const [sales] = await db.select({
    count: sql<number>`count(*)::int`,
    gross: sql<string>`coalesce(sum(${orders.vendorGrossMinor}), 0)::text`,
    delivery: sql<string>`coalesce(sum(${orders.deliveryFeeMinor}), 0)::text`,
    platformFees: sql<string>`coalesce(sum(${orders.platformFeeMinor}), 0)::text`,
    net: sql<string>`coalesce(sum(${orders.vendorNetMinor}), 0)::text`,
  }).from(orders).where(and(eq(orders.storeId, store.id), sql`${orders.vendorNetMinor} is not null`));
  const [out] = await db.select({
    withdrawn: sql<string>`coalesce(sum(case when ${payoutRequests.status} = 'completed' then ${payoutRequests.amountMinor} else 0 end), 0)::text`,
    withdrawFees: sql<string>`coalesce(sum(case when ${payoutRequests.status} = 'completed' then coalesce(${payoutRequests.feeMinor}, 0) else 0 end), 0)::text`,
    inProgress: sql<string>`coalesce(sum(case when ${payoutRequests.status} in ('requested', 'processing') then ${payoutRequests.amountMinor} else 0 end), 0)::text`,
  }).from(payoutRequests).where(eq(payoutRequests.storeId, store.id));
  const cfg = await loadPaymentConfig();
  const gross = Number(sales.gross); const platformFees = Number(sales.platformFees); const net = Number(sales.net);
  return {
    currency: 'SLE',
    pendingMinor: bal.pendingMinor,            // paid orders not yet completed
    availableMinor: bal.availableMinor,        // can be withdrawn now
    inProgressMinor: Number(out.inProgress),   // withdrawals being paid out
    withdrawnMinor: Number(out.withdrawn),
    lifetime: {
      paidOrders: sales.count, salesMinor: gross - Number(sales.delivery), deliveryMinor: Number(sales.delivery), platformFeesMinor: platformFees,
      monimeFeesMinor: gross - platformFees - net, netEarnedMinor: net, withdrawalFeesMinor: Number(out.withdrawFees),
    },
    fees: { platformFeePercent: cfg.platformFeeBps / 100, monimeFeeBorneBy: cfg.monimeFeeBorneBy, minWithdrawalMinor: cfg.minWithdrawalMinor },
  };
}

export async function vendorTransactions(user: AuthUser, opts: { limit?: number; beforeSeq?: number } = {}) {
  const store = await vendorStoreOf(user);
  return vendorStatement(store.id, opts);
}
