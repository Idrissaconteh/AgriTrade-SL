import { handle } from '@/server/lib/http';
import { getStorage, isSafeKey } from '@/server/storage';

// Photos have random 144-bit names and are shown to everyone in the feed, so no sign-in is needed to read them.
export const GET = handle(async (_req, ctx: { params: Promise<{ name: string }> }) => {
  const { name } = await ctx.params;
  const file = isSafeKey(name) ? await getStorage().get(name) : null;
  if (!file) return new Response('Not found', { status: 404 });
  return new Response(new Uint8Array(file.data), {
    headers: { 'content-type': file.contentType, 'cache-control': 'public, max-age=31536000, immutable', 'x-content-type-options': 'nosniff' },
  });
});
