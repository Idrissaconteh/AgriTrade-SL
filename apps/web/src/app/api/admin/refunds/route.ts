import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listRefunds } from '@/server/services/refunds';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'orders.manage' });
  const status = new URL(req.url).searchParams.get('status');
  return json({ items: await listRefunds(status === 'owed' || status === 'paid' ? status : undefined) });
});
