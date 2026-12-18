import { z } from 'zod';
import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { disputeOrder } from '@/server/services/orders';

const body = z.object({ reason: z.string().max(500) }).strict();

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const { reason } = body.parse(await readJson(req));
  return json({ order: await disputeOrder(await getAuthUser(req), (await ctx.params).id, reason) });
});
