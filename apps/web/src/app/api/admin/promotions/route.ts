import { getAdminUser } from '@/server/auth/guards';
import { handle, json, readJson, reqMeta } from '@/server/lib/http';
import { createPromotion, listPromotions } from '@/server/services/promotions';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'promos.manage' });
  return json({ items: await listPromotions(new URL(req.url).searchParams.get('status') ?? undefined) });
});

export const POST = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'promos.manage' });
  return json({ item: await createPromotion(admin, await readJson(req), reqMeta(req)) }, { status: 201 });
});
