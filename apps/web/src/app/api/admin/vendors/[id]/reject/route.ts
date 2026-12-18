import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { rejectVendor } from '@/server/services/vendors';

const body = z.object({ reason: z.string().max(500) }).strict();

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.review' });
  const { reason } = body.parse(await readJson(req));
  await rejectVendor(admin, (await ctx.params).id, reason, reqMeta(req));
  return json({ ok: true });
});
