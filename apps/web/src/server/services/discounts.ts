// server/services/discounts.ts
// Discount codes: platform codes (admin, platform-funded) and store codes (the vendor, vendor-funded).
// The SERVER checks and applies a code at checkout; the app never calculates a discount (RF-26).
// Integer minor units only. One code per order (no stacking). Redemptions are counted in the checkout transaction.
import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { discountCodes, discountRedemptions, profiles, stores, vendorProfiles } from '@/server/db/schema';
import { Conflict, Forbidden, Invalid, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema, moneyMinor } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';

export const codeText = z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{4,20}$/, 'Use 4 to 20 letters or numbers');

const base = {
  code: codeText,
  kind: z.enum(['percent', 'fixed']),
  value: z.number().int().positive(),
  minOrderMinor: moneyMinor.optional(),
  maxUses: z.number().int().positive().max(1_000_000).optional(),
  maxUsesPerBuyer: z.number().int().positive().max(100).default(1),
  startsAt: z.coerce.date(),
  expiresAt: z.coerce.date(),
};

export const platformCodeInput = z.object(base).strict();
export const storeCodeInput = z.object(base).strict();
export const codePatch = z.object({ action: z.enum(['pause', 'resume']) }).strict();

function checkShape(i: { kind: string; value: number; startsAt: Date; expiresAt: Date }) {
  if (i.kind === 'percent' && (i.value < 1 || i.value > 50)) throw Invalid('A percent discount must be between 1 and 50.');
  if (i.expiresAt <= i.startsAt) throw Invalid('The end must be after the start.');
}

/** Discount in whole minor units. Percent rounds down. It can never take the total below zero. */
export function computeDiscount(code: { kind: 'percent' | 'fixed'; value: number }, subtotalMinor: number): number {
  const raw = code.kind === 'percent' ? Math.floor((subtotalMinor * code.value) / 100) : code.value;
  return Math.max(0, Math.min(raw, subtotalMinor));
}

export async function createPlatformCode(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = platformCodeInput.parse(raw);
  checkShape(input);
  try {
    return await db.transaction(async (tx) => {
      const [row] = await tx.insert(discountCodes).values({
        code: input.code, scope: 'platform', storeId: null, kind: input.kind, value: input.value, minOrderMinor: input.minOrderMinor ?? 0,
        maxUses: input.maxUses ?? null, maxUsesPerBuyer: input.maxUsesPerBuyer, startsAt: input.startsAt, expiresAt: input.expiresAt,
        fundedBy: 'platform', createdByUserId: admin.id,
      }).returning();
      await recordAudit(tx, { adminUserId: admin.id, action: 'discount.create', targetType: 'discount_code', targetId: row.id, after: row, ip: meta.ip, userAgent: meta.userAgent });
      return row;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('CODE_EXISTS', 'This code already exists.');
    throw e;
  }
}

async function vendorStoreId(user: AuthUser): Promise<string> {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors can do this.');
  const [row] = await db.select({ storeId: stores.id }).from(profiles)
    .innerJoin(vendorProfiles, eq(vendorProfiles.profileId, profiles.id)).innerJoin(stores, eq(stores.vendorProfileId, vendorProfiles.profileId))
    .where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!row) throw Forbidden('Finish vendor sign up first.');
  return row.storeId;
}

export async function createStoreCode(user: AuthUser, raw: unknown) {
  const input = storeCodeInput.parse(raw);
  checkShape(input);
  const storeId = await vendorStoreId(user);
  try {
    const [row] = await db.insert(discountCodes).values({
      code: input.code, scope: 'store', storeId, kind: input.kind, value: input.value, minOrderMinor: input.minOrderMinor ?? 0,
      maxUses: input.maxUses ?? null, maxUsesPerBuyer: input.maxUsesPerBuyer, startsAt: input.startsAt, expiresAt: input.expiresAt,
      fundedBy: 'vendor', createdByUserId: user.id,
    }).returning();
    return row;
  } catch (e) {
    if (isUniqueViolation(e)) throw Conflict('CODE_EXISTS', 'This code already exists.');
    throw e;
  }
}

export async function listStoreCodes(user: AuthUser) {
  const storeId = await vendorStoreId(user);
  return db.select().from(discountCodes).where(eq(discountCodes.storeId, storeId)).orderBy(desc(discountCodes.createdAt));
}

export async function listAllCodes() {
  return db.select().from(discountCodes).orderBy(desc(discountCodes.createdAt)).limit(200);
}

export async function patchStoreCode(user: AuthUser, id: string, raw: unknown) {
  const { action } = codePatch.parse(raw);
  const storeId = await vendorStoreId(user);
  const [row] = await db.update(discountCodes).set({ status: action === 'pause' ? 'paused' : 'active' })
    .where(and(eq(discountCodes.id, idSchema.parse(id)), eq(discountCodes.storeId, storeId))).returning();
  if (!row) throw NotFound('Code not found.');
  return row;
}

export async function patchAnyCode(admin: AdminUser, id: string, raw: unknown, meta: ReqMeta) {
  const { action } = codePatch.parse(raw);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(discountCodes).where(eq(discountCodes.id, idSchema.parse(id)));
    if (!before) throw NotFound('Code not found.');
    const [after] = await tx.update(discountCodes).set({ status: action === 'pause' ? 'paused' : 'active' }).where(eq(discountCodes.id, id)).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: `discount.${action}`, targetType: 'discount_code', targetId: id, before, after, ip: meta.ip, userAgent: meta.userAgent });
    return after;
  });
}

