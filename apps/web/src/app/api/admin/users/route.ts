import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listUsers } from '@/server/services/users';

export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'users.manage' });
  return json(await listUsers(admin, Object.fromEntries(new URL(req.url).searchParams)));
});
