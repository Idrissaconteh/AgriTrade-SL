// server/services/otherCrops.ts
// "Other" crops (RF-11): a vendor can list a crop that is not in the catalog by typing its name. The listing works
// at once with a 3-day shelf life. Admins see the most used names and map them to a real crop in one step.
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { crops, listings } from '@/server/db/schema';
import { Invalid, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';

/** Most used custom names, so admins know what to add to the catalog next. */
export async function otherNamesReport() {
  return db.select({
    name: sql<string>`min(${listings.customCropName})`,
    listings: sql<number>`count(*)::int`,
    stores: sql<number>`count(distinct ${listings.storeId})::int`,
  }).from(listings)
    .where(and(sql`${listings.customCropName} IS NOT NULL`, ne(listings.status, 'removed')))
    .groupBy(sql`lower(${listings.customCropName})`)
    .orderBy(desc(sql`count(*)`));
}

const mapInput = z.object({ name: z.string().trim().min(2).max(60), cropId: idSchema }).strict();

/** Point every listing that used this custom name at a real crop: category, shelf life and expiry follow the crop. */
export async function mapOtherName(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  const input = mapInput.parse(raw);
  return db.transaction(async (tx) => {
    const [crop] = await tx.select({ id: crops.id, shelfLifeDays: crops.shelfLifeDays, name: crops.nameEn }).from(crops).where(eq(crops.id, input.cropId));
    if (!crop) throw NotFound('Crop not found.');
    const updated = await tx.update(listings).set({
      cropId: crop.id, customCropName: null, shelfLifeDays: crop.shelfLifeDays,
      expiresAt: sql`((${listings.harvestedOn})::timestamp + (${crop.shelfLifeDays} * interval '1 day')) AT TIME ZONE 'UTC'`,
      updatedAt: now(),
    }).where(and(sql`lower(${listings.customCropName}) = ${input.name.toLowerCase()}`, ne(listings.status, 'removed'))).returning({ id: listings.id });
    if (!updated.length) throw Invalid('No listing uses that name.');
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'catalog.other_name.map', targetType: 'crop', targetId: crop.id,
      before: { customName: input.name }, after: { cropId: crop.id, cropName: crop.name, listings: updated.length }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return { mapped: updated.length };
  });
}
