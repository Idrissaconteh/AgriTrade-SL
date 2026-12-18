import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { confirmReceived } from '@/server/services/orders';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json({ order: await confirmReceived(await getAuthUser(req), (await ctx.params).id) }));
