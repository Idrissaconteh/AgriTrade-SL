import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createMarket, listMarkets } from '@/server/services/prices';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'prices.manage' });
  return json({ items: await listMarkets() });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'prices.manage' });
  return json({ item: await createMarket(admin, await readJson(req), reqMeta(req)) }, { status: 201 });
});
