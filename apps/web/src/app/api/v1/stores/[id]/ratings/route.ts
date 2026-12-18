import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listStoreRatings } from '@/server/services/ratings';
import { storeBanner } from '@/server/services/storesPublic';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  const { id } = await ctx.params;
  await storeBanner(id); // 404 for stores that are not public
  const sp = new URL(req.url).searchParams;
  return json(await listStoreRatings(id, { before: sp.get('before') ?? undefined, limit: sp.get('limit') ? Number(sp.get('limit')) : undefined }));
});
