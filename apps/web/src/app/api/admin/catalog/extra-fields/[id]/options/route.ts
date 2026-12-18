import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createExtraOption } from '@/server/services/catalog';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  const { id } = await ctx.params;
  return json({ item: await createExtraOption({ admin, meta: reqMeta(req) }, id, await readJson(req)) }, { status: 201 });
});
