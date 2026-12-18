import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { addRole } from '@/server/services/auth';

// A buyer who also wants to sell (or the other way round) adds the second role. Body: { role: 'buyer' | 'vendor' }
export const POST = handle(async (req) => {
  const user = await getAuthUser(req);
  const body = (await readJson(req)) as { role?: unknown };
  return json(await addRole(user, body.role), { status: 201 });
});
