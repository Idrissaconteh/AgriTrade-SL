import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { googleLogin } from '@/server/services/auth';

// Public: it creates the session. Limited to 30 per IP address per 10 minutes inside the service.
export const POST = handle(async (req) => json(await googleLogin(await readJson(req), reqMeta(req))));
