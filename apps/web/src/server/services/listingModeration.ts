// server/services/listingModeration.ts
// Admin side of listings (permission listings.moderate): find them, hide and restore, review price flags.
// A hidden listing leaves the feed, search and store pages at once. Every action needs a reason and is audited.
import { and, desc, eq, ilike, inArray, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { crops, listings, stores } from '@/server/db/schema';
import { Conflict, Forbidden, NotFound } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { vendorUserIdOfStore } from './listings';
import { notify } from './notifications';
import { flagDetails } from './priceFlags';

const needs = (a: AdminUser) => {
  if (a.adminLevel !== 'super_admin' && !a.permissions.includes('listings.moderate')) throw Forbidden('You need the listings.moderate permission.');
};

export const listingListQuery = z.object({
  filter: z.enum(['flagged', 'hidden', 'all']).default('flagged'),
  search: z.string().trim().max(100).optional(),   // crop name or store name
  before: z.string().datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).strict();

export const moderationInput = z.object({ reason: z.string().trim().min(10, 'Please give a reason of at least 10 characters.').max(300) }).strict();

export async function listListingsAdmin(admin: AdminUser, raw: unknown) {
  needs(admin);
  const q = listingListQuery.parse(raw);
  const term = q.search ? `%${q.search.replace(/[%_]/g, '')}%` : null;
  const rows = await db.select({
    id: listings.id, status: listings.status, priceFlag: listings.priceFlag, cropName: sql<string>`coalesce(${crops.nameEn}, ${listings.customCropName})`,
    storeId: stores.id, storeName: stores.name, createdAt: listings.createdAt, expiresAt: listings.expiresAt,
  }).from(listings).innerJoin(stores, eq(stores.id, listings.storeId)).leftJoin(crops, eq(crops.id, listings.cropId))
    .where(and(
      q.filter === 'flagged' ? and(eq(listings.priceFlag, true), inArray(listings.status, ['active', 'paused', 'sold_out', 'hidden_by_admin'])) : undefined,
      q.filter === 'hidden' ? eq(listings.status, 'hidden_by_admin') : undefined,
      q.before ? lt(listings.createdAt, new Date(q.before)) : undefined,
      term ? or(ilike(crops.nameEn, term), ilike(listings.customCropName, term), ilike(stores.name, term)) : undefined,
    )).orderBy(desc(listings.createdAt)).limit(q.limit);
  // for a flagged listing, say which sell option broke which limit (so the admin sees why, not just a flag)
  const why = await flagDetails(db, rows.filter((r) => r.priceFlag).map((r) => r.id));
  const items = rows.map((r) => ({ ...r, flagDetails: why.get(r.id) ?? [] }));
  return { items, next: rows.length === q.limit ? rows[rows.length - 1].createdAt.toISOString() : null };
}

/** Take a listing out of sight. Allowed for live listings (active, paused, sold out). */
export async function hideListing(admin: AdminUser, idRaw: string, raw: unknown, meta: ReqMeta) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const { reason } = moderationInput.parse(raw);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(listings).where(eq(listings.id, id)).for('update');
    if (!l) throw NotFound('Listing not found.');
    if (!['active', 'paused', 'sold_out'].includes(l.status)) throw Conflict('CANNOT_HIDE', 'Only a live listing can be hidden.');
    await tx.update(listings).set({ status: 'hidden_by_admin', updatedAt: now() }).where(eq(listings.id, id));
    await recordAudit(tx, { adminUserId: admin.id, action: 'listing.hide', targetType: 'listing', targetId: id, reason, before: { status: l.status }, after: { status: 'hidden_by_admin' }, ip: meta.ip, userAgent: meta.userAgent });
    const owner = await vendorUserIdOfStore(tx, l.storeId);
    if (owner) await notify(tx, owner, 'listing_hidden', { listingId: id });
    return { id, status: 'hidden_by_admin' as const };
  });
}

/** Bring a hidden listing back: live again if it is still fresh, otherwise it goes straight to expired. */
export async function restoreListing(admin: AdminUser, idRaw: string, raw: unknown, meta: ReqMeta) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const { reason } = moderationInput.parse(raw);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(listings).where(eq(listings.id, id)).for('update');
    if (!l) throw NotFound('Listing not found.');
    if (l.status !== 'hidden_by_admin') throw Conflict('NOT_HIDDEN', 'This listing is not hidden.');
    const next = l.expiresAt <= now() ? 'expired' : 'active';
    await tx.update(listings).set({ status: next, updatedAt: now() }).where(eq(listings.id, id));
    await recordAudit(tx, { adminUserId: admin.id, action: 'listing.restore', targetType: 'listing', targetId: id, reason, before: { status: l.status }, after: { status: next }, ip: meta.ip, userAgent: meta.userAgent });
    const owner = await vendorUserIdOfStore(tx, l.storeId);
    if (owner) await notify(tx, owner, 'listing_restored', { listingId: id });
    return { id, status: next };
  });
}

/** The admin looked at a price flag and the price is fine. */
export async function clearPriceFlag(admin: AdminUser, idRaw: string, raw: unknown, meta: ReqMeta) {
  needs(admin);
  const id = idSchema.parse(idRaw);
  const { reason } = moderationInput.parse(raw);
  return db.transaction(async (tx) => {
    const [l] = await tx.select().from(listings).where(eq(listings.id, id)).for('update');
    if (!l) throw NotFound('Listing not found.');
    if (!l.priceFlag) throw Conflict('NOT_FLAGGED', 'This listing has no price flag.');
    await tx.update(listings).set({ priceFlag: false, updatedAt: now() }).where(eq(listings.id, id));
    await recordAudit(tx, { adminUserId: admin.id, action: 'listing.clear_price_flag', targetType: 'listing', targetId: id, reason, before: { priceFlag: true }, after: { priceFlag: false }, ip: meta.ip, userAgent: meta.userAgent });
    return { id, priceFlag: false };
  });
}
