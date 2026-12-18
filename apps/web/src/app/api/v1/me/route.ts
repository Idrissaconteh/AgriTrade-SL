import { z } from 'zod';
import { eq, and } from 'drizzle-orm';
import { db } from '@/server/db';
import { profiles, users } from '@/server/db/schema';
import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { displayNameSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';

export const GET = handle(async (req) => json({ user: await getAuthUser(req) }));

const patch = z.object({ displayName: displayNameSchema.optional(), language: z.enum(['en', 'kri']).optional() }).strict();

export const PATCH = handle(async (req) => {
  const user = await getAuthUser(req);
  const input = patch.parse(await readJson(req));
  if (input.displayName) {
    await db.update(profiles).set({ displayName: input.displayName, updatedAt: now() })
      .where(and(eq(profiles.userId, user.id), eq(profiles.role, user.activeRole)));
  }
  if (input.language) await db.update(users).set({ language: input.language, updatedAt: now() }).where(eq(users.id, user.id));
  return json({ user: await getAuthUser(req) });
});
