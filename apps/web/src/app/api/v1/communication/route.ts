import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listCommunication } from '@/server/services/communication';

export const GET = handle(async (req) => json(await listCommunication(await getAuthUser(req), new URL(req.url).searchParams.get('before'))));
