import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { assistCommunication } from '@/server/services/communication';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json(await assistCommunication(user, (await ctx.params).id, await readJson(req)));
});
