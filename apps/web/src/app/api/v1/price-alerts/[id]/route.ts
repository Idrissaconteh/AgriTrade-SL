import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { deleteAlert } from '@/server/services/prices';

export const DELETE = handle(async (req, ctx: { params: Promise<{ id: string }> }) =>
  json(await deleteAlert(await getAuthUser(req), (await ctx.params).id)));
