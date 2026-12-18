import { z } from 'zod';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { forgotPassword } from '@/server/services/auth';

const body = z.object({ email: z.string().max(254) }).strict();

// Always the same answer, whether or not the email exists.
export const POST = handle(async (req) => {
  const { email } = body.parse(await readJson(req));
  await forgotPassword(email, reqMeta(req));
  return json({ ok: true, message: 'If that email is registered, a code has been sent.' });
});
