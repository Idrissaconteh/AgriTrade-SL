import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { setStock } from '@/server/services/listings';

// Body: { "total": 2.5 } = how much the vendor has in total for this option (units held for paying buyers stay held).
export const POST = handle(async (req, ctx: { params: Promise<{ id: string; optionId: string }> }) => {
  const { id, optionId } = await ctx.params;
  return json({ listing: await setStock(await getAuthUser(req), id, optionId, await readJson(req)) });
});
