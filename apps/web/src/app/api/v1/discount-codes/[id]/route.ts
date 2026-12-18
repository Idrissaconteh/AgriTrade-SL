import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { patchStoreCode } from '@/server/services/discounts';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ item: await patchStoreCode(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }));
