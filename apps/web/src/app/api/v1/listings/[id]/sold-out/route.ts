import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { markSoldOut } from '@/server/services/listings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json({ listing: await markSoldOut(user, (await ctx.params).id) });
});
