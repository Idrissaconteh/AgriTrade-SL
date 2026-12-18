import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { revealNin } from '@/server/services/vendors';

const body = z.object({ reason: z.string().max(500) }).strict();

// POST (not GET) because every reveal is an audited action.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.view_nin' });
  const { reason } = body.parse(await readJson(req));
  return json({ nin: await revealNin(admin, (await ctx.params).id, reason, reqMeta(req)) });
});
