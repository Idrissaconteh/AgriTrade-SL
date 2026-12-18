import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { Invalid } from '@/server/lib/errors';
import { history } from '@/server/services/prices';
import { track } from '@/server/services/usage';

export const GET = handle(async (req) => {
  const user = await getOptionalAuthUser(req); // public
  const q = new URL(req.url).searchParams;
  const cropId = q.get('cropId'); const unitId = q.get('unitId');
  if (!cropId || !unitId) throw Invalid('Choose a crop and a unit.');
  const items = await history({ cropId, unitId, marketId: q.get('marketId') ?? undefined, from: q.get('from') ?? undefined, to: q.get('to') ?? undefined });
  if (user) void track({ id: user.id, role: user.activeRole }, 'price_history_viewed');
  return json({ items }, { headers: { 'cache-control': 'private, max-age=60' } });
});
