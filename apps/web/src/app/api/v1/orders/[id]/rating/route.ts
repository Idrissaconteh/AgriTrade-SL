import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { rateOrder } from '@/server/services/ratings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ rating: await rateOrder(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }, { status: 201 }));
