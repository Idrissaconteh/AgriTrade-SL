import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { switchRole } from '@/server/services/auth';

// A buyer who is also a vendor (or the other way round) changes which one they are using. Body: { role: 'buyer' | 'vendor' }
export const POST = handle(async (req) => {
  const user = await getAuthUser(req);
  const body = (await readJson(req)) as { role?: unknown };
  return json(await switchRole(user, body.role));
});
