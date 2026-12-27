import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { resolveSupportCase } from '@/server/services/assistant';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json(await resolveSupportCase(admin, (await ctx.params).id, await readJson(req), reqMeta(req)));
});
