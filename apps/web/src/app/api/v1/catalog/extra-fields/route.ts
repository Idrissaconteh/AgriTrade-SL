import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listExtraFields } from '@/server/services/catalog';

export const GET = handle(async (req) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  return json({ items: await listExtraFields() }, { headers: { 'cache-control': 'private, max-age=300' } });
});
