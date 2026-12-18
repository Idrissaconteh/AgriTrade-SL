import { csrfTokenFor, getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';

export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { allowPasswordChangePending: true });
  return json({ user: admin, csrfToken: csrfTokenFor(admin.sessionId) });
});
