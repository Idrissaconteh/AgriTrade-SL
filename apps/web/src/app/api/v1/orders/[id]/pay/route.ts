import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { startPayment } from '@/server/services/payments';

// The buyer asks for the payment page of an unpaid order. The answer carries the Monime checkout address to open.
// Optional body { returnTo }: the phone app's own address, so the payment page can send the buyer straight back into the app.
export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAuthUser(req);
  const body = (await readJson(req).catch(() => ({}))) as { returnTo?: unknown };
  const returnTo = typeof body?.returnTo === 'string' ? body.returnTo : null;
  return json({ payment: await startPayment(user, (await ctx.params).id, returnTo) });
});
