import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { reviewQueue } from '@/server/services/vendors';

export const GET = handle(async (req) => {
  await getAdminUser(req, { permission: 'vendors.review' });
  const status = new URL(req.url).searchParams.get('status') ?? undefined;
  return json({ items: await reviewQueue({ ...(status ? { status } : {}) }) });
});