const NOT_VALID = () => Conflict('CODE_INVALID', 'This code is not valid.');

/**
 * Check a code for one buyer, one store and a subtotal. Does NOT reserve a use: checkout does that under a row lock.
 * Wrong codes are rate limited: 10 wrong tries per buyer per hour.
 */
export async function validateCode(
  buyerUserId: string, storeId: string, subtotalMinor: number, codeRaw: string, conn: DbOrTx = db, opts: { lock?: boolean } = {},
) {
  await assertRate('discount', { identifier: buyerUserId, maxPerIdentifier: 10, windowMinutes: 60, failuresOnly: true });
  const fail = async (e: Error) => { await recordAttempt('discount', { identifier: buyerUserId, success: false }); throw e; };
  const parsed = codeText.safeParse(codeRaw);
  if (!parsed.success) return fail(NOT_VALID());
  // At checkout the code row is locked FIRST (before the order exists), so two buyers cannot both pass the limit
  // and the order's foreign key to the code can never deadlock with this lock.
  const [code] = opts.lock
    ? await conn.select().from(discountCodes).where(eq(discountCodes.code, parsed.data)).for('update')
    : await conn.select().from(discountCodes).where(eq(discountCodes.code, parsed.data));
  const t = now();
  if (!code || code.status !== 'active' || code.startsAt > t || code.expiresAt <= t) return fail(NOT_VALID());
  if (code.scope === 'store' && code.storeId !== storeId) return fail(NOT_VALID()); // a store code only works in that store
  if (subtotalMinor < code.minOrderMinor) return fail(Conflict('CODE_MIN_ORDER', 'The order is too small for this code.'));
  const amount = computeDiscount(code, subtotalMinor);
  return { code, amountMinor: amount };
}

/** Under the lock taken by validateCode(..., { lock: true }): max uses and the per-buyer limit still hold. */
export async function assertCapacity(tx: DbOrTx, code: { id: string; maxUses: number | null; maxUsesPerBuyer: number }, buyerUserId: string) {
  const [total] = await tx.select({ n: sql<number>`count(*)::int` }).from(discountRedemptions)
    .where(and(eq(discountRedemptions.codeId, code.id), isNull(discountRedemptions.releasedAt)));
  if (code.maxUses !== null && total.n >= code.maxUses) throw Conflict('CODE_USED_UP', 'This code has been used up.');
  const [mine] = await tx.select({ n: sql<number>`count(*)::int` }).from(discountRedemptions)
    .where(and(eq(discountRedemptions.codeId, code.id), eq(discountRedemptions.buyerUserId, buyerUserId), isNull(discountRedemptions.releasedAt)));
  if (mine.n >= code.maxUsesPerBuyer) throw Conflict('CODE_ALREADY_USED', 'You have already used this code.');
}

/** Count the use, in the same transaction that creates the order. */
export async function recordRedemption(tx: DbOrTx, codeId: string, buyerUserId: string, orderId: string, amountMinor: number) {
  await tx.insert(discountRedemptions).values({ codeId, buyerUserId, orderId, amountMinor });
}

/** A cancelled or expired order gives its use back. */
export async function releaseRedemption(tx: DbOrTx, orderId: string) {
  await tx.update(discountRedemptions).set({ releasedAt: now() }).where(and(eq(discountRedemptions.orderId, orderId), isNull(discountRedemptions.releasedAt)));
}
