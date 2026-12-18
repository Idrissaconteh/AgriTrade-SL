import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { addPhotoLink } from '@/server/services/listings';

// Add a photo by link (a public https address of an image the vendor keeps elsewhere). Body: { url }
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  return json({ listing: await addPhotoLink(user, (await ctx.params).id, await readJson(req)) }, { status: 201 });
});
