import { csrfTokenFor, sessionCookie } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { adminLogin } from '@/server/services/auth';

export const POST = handle(async (req) => {
  const r = await adminLogin(await readJson(req), reqMeta(req));
  return json(
    { user: r.user, csrfToken: csrfTokenFor(r.sessionId), mustChangePassword: r.mustChangePassword, expiresAt: r.expiresAt },
    { headers: { 'set-cookie': sessionCookie(r.sessionToken, r.expiresAt) } },
  );
});
