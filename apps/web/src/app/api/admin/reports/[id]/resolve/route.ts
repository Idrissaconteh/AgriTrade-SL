import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { resolveReport } from '@/server/services/reports';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'ratings.moderate' });
  return json({ report: await resolveReport(admin, (await ctx.params).id, await readJson(req), reqMeta(req)) });
});
