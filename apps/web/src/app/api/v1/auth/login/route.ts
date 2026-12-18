import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { login } from '@/server/services/auth';

export const POST = handle(async (req) => json(await login(await readJson(req), reqMeta(req))));
