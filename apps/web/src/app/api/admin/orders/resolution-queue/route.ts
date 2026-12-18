import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { resolutionQueue } from '@/server/services/orderAdmin';

// Disputes, payments that need a decision, and paid orders of vendors who are no longer active
export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json({ items: await resolutionQueue(admin) });
});
