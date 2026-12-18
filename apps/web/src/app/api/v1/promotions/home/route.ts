import { getOptionalAuthUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { homeBanners } from '@/server/services/promotions';

export const GET = handle(async (req) => {
  await getOptionalAuthUser(req); // public: a guest may browse
  return json({ items: await homeBanners() });
});
