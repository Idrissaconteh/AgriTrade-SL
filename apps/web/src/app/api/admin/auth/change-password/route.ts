import { z } from 'zod';
import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { changePassword } from '@/server/services/auth';

const body = z.object({ currentPassword: z.string().max(200), newPassword: z.string().max(200) }).strict();

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { allowPasswordChangePending: true });
  const { currentPassword, newPassword } = body.parse(await readJson(req));
  await changePassword(admin.id, currentPassword, newPassword, admin.sessionId); // keeps this session, ends the others
  return json({ ok: true });
});
