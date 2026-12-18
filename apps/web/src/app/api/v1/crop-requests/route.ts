import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { listMyCropRequests, submitCropRequest } from '@/server/services/cropRequests';

export const GET = handle(async (req) => json({ items: await listMyCropRequests(await getAuthUser(req)) }));

export const POST = handle(async (req) => json({ request: await submitCropRequest(await getAuthUser(req), await readJson(req)) }, { status: 201 }));
