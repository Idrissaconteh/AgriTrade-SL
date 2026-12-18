import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { listCategories, createCategory } from '@/server/services/catalog';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'catalog.manage' });
  return json({ items: await listCategories(true) });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'catalog.manage' });
  return json({ item: await createCategory({ admin, meta: reqMeta(req) }, await readJson(req)) }, { status: 201 });
});
