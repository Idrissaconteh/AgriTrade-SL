import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listMarkets } from '@/server/services/prices';

export const GET = handle(async (req) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  return json({ items: await listMarkets() }, { headers: { 'cache-control': 'private, max-age=300' } });
});
