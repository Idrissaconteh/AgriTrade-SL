import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { orderDetailAdmin } from '@/server/services/orderAdmin';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json({ order: await orderDetailAdmin(admin, (await ctx.params).id) });
});
