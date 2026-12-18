import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createPlatformCode, listAllCodes } from '@/server/services/discounts';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'promos.manage' });
  return json({ items: await listAllCodes() });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'promos.manage' });
  return json({ item: await createPlatformCode(admin, await readJson(req), reqMeta(req)) }, { status: 201 });
});
