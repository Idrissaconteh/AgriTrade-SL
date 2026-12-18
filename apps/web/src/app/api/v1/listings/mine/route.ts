import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listMine } from '@/server/services/listings';

export const GET = handle(async (req) => {
  const user = await getAuthUser(req);
  const status = new URL(req.url).searchParams.get('status') ?? undefined;
  return json({ items: await listMine(user, status) });
});
