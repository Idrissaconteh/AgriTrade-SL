import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listSettings } from '@/server/services/settings';

// Every system setting with its limits, default, current value and who last changed it.
export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'settings.manage' });
  return json({ items: await listSettings() });
});
