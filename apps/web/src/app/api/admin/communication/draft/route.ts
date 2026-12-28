import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { draftCommunication } from '@/server/services/communication';

export const POST = handle(async (req) => json(await draftCommunication(await getAdminUser(req, { permission: 'vendors.review' }), await readJson(req))));
