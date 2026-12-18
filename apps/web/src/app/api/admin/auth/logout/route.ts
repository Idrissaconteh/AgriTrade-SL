import { clearSessionCookie, getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { adminLogout } from '@/server/services/auth';

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { allowPasswordChangePending: true });
  await adminLogout(admin.sessionId);
  return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } });
});
