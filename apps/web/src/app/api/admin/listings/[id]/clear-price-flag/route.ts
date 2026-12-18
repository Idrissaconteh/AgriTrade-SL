import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { clearPriceFlag } from '@/server/services/listingModeration';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'listings.moderate' });
  return json({ listing: await clearPriceFlag(admin, (await ctx.params).id, await readJson(req), reqMeta(req)) });
});
