import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { updatePromotion } from '@/server/services/promotions';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'promos.manage' });
  return json({ item: await updatePromotion(admin, (await ctx.params).id, await readJson(req), reqMeta(req)) });
});
