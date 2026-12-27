import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { assistantChat } from '@/server/services/assistant';

export const POST = handle(async (req) => json(await assistantChat(await getAuthUser(req), await readJson(req))));
