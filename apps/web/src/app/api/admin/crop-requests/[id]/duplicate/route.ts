import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { markCropRequestDuplicate } from '@/server/services/cropRequests';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  const { id } = await ctx.params;
  return json({ item: await markCropRequestDuplicate(admin, id, await readJson(req), reqMeta(req)) });
});
