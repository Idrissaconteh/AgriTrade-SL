import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { mapOtherName } from '@/server/services/otherCrops';

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  return json(await mapOtherName(admin, await readJson(req), reqMeta(req)));
});
