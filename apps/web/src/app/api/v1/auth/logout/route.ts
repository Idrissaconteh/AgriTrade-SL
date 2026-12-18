import { z } from 'zod';
import { handle, json, readJson } from '@/server/lib/http';
import { logout } from '@/server/services/auth';

const body = z.object({ refreshToken: z.string().min(20).max(200) }).strict();

export const POST = handle(async (req) => {
  const { refreshToken } = body.parse(await readJson(req));
  await logout(refreshToken);
  return json({ ok: true });
});
