import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { communicationDetail } from '@/server/services/communication';

export const GET = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  const user = await getAdminUser(req, { permission: 'vendors.review' });
  return json(await communicationDetail(user, (await ctx.params).id));
});
