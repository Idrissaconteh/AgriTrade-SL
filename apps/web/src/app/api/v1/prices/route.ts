import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { board } from '@/server/services/prices';
import { track } from '@/server/services/usage';

export const GET = handle(async (req) => {
  const user = await getOptionalAuthUser(req); // public: a guest may read the Price Board
  const q = new URL(req.url).searchParams;
  const items = await board({ cropId: q.get('cropId') ?? undefined, marketId: q.get('marketId') ?? undefined, districtId: q.get('districtId') ?? undefined });
  if (user) void track({ id: user.id, role: user.activeRole }, 'price_viewed', { cropFilter: !!q.get('cropId') });
  return json({ items }, { headers: { 'cache-control': 'private, max-age=60' } });
});
