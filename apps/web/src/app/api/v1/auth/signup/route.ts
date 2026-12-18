import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { signup } from '@/server/services/auth';

export const POST = handle(async (req) => {
  const result = await signup(await readJson(req), reqMeta(req));
  return json(result, { status: 201 });
});
