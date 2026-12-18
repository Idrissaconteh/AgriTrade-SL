import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { decideComplaint } from '@/server/services/ratings';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'ratings.moderate' });
  await decideComplaint(admin, (await ctx.params).id, await readJson(req), reqMeta(req));
  return json({ ok: true });
});
