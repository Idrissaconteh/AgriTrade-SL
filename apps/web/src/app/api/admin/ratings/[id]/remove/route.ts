import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { removeRating } from '@/server/services/ratings';

const body = z.object({ reason: z.string().max(500) }).strict();

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'ratings.moderate' });
  const { reason } = body.parse(await readJson(req));
  await removeRating(admin, (await ctx.params).id, reason, reqMeta(req));
  return json({ ok: true });
});
