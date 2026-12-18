import { z } from 'zod';
import { getAuthUser } from '@/server/auth/guards';
import { Conflict } from '@/server/lib/errors';
import { handle, json, readJson } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { getCart } from '@/server/services/cart';
import { validateCode } from '@/server/services/discounts';

const body = z.object({ storeId: idSchema, code: z.string().max(30) }).strict();

// Preview only. The real check, and the use count, happen at checkout.
export const POST = handle(async (req) => {
  const user = await getAuthUser(req);
  const { storeId, code } = body.parse(await readJson(req));
  const group = (await getCart(user)).groups.find((g) => g.store.id === storeId);
  if (!group) throw Conflict('CART_EMPTY', 'There is nothing in your cart for this store.');
  const v = await validateCode(user.id, storeId, group.subtotalMinor, code);
  return json({ discountMinor: v.amountMinor, totalMinor: group.subtotalMinor - v.amountMinor, fundedBy: v.code.fundedBy });
});
