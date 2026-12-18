import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { storeBanner } from '@/server/services/storesPublic';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  return json({ store: await storeBanner((await ctx.params).id) });
});
