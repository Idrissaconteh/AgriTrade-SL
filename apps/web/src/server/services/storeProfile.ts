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

export const storeProfileInput = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  districtId: idSchema.optional(),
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
  const [row] = await db.update(stores).set(set).where(eq(stores.vendorProfileId, p.id)).returning({ id: stores.id, name: stores.name, description: stores.description, districtId: stores.districtId });
  if (!row) throw NotFound('You have no store yet. Finish your vendor sign up first.');
  return row;
}
