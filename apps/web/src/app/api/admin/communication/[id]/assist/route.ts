import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { assistCommunication } from '@/server/services/communication';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAdminUser(req, { permission: 'vendors.review' });
  return json(await assistCommunication(user, (await ctx.params).id, await readJson(req)));
});
