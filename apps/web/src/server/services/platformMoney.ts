// server/services/platformMoney.ts
// The platform's own money: what it has earned, and taking that out through a Monime Payout (the Payout token).
// Only what the platform has EARNED can be taken (revenue - costs - already taken), so vendor money, refunds owed and
// unallocated money can never be touched. The destination is a setting; withdrawing needs the permission platform.withdraw,
// changing the destination needs settings.manage. Every request is audited in the same transaction.
// Design: agritrade-context/context/content/commerce/internal-ledger.md
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { platformWithdrawals } from '@/server/db/schema';
import { Conflict, Forbidden, Invalid, isUniqueViolation } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { now } from '@/server/lib/time';
import { loadPaymentConfig } from '@/server/payments/config';
import { getProvider, ProviderError } from '@/server/payments/provider';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import {
  owed, postPlatformWithdrawalDone, postPlatformWithdrawalFailed, postPlatformWithdrawalFee, postPlatformWithdrawalRequested, rawBalance,
} from './ledger';

type Row = typeof platformWithdrawals.$inferSelect;

const maskPhone = (p: string) => (p.length > 6 ? `${p.slice(0, 4)}${'*'.repeat(p.length - 7)}${p.slice(-3)}` : p);
const keySchema = z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/);
export const platformWithdrawalInput = z.object({ amountMinor: z.number().int().positive(), reason: z.string().trim().min(5).max(300) }).strict();

const can = (a: AdminUser) => a.adminLevel === 'super_admin' || a.permissions.includes('platform.withdraw');

const view = (w: Row) => ({
  id: w.id, amountMinor: w.amountMinor, feeMinor: w.feeMinor, reason: w.reason, status: w.status, providerId: w.providerId, phone: maskPhone(w.phoneNumber),
  failureMessage: w.status === 'failed' ? (w.failureMessage ?? 'The payout did not go through. The money is back in the platform balance.') : null,
  requestedByAdminId: w.requestedByAdminId, createdAt: w.createdAt, completedAt: w.completedAt,
});

/**
 * The platform's own money, from the ledger:
 *   earned      = our fees (platform_revenue)
 *   costs       = discounts we funded + Monime fees we absorbed + fee money lost on refunds
 *   taken       = everything already withdrawn or on its way (platform_withdrawn)
 *   withdrawable = earned - costs - taken
 */
export async function platformBalance(conn: DbOrTx = db) {
  const earned = owed(await rawBalance(conn, 'platform_revenue'));
  const discounts = await rawBalance(conn, 'platform_discount_cost');
  const monimeFees = await rawBalance(conn, 'monime_fees');
  const refundLoss = await rawBalance(conn, 'refund_loss');
  const taken = await rawBalance(conn, 'platform_withdrawn');
  const costs = discounts + monimeFees + refundLoss;
  const net = earned - costs;
  const withdrawable = net - taken;
  const cfg = await loadPaymentConfig(conn);
  const [inProgress] = await conn.select({ s: sql<string>`coalesce(sum(${platformWithdrawals.amountMinor}), 0)::text` }).from(platformWithdrawals).where(sql`${platformWithdrawals.status} in ('requested', 'processing')`);
  return {
    currency: 'SLE',
    earnedMinor: earned,
    costsMinor: costs, costs: { discountsMinor: discounts, monimeFeesMinor: monimeFees, refundLossMinor: refundLoss },
    netProfitMinor: net,
    takenMinor: taken, inProgressMinor: Number(inProgress.s),
    withdrawableMinor: withdrawable,
    canWithdrawMinor: Math.max(0, withdrawable - cfg.payoutFeeReserveMinor), // what the next request may ask for
    feePercent: cfg.platformFeeBps / 100,
    destination: cfg.platformPayout ? { providerId: cfg.platformPayout.providerId, phone: maskPhone(cfg.platformPayout.phoneNumber) } : null,
  };
}

