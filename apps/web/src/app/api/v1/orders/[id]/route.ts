import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { orderView } from '@/server/services/orders';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ order: await orderView(await getAuthUser(req), (await ctx.params).id) }));
