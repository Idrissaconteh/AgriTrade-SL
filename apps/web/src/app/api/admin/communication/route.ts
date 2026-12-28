import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { listCommunication, createCommunication } from '@/server/services/communication';

export const GET = handle(async (req) => json(await listCommunication(await getAdminUser(req, { permission: 'vendors.review' }), new URL(req.url).searchParams.get('before'))));
export const POST = handle(async (req) => json(await createCommunication(await getAdminUser(req, { permission: 'vendors.review' }), await readJson(req), reqMeta(req)), { status: 201 }));
