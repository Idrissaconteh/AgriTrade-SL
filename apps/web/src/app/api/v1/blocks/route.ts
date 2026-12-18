import { getAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { listBlocks } from '@/server/services/reports';

export const GET = handle(async (req) => json({ items: await listBlocks(await getAuthUser(req)) }));
