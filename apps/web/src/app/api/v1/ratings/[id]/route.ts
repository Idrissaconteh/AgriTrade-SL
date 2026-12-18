import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { updateRating } from '@/server/services/ratings';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ rating: await updateRating(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }));
