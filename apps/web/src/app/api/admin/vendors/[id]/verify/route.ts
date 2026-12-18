import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { setVerified } from '@/server/services/vendors';

const body = z.object({ verified: z.boolean() }).strict();

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.review' });
  const { verified } = body.parse(await readJson(req));
  await setVerified(admin, (await ctx.params).id, verified, reqMeta(req));
  return json({ ok: true });
});
