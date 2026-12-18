import { z } from 'zod';
import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listOrders } from '@/server/services/orders';

const query = z.object({
  as: z.enum(['buyer', 'vendor']).optional(),
  status: z.enum(['pending_payment', 'paid', 'fulfilled', 'completed', 'expired', 'cancelled', 'disputed', 'refund_pending', 'refunded', 'paid_needs_review']).optional(),
}).strict();

export const GET = handle(async (req) => {
  const user = await getAuthUser(req);
  const sp = new URL(req.url).searchParams;
  const q = query.parse({ ...(sp.get('as') ? { as: sp.get('as') } : {}), ...(sp.get('status') ? { status: sp.get('status') } : {}) });
  return json({ items: await listOrders(user, q) });
});
