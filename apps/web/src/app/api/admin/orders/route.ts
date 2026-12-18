import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listOrdersAdmin } from '@/server/services/orderAdmin';

export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json(await listOrdersAdmin(admin, Object.fromEntries(new URL(req.url).searchParams)));
});
