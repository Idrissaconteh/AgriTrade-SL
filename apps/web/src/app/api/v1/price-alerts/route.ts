import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { createAlert, listAlerts } from '@/server/services/prices';
import { track } from '@/server/services/usage';

export const GET = handle(async (req) => json({ items: await listAlerts(await getAuthUser(req)) }));

export const POST = handle(async (req) => {
  const user = await getAuthUser(req);
  const item = await createAlert(user, await readJson(req));
  void track({ id: user.id, role: user.activeRole }, 'price_alert_created');
  return json({ item }, { status: 201 });
});
