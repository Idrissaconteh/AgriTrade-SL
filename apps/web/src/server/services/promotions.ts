// server/services/promotions.ts
// Promo cards, managed by admins (permission promos.manage). Always labelled "Sponsored" in the feed.
// Rules for showing one: content/feed-workflow/06-promos-ads-discounts.md. Vendor-paid promos are out of scope.
import { and, asc, desc, eq, gt, lte, sql, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { listings, promotions, stores } from '@/server/db/schema';
import { Conflict, Invalid, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';

const dateSchema = z.coerce.date();

export const promoInput = z.object({
  type: z.enum(['banner', 'sponsored_listing', 'store_spotlight']),
  title: z.string().trim().min(2).max(80),
  placement: z.enum(['home_top', 'feed_slot_3', 'feed_slot_10']),
  targetStoreId: idSchema.optional(),
  targetListingId: idSchema.optional(),
  imageUrl: z.string().trim().url().max(500).optional(),
  startsAt: dateSchema,
  endsAt: dateSchema,
  note: z.string().trim().max(300).optional(),
}).strict();

export const promoPatch = z.object({
  title: z.string().trim().min(2).max(80).optional(),
  endsAt: dateSchema.optional(),
  note: z.string().trim().max(300).nullable().optional(),
  action: z.enum(['pause', 'resume', 'end']).optional(),
}).strict();

export async function createPromotion(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = promoInput.parse(raw);
  if (input.endsAt <= input.startsAt) throw Invalid('The end must be after the start.');
  if (input.type === 'banner' && input.placement !== 'home_top') throw Invalid('Banners go at the top of the home screen.');
  if (input.type !== 'banner' && input.placement === 'home_top') throw Invalid('Only banners go at the top of the home screen.');
  if (input.type === 'sponsored_listing') {
    if (!input.targetListingId) throw Invalid('Choose the listing to promote.');
    const [l] = await db.select({ id: listings.id }).from(listings).where(eq(listings.id, input.targetListingId));
    if (!l) throw NotFound('Listing not found.');
  }
  if (input.type === 'store_spotlight') {
    if (!input.targetStoreId) throw Invalid('Choose the store to feature.');
    const [s] = await db.select({ id: stores.id }).from(stores).where(eq(stores.id, input.targetStoreId));
    if (!s) throw NotFound('Store not found.');
  }
  if (input.type === 'banner' && !input.imageUrl) throw Invalid('A banner needs an image.');
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(promotions).values({
      type: input.type, title: input.title, placement: input.placement,
      targetStoreId: input.type === 'store_spotlight' ? input.targetStoreId! : null,
      targetListingId: input.type === 'sponsored_listing' ? input.targetListingId! : null,
      imageUrl: input.type === 'banner' ? input.imageUrl! : null,
      startsAt: input.startsAt, endsAt: input.endsAt, note: input.note ?? null,
      status: input.startsAt <= now() && input.endsAt > now() ? 'active' : 'scheduled', // live at once when its dates already fit; never waits for a job
      createdByAdminId: admin.id,
    }).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: 'promo.create', targetType: 'promotion', targetId: row.id, after: row, ip: meta.ip, userAgent: meta.userAgent });
    return row;
  });
}

export async function updatePromotion(admin: AdminUser, id: string, raw: unknown, meta: ReqMeta) {
  const patch = promoPatch.parse(raw);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(promotions).where(eq(promotions.id, idSchema.parse(id))).for('update');
    if (!before) throw NotFound('Promotion not found.');
    if (before.status === 'ended') throw Conflict('ENDED', 'This promotion has ended.');
    const set: Partial<typeof promotions.$inferInsert> = {};
    if (patch.title) set.title = patch.title;
    if (patch.note !== undefined) set.note = patch.note;
    if (patch.endsAt) {
      if (patch.endsAt <= before.startsAt) throw Invalid('The end must be after the start.');
      set.endsAt = patch.endsAt;
    }
    if (patch.action === 'pause') {
      if (before.status !== 'active' && before.status !== 'scheduled') throw Conflict('NOT_RUNNING', 'Only a running promotion can be paused.');
      set.status = 'paused';
    } else if (patch.action === 'resume') {
      if (before.status !== 'paused') throw Conflict('NOT_PAUSED', 'This promotion is not paused.');
      set.status = 'scheduled'; // the lifecycle job (or the next run) activates it when its dates fit
    } else if (patch.action === 'end') set.status = 'ended';
    const [after] = await tx.update(promotions).set(set).where(eq(promotions.id, id)).returning();
    await recordAudit(tx, { adminUserId: admin.id, action: `promo.${patch.action ?? 'update'}`, targetType: 'promotion', targetId: id, before, after, ip: meta.ip, userAgent: meta.userAgent });
    return after;
  });
}

export async function listPromotions(status?: string) {
  await promoLifecycle(); // the list is always up to date, even if the scheduled job has not run
  return db.select().from(promotions)
    .where(status ? eq(promotions.status, status as typeof promotions.$inferSelect.status) : undefined)
    .orderBy(desc(promotions.createdAt)).limit(100);
}

/** Job `promo-lifecycle`: scheduled promotions start, finished ones end. Returns how many changed. */
export async function promoLifecycle(): Promise<number> {
  const t = now();
  const started = await db.update(promotions).set({ status: 'active' })
    .where(and(eq(promotions.status, 'scheduled'), lte(promotions.startsAt, t), gt(promotions.endsAt, t))).returning({ id: promotions.id });
  const ended = await db.update(promotions).set({ status: 'ended' })
    .where(and(lte(promotions.endsAt, t), eq(promotions.status, 'active'))).returning({ id: promotions.id });
  const endedScheduled = await db.update(promotions).set({ status: 'ended' })
    .where(and(lte(promotions.endsAt, t), eq(promotions.status, 'scheduled'))).returning({ id: promotions.id });
  return started.length + ended.length + endedScheduled.length;
}

export async function trackClick(id: string) {
  await db.update(promotions).set({ clicks: sql`${promotions.clicks} + 1` }).where(eq(promotions.id, idSchema.parse(id)));
}

/** Active promotions for a placement, least shown first. The caller still checks the target (store and listing rules). */
export async function activePromotions(placement: string) {
  const t = now();
  return db.select().from(promotions)
    .where(and(inArray(promotions.status, ['active', 'scheduled']), eq(promotions.placement, placement), lte(promotions.startsAt, t), gt(promotions.endsAt, t))) // a scheduled promotion whose dates fit is live: it never waits for the job
    .orderBy(asc(promotions.impressions), asc(promotions.createdAt));
}

/** Banners for the top of the home screen. They only show while the promotion is running. */
export async function homeBanners() {
  const rows = await activePromotions('home_top');
  const banners = rows.filter((r) => r.type === 'banner');
  if (banners.length) await db.update(promotions).set({ impressions: sql`${promotions.impressions} + 1` }).where(sql`${promotions.id} IN (${sql.join(banners.map((b) => sql`${b.id}::uuid`), sql`, `)})`);
  return banners.map((b) => ({ promoId: b.id, sponsored: true as const, title: b.title, imageUrl: b.imageUrl }));
}
