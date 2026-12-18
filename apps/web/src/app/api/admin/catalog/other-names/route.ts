import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { otherNamesReport } from '@/server/services/otherCrops';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'catalog.manage' });
  return json({ items: await otherNamesReport() });
});
