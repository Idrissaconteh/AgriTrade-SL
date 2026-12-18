import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { jobStatus } from '@/server/services/jobs';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'settings.manage' });
  return json({ items: await jobStatus() });
});
