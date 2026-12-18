import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { cancelOrder } from '@/server/services/orders';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ order: await cancelOrder(await getAuthUser(req), (await ctx.params).id) }));
