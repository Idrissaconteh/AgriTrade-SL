import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { confirmListing } from '@/server/services/listings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json({ listing: await confirmListing(user, (await ctx.params).id) });
});
