import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { refreshPayment } from '@/server/services/payments';

// The buyer is back from the payment page: the server asks Monime and answers with the order. "I paid" is never trusted.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json(await refreshPayment(await getAuthUser(req), (await ctx.params).id)));
