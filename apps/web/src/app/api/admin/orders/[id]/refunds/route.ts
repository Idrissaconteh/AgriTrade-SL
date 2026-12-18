import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { recordRefund } from '@/server/services/refunds';

// Record that the buyer is owed money back (full or part). The vendor's share leaves their balance now.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'orders.manage' });
  return json(await recordRefund(admin, (await ctx.params).id, await readJson(req), reqMeta(req)), { status: 201 });
});
