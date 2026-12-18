import { z } from 'zod';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { verifyEmail } from '@/server/services/auth';

const body = z.object({ token: z.string().min(20).max(200) }).strict();

export const POST = handle(async (req) => {
  const { token } = body.parse(await readJson(req));
  await verifyEmail(token, reqMeta(req));
  return json({ ok: true });
});
