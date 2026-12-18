import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { priceOptions } from '@/server/services/prices';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'prices.manage' });
  return json(await priceOptions());
});
