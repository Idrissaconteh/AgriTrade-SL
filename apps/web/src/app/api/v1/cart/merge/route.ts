import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { mergeCart } from '@/server/services/cart';

// After sign in or sign up: add the guest's phone cart to the account cart. Body: { items: [{ optionId, quantity }] } (at most 30).
// Returns the account cart plus skipped: the items that could not be added, each with a code and a message.
export const POST = handle(async (req) => json(await mergeCart(await getAuthUser(req), await readJson(req))));
