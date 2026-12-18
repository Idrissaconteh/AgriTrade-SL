import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { replyOnce } from '@/server/services/ratings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ reply: await replyOnce(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }, { status: 201 }));
