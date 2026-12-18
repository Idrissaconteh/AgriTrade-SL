import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { blockStore, unblockStore } from '@/server/services/reports';

type Ctx = { params: Promise<{ id: string }> };

export const POST = handle(async (req, ctx: Ctx) => {
  await blockStore(await getAuthUser(req), (await ctx.params).id);
  return json({ ok: true }, { status: 201 });
});

export const DELETE = handle(async (req, ctx: Ctx) => {
  await unblockStore(await getAuthUser(req), (await ctx.params).id);
  return json({ ok: true });
});
