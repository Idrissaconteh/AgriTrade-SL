import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { addOption } from '@/server/services/listings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ listing: await addOption(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }, { status: 201 }));
