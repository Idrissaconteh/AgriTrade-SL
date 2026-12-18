import { z } from 'zod';
import { handle, json, readJson } from '@/server/lib/http';
import { resetPassword } from '@/server/services/auth';

const body = z.object({ token: z.string().min(20).max(200), password: z.string().max(200) }).strict();

export const POST = handle(async (req) => {
  const { token, password } = body.parse(await readJson(req));
  await resetPassword(token, password);
  return json({ ok: true });
});
