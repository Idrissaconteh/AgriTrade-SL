// server/services/storeProfile.ts
// A vendor edits their own store profile (name, description, district). Moderation of text is the admin's job (reports).
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { locations, profiles, stores } from '@/server/db/schema';
import { Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';
import { saveStoreLocation } from './locationAssist';

export const storeProfileInput = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  districtId: idSchema.optional(),
  address: z.string().trim().min(5).max(250).optional(),
}).strict().refine((v) => Object.keys(v).length > 0, { message: 'Nothing to change' });

export async function updateMyStore(user: AuthUser, raw: unknown) {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors have a store.');
  const input = storeProfileInput.parse(raw);
  if (input.districtId) {
    const [d] = await db.select({ id: locations.id }).from(locations).where(and(eq(locations.id, input.districtId), eq(locations.type, 'district')));
    if (!d) throw Invalid('Choose a district from the list.');
  }
  const [p] = await db.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!p) throw Forbidden('No vendor profile.');
  const set: Record<string, unknown> = { updatedAt: now() };
  if (input.name !== undefined) set.name = input.name;
  if (input.description !== undefined) set.description = input.description || null;
  if (input.districtId !== undefined) set.districtId = input.districtId;
  if (input.address !== undefined) set.address = input.address;
  const [row] = await db.update(stores).set(set).where(eq(stores.vendorProfileId, p.id)).returning({ id: stores.id, name: stores.name, description: stores.description, districtId: stores.districtId, address: stores.address, latitude: stores.latitude, longitude: stores.longitude, locationLabel: stores.locationLabel, locationConfidence: stores.locationConfidence, locationPrecision: stores.locationPrecision });
  if (!row) throw NotFound('You have no store yet. Finish your vendor sign up first.');
  if (row.address && (input.address !== undefined || input.districtId !== undefined)) {
    const [district] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, row.districtId));
    await saveStoreLocation(row.id, row.address ?? '', district?.name ?? null);
  }
  return row;
}
