import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { usageSummary } from '@/server/services/usage';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'data.export' });
  return json({ items: await usageSummary() });
});
