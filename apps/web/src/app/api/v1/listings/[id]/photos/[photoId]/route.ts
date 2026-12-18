import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { removePhoto } from '@/server/services/listings';

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string; photoId: string }> }) => {
  const { id, photoId } = await ctx.params;
  return json({ listing: await removePhoto(await getAuthUser(req), id, photoId) });
});
