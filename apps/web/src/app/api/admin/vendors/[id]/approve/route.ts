import { getAdminUser } from '@/server/auth/guards';
import { handle, json, reqMeta } from '@/server/lib/http';
import { approveVendor } from '@/server/services/vendors';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const admin = await getAdminUser(req, { permission: 'vendors.review' });
  await approveVendor(admin, (await ctx.params).id, reqMeta(req));
  return json({ ok: true });
});
