import { z } from 'zod';
import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { idSchema } from '@/server/lib/schemas';
import { markRead } from '@/server/services/notifications';

const body = z.object({ ids: z.array(idSchema).max(100).optional() }).strict();

export const POST = handle(async (req) => {
  const user = await getAuthUser(req);
  const { ids } = body.parse(await readJson(req));
  await markRead(user.id, ids);
  return json({ ok: true });
});
