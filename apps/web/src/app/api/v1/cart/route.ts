import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { getCart } from '@/server/services/cart';

export const GET = handle(async (req) => json(await getCart(await getAuthUser(req))));
