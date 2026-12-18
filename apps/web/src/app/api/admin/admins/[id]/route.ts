import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { updateAdmin } from '@/server/services/admins';

export const PATCH = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'admins.manage' });
  const { id } = await ctx.params;
  await updateAdmin(admin, id, await readJson(req), reqMeta(req));
  return json({ ok: true });
});
