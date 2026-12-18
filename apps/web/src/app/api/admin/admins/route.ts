import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createAdmin, listAdmins } from '@/server/services/admins';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'admins.manage' });
  return json({ items: await listAdmins() });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'admins.manage' });
  return json(await createAdmin(admin, await readJson(req), reqMeta(req)), { status: 201 });
});
