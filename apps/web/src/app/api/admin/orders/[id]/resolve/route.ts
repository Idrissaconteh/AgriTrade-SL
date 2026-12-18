import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { resolveOrder } from '@/server/services/orderAdmin';

// Body: { decision: 'finish' | 'refund', reason, amountMinor? }
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json({ order: await resolveOrder(admin, (await ctx.params).id, await readJson(req), reqMeta(req)) });
});
