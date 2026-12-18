import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { setUserStatus } from '@/server/services/users';

// Suspend, block, deactivate or reactivate. Body: { status, reason, until? }
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'users.manage' });
  return json(await setUserStatus(admin, (await ctx.params).id, await readJson(req), reqMeta(req)));
});