/* ---------- requesting ---------- */
export async function requestPlatformWithdrawal(admin: AdminUser, raw: unknown, keyRaw: string | null, meta: ReqMeta) {
  if (!can(admin)) throw Forbidden('You need the platform.withdraw permission.');
  const input = platformWithdrawalInput.parse(raw);
  const parsedKey = keySchema.safeParse(keyRaw ?? '');
  if (!parsedKey.success) throw Invalid('Send an Idempotency-Key header (8 to 100 letters, numbers or - _ . :).');
  const key = parsedKey.data;

  const [again] = await db.select().from(platformWithdrawals).where(and(eq(platformWithdrawals.requestedByAdminId, admin.id), eq(platformWithdrawals.idempotencyKey, key)));
  if (again) {
    if (again.amountMinor !== input.amountMinor) throw Conflict('IDEMPOTENCY_MISMATCH', 'This key was used for a different withdrawal.');
    return view(again);
  }

  let created: Row;
  try {
    created = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('platform_withdrawal'))`); // one at a time, so the balance check cannot be raced
      const cfg = await loadPaymentConfig(tx);
      if (!cfg.platformPayout) throw Conflict('NO_PAYOUT_DESTINATION', 'Set the platform payout network and phone number in the settings first.');
      if (input.amountMinor < cfg.minWithdrawalMinor) throw Invalid(`The smallest withdrawal is SLE ${(cfg.minWithdrawalMinor / 100).toFixed(2)}.`);
      const bal = await platformBalance(tx);
      if (input.amountMinor > bal.canWithdrawMinor) {
        throw Conflict('INSUFFICIENT_PLATFORM_BALANCE', `The platform can withdraw at most SLE ${(bal.canWithdrawMinor / 100).toFixed(2)} now. The rest belongs to vendors, buyers or is held back.`);
      }
      const [w] = await tx.insert(platformWithdrawals).values({
        requestedByAdminId: admin.id, amountMinor: input.amountMinor, reason: input.reason, providerId: cfg.platformPayout.providerId,
        phoneNumber: cfg.platformPayout.phoneNumber, idempotencyKey: key, status: 'requested',
      }).returning();
      await postPlatformWithdrawalRequested(tx, w, admin.id);
      await recordAudit(tx, {
        adminUserId: admin.id, action: 'platform.withdraw_request', targetType: 'platform_withdrawal', targetId: w.id, reason: input.reason,
        before: { withdrawableMinor: bal.withdrawableMinor }, after: { amountMinor: w.amountMinor, providerId: w.providerId, phone: maskPhone(w.phoneNumber) },
        ip: meta.ip, userAgent: meta.userAgent,
      });
      return w;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const [dup] = await db.select().from(platformWithdrawals).where(and(eq(platformWithdrawals.requestedByAdminId, admin.id), eq(platformWithdrawals.idempotencyKey, key)));
      if (dup) return view(dup);
    }
    throw err;
  }
  await dispatchPlatformWithdrawal(created.id);
  const [fresh] = await db.select().from(platformWithdrawals).where(eq(platformWithdrawals.id, created.id));
  return view(fresh);
}

/** Tell Monime to pay. Safe to repeat: our id is the idempotency key, so Monime never pays twice. */
export async function dispatchPlatformWithdrawal(id: string): Promise<void> {
  const [w] = await db.select().from(platformWithdrawals).where(eq(platformWithdrawals.id, id));
  if (!w || w.status !== 'requested') return;
  const provider = await getProvider();
  try {
    const s = await provider.createPayout({ payoutRequestId: w.id, amountMinor: w.amountMinor, currency: 'SLE', providerId: w.providerId, phoneNumber: w.phoneNumber });
    await db.update(platformWithdrawals).set({ providerPayoutId: s.payoutId, status: 'processing', updatedAt: now() })
      .where(and(eq(platformWithdrawals.id, w.id), eq(platformWithdrawals.status, 'requested')));
  } catch (err) {
    if (err instanceof ProviderError && err.kind === 'unavailable') return; // try again later
    await failPlatformWithdrawal(w.id, 'rejected', (err instanceof Error ? err.message : 'unknown').slice(0, 200));
  }
}

async function failPlatformWithdrawal(id: string, code: string, message: string) {
  await db.transaction(async (tx) => {
    const [w] = await tx.select().from(platformWithdrawals).where(eq(platformWithdrawals.id, id)).for('update');
    if (!w || w.status === 'completed' || w.status === 'failed') return;
    const [done] = await tx.update(platformWithdrawals).set({ status: 'failed', failureCode: code, failureMessage: message, updatedAt: now() }).where(eq(platformWithdrawals.id, w.id)).returning();
    await postPlatformWithdrawalFailed(tx, done);
    await recordAudit(tx, { adminUserId: null, action: 'platform.withdraw_failed', targetType: 'platform_withdrawal', targetId: w.id, reason: code, after: { amountMinor: w.amountMinor } });
  });
}

async function completePlatformWithdrawal(id: string, feeMinor: number | null) {
  await db.transaction(async (tx) => {
    const [w] = await tx.select().from(platformWithdrawals).where(eq(platformWithdrawals.id, id)).for('update');
    if (!w || w.status === 'completed' || w.status === 'failed') return;
    const [done] = await tx.update(platformWithdrawals).set({ status: 'completed', feeMinor, completedAt: now(), updatedAt: now() }).where(eq(platformWithdrawals.id, w.id)).returning();
    await postPlatformWithdrawalDone(tx, done);
    if ((await loadPaymentConfig(tx)).payoutFeeMode === 'on_top' && feeMinor) await postPlatformWithdrawalFee(tx, done, feeMinor); // the platform pays its own fee
    await recordAudit(tx, { adminUserId: null, action: 'platform.withdraw_completed', targetType: 'platform_withdrawal', targetId: w.id, after: { amountMinor: w.amountMinor, feeMinor } });
  });
}

/** Part of the job `payout-reconcile`: send what was not sent, and ask Monime about what is in progress. */
export async function reconcilePlatformWithdrawals(batch: number): Promise<number> {
  let changed = 0;
  const toSend = await db.select({ id: platformWithdrawals.id }).from(platformWithdrawals).where(eq(platformWithdrawals.status, 'requested')).orderBy(asc(platformWithdrawals.createdAt)).limit(batch);
  for (const r of toSend) { await dispatchPlatformWithdrawal(r.id); changed++; }
  const provider = await getProvider();
  const running = await db.select().from(platformWithdrawals).where(eq(platformWithdrawals.status, 'processing')).orderBy(asc(platformWithdrawals.createdAt)).limit(batch);
  for (const w of running) {
    if (!w.providerPayoutId) continue;
    try {
      const s = await provider.getPayout(w.providerPayoutId);
      if (s.status === 'completed') { await completePlatformWithdrawal(w.id, s.feesMinor); changed++; }
      else if (s.status === 'failed') { await failPlatformWithdrawal(w.id, s.failureCode ?? 'unknown', s.failureMessage ?? 'The payout failed.'); changed++; }
    } catch (err) {
      console.error('payout-reconcile: one platform payout could not be checked', err instanceof Error ? err.message : err); // never log tokens
    }
  }
  return changed;
}

/** The admin's money screen: the balance, and the latest withdrawals. */
export async function platformOverview() {
  const rows = await db.select().from(platformWithdrawals).orderBy(desc(platformWithdrawals.createdAt)).limit(30);
  return { balance: await platformBalance(), withdrawals: rows.map(view) };
}
