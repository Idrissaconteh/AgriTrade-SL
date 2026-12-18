import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listPayments } from '@/server/services/adminViews';

export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json({ items: await listPayments(admin, Object.fromEntries(new URL(req.url).searchParams)) });
});
