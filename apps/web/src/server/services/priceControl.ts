// server/services/priceControl.ts
// Price Control (permission prices.manage). For every crop and every unit of sale it can be sold in, an admin sets the
// lowest and highest price a vendor should ask. A listing with a sell option outside that limit is flagged and hidden
// from buyers until an admin approves the exception (see priceFlags.ts). Changing a limit re-checks existing listings. Every
// change is audited with the old and new limit.
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { cropPriceRanges, cropUnits, crops, units } from '@/server/db/schema';
import { Invalid, NotFound } from '@/server/lib/errors';
import type { ReqMeta } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import { recordAudit } from './audit';
import { recomputeFlagsForCrop } from './priceFlags';

const MAX = 1_000_000_000;
const limit = z.number().int().min(1).max(MAX);

/** Both limits set, or both null to remove the limit (then that crop and unit are not checked). */
export const limitInput = z.object({
  cropId: idSchema, unitId: idSchema,
  minMinor: limit.nullable(), maxMinor: limit.nullable(),
  reason: z.string().trim().max(300).optional(),
}).strict()
  .refine((v) => (v.minMinor === null) === (v.maxMinor === null), { message: 'Set both the lowest and the highest price, or neither.', path: ['maxMinor'] })
  .refine((v) => v.minMinor === null || v.maxMinor === null || v.maxMinor >= v.minMinor, { message: 'The highest price cannot be lower than the lowest price.', path: ['maxMinor'] });

export interface LimitRow {
  cropId: string; cropName: string; category: string; unitId: string; unitName: string;
  minMinor: number | null; maxMinor: number | null; needsReview: boolean;
  /** live listings that have a sell option in this unit priced outside the limit right now */
  flaggedListings: number;
}

/** Every active crop with each of its units of sale and the limit (if any). Crops with no limit show first-class so they can be filled in. */
export async function listLimits(): Promise<LimitRow[]> {
  const r = await db.execute<{
    crop_id: string; crop_name: string; category: string; unit_id: string; unit_name: string;
    min_minor: number | null; max_minor: number | null; needs_review: boolean | null; flagged: number;
  }>(sql`
    select c.id as crop_id, c.name_en as crop_name, cat.name_en as category, u.id as unit_id, u.name as unit_name,
           r.min_minor, r.max_minor, r.needs_review,
           (select count(distinct li.id)::int from listings li join listing_options o on o.listing_id = li.id
             where li.crop_id = c.id and o.unit_id = u.id and li.status in ('active', 'paused', 'sold_out', 'hidden_by_admin')
               and (o.price_minor < r.min_minor or o.price_minor > r.max_minor)) as flagged
    from crops c
    join crop_categories cat on cat.id = c.category_id
    join crop_units cu on cu.crop_id = c.id
    join units u on u.id = cu.unit_id
    left join crop_price_ranges r on r.crop_id = c.id and r.unit_id = u.id
    where c.active
    order by cat.name_en, c.name_en, u.name`);
  return r.rows.map((x) => ({
    cropId: x.crop_id, cropName: x.crop_name, category: x.category, unitId: x.unit_id, unitName: x.unit_name,
    minMinor: x.min_minor, maxMinor: x.max_minor, needsReview: x.min_minor === null ? false : !!x.needs_review, flaggedListings: Number(x.flagged),
  }));
}

/** Set or remove the limit for one crop and unit of sale, then re-check the crop's listings. */
export async function setLimit(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = limitInput.parse(raw);
  return db.transaction(async (tx) => {
    const [crop] = await tx.select({ id: crops.id }).from(crops).where(eq(crops.id, input.cropId));
    if (!crop) throw NotFound('Crop not found.');
    const [pair] = await tx.select({ unitId: cropUnits.unitId }).from(cropUnits).where(and(eq(cropUnits.cropId, input.cropId), eq(cropUnits.unitId, input.unitId)));
    if (!pair) throw Invalid('This crop is not sold in that unit.');
    const [before] = await tx.select().from(cropPriceRanges).where(and(eq(cropPriceRanges.cropId, input.cropId), eq(cropPriceRanges.unitId, input.unitId)));
    let after: typeof before | null = null;
    if (input.minMinor === null || input.maxMinor === null) {
      if (before) await tx.delete(cropPriceRanges).where(and(eq(cropPriceRanges.cropId, input.cropId), eq(cropPriceRanges.unitId, input.unitId)));
    } else {
      [after] = await tx.insert(cropPriceRanges).values({ cropId: input.cropId, unitId: input.unitId, minMinor: input.minMinor, maxMinor: input.maxMinor, needsReview: false })
        .onConflictDoUpdate({ target: [cropPriceRanges.cropId, cropPriceRanges.unitId], set: { minMinor: input.minMinor, maxMinor: input.maxMinor, needsReview: false } }).returning();
    }
    if (!before && !after) return { ok: true, flagged: 0, cleared: 0 };           // nothing to remove: no change, no audit row
    const [u] = await tx.select({ name: units.name }).from(units).where(eq(units.id, input.unitId));
    const counts = await recomputeFlagsForCrop(tx, input.cropId);
    await recordAudit(tx, {
      adminUserId: admin.id, action: after ? 'price_limit.set' : 'price_limit.clear', targetType: 'crop', targetId: input.cropId, reason: input.reason ?? null,
      before: before ? { unit: u?.name, minMinor: before.minMinor, maxMinor: before.maxMinor } : null,
      after: after ? { unit: u?.name, minMinor: after.minMinor, maxMinor: after.maxMinor, ...counts, at: now().toISOString() } : { unit: u?.name, ...counts, at: now().toISOString() },
      ip: meta.ip, userAgent: meta.userAgent,
    });
    return { ok: true, ...counts };
  });
}
