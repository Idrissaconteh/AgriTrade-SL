import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { rejectCropRequest } from '@/server/services/cropRequests';

const body = z.object({ reason: z.string().max(500) }).strict();

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  const { id } = await ctx.params;
  const { reason } = body.parse(await readJson(req));
  await rejectCropRequest(admin, id, reason, reqMeta(req));
  return json({ ok: true });
});
