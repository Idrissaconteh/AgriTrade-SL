import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listMine, unreadCount } from '@/server/services/notifications';

export const GET = handle(async (req) => {
  const user = await getAuthUser(req);
  return json({ items: await listMine(user.id), unread: await unreadCount(user.id) });
});
