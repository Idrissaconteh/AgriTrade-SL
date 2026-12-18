import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { duplicateListing } from '@/server/services/listings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json({ listing: await duplicateListing(user, (await ctx.params).id) }, { status: 201 });
});
