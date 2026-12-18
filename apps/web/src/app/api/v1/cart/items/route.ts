import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { addToCart } from '@/server/services/cart';

export const POST = handle(async (req) => json(await addToCart(await getAuthUser(req), await readJson(req)), { status: 201 }));
