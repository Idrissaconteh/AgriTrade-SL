import { getAuthUser, getOptionalAuthUser } from '@/server/auth/guards';
import { AppError } from '@/server/lib/errors';
import { handle, json, readJson } from '@/server/lib/http';
import { buyerListingDetail } from '@/server/services/feed';
import { getMine, removeListing, updateListing } from '@/server/services/listings';

type Ctx = { params: Promise<{ id: string }> };

// Vendors see their own listing in full. Everyone else gets the buyer view, and only for listings that are really for sale.
export const GET = handle(async (req, ctx: Ctx) => {
  const user = await getOptionalAuthUser(req); // a guest gets the buyer view
  const { id } = await ctx.params;
  if (user?.activeRole === 'vendor') {
    try {
      return json({ view: 'owner', listing: await getMine(user, id) });
    } catch (e) {
      if (!(e instanceof AppError) || (e.code !== 'NOT_FOUND' && e.code !== 'FORBIDDEN')) throw e;
    }
  }
  return json({ view: 'buyer', listing: await buyerListingDetail(user, id) });
});

export const PATCH = handle(async (req, ctx: Ctx) =>
  json({ listing: await updateListing(await getAuthUser(req), (await ctx.params).id, await readJson(req)) }));

export const DELETE = handle(async (req, ctx: Ctx) => {
  await removeListing(await getAuthUser(req), (await ctx.params).id);
  return json({ ok: true });
});
