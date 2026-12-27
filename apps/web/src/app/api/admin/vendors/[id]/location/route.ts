import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { refreshLocation, setLocationApproved } from '@/server/services/vendors';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.review' });
  const body = await readJson(req) as { approved?: unknown; refresh?: unknown };
  const id = (await ctx.params).id;
  const meta = reqMeta(req);
  const candidate = body.refresh === true ? await refreshLocation(admin, id, meta) : undefined;
  if (body.approved !== undefined) await setLocationApproved(admin, id, body.approved === true, meta);
  return json({ ok: true, candidate: candidate ?? null });
});
