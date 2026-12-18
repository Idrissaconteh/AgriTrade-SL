import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { removeCartItem, updateCartItem } from '@/server/services/cart';

type Ctx = { params: Promise<{ id: string }> };

export const PATCH = handle(async (req, ctx: Ctx) => json(await updateCartItem(await getAuthUser(req), (await ctx.params).id, await readJson(req))));

export const DELETE = handle(async (req, ctx: Ctx) => json(await removeCartItem(await getAuthUser(req), (await ctx.params).id)));
