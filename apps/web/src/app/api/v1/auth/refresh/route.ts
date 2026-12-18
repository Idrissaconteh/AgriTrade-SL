import { z } from 'zod';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { refresh } from '@/server/services/auth';

const body = z.object({ refreshToken: z.string().min(20).max(200) }).strict();

export const POST = handle(async (req) => {
  const { refreshToken } = body.parse(await readJson(req));
  return json(await refresh(refreshToken, reqMeta(req)));
});
