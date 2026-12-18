import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createUnit, listUnits } from '@/server/services/catalog';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'catalog.manage' });
  return json({ items: await listUnits() });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  return json({ item: await createUnit({ admin, meta: reqMeta(req) }, await readJson(req)) }, { status: 201 });
});
