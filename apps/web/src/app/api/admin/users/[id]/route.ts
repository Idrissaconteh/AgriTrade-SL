import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { userDetail } from '@/server/services/users';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'users.manage' });
  return json({ user: await userDetail(admin, (await ctx.params).id) });
});
