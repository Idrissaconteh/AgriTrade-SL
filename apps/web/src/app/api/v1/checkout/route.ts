import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { checkout } from '@/server/services/orders';

// One request per vendor in the cart. Send an Idempotency-Key header: the same key always returns the same order.
export const POST = handle(async (req) => {
  const order = await checkout(await getAuthUser(req), await readJson(req), req.headers.get('idempotency-key'));
  return json({ order }, { status: 201 });
});
