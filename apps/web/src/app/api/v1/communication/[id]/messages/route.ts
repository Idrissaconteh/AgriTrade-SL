import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { replyCommunication } from '@/server/services/communication';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json(await replyCommunication(user, (await ctx.params).id, await readJson(req), reqMeta(req)));
});
