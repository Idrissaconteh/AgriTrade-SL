import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { updateOption } from '@/server/services/listings';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string; optionId: string }> }) => {
  const { id, optionId } = await ctx.params;
  return json({ listing: await updateOption(await getAuthUser(req), id, optionId, await readJson(req)) });
});
