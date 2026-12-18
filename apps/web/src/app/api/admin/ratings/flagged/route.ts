import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { flaggedStores } from '@/server/services/ratings';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'ratings.moderate' });
  return json({ items: await flaggedStores() });
});
