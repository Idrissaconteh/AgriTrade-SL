import { getAuthUser } from '@/server/auth/guards';
import { handle, json, readJson } from '@/server/lib/http';
import { createStoreCode, listStoreCodes } from '@/server/services/discounts';

export const GET = handle(async (req) => json({ items: await listStoreCodes(await getAuthUser(req)) }));

export const POST = handle(async (req) => json({ item: await createStoreCode(await getAuthUser(req), await readJson(req)) }, { status: 201 }));
