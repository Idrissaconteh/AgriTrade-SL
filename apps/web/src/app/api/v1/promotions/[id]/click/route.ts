import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { trackClick } from '@/server/services/promotions';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  await trackClick((await ctx.params).id);
  return json({ ok: true });
});
