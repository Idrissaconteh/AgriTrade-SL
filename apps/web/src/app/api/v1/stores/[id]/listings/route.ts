import { getOptionalAuthUser } from '@/server/auth/guards';
import { AppError } from '@/server/lib/errors';
import { handle, json } from '@/server/lib/http';
import { feedQuery, getFeed, paramsFromSearch } from '@/server/services/feed';
import { storeBanner } from '@/server/services/storesPublic';

// The store's produce: the same feed (filters, sorts, cursor) limited to one store.
export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getOptionalAuthUser(req); // null = a guest, who may browse
  const { id } = await ctx.params;
  await storeBanner(id);
  const parsed = feedQuery.safeParse({ ...paramsFromSearch(new URL(req.url).searchParams), store: id });
  if (!parsed.success) throw new AppError('INVALID_FILTER', 400, 'Some filters are not valid.');
  return json(await getFeed(user, parsed.data));
});
