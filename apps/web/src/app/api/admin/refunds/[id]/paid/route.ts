import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { markRefundPaid } from '@/server/services/refunds';

// The admin paid the buyer by hand (Monime dashboard): record the reference.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json(await markRefundPaid(admin, (await ctx.params).id, await readJson(req), reqMeta(req)));
});
