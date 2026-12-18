import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { resendVerification } from '@/server/services/auth';

export const POST = handle(async (req) => {
  await resendVerification(await getAuthUser(req));
  return json({ ok: true });
});
