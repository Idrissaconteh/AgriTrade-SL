import { getAdminUser } from '@/server/auth/guards';
import { aiModerationEnabled } from '@/server/lib/aiModeration';
import { handle, json } from '@/server/lib/http';
import { listListingsAdmin } from '@/server/services/listingModeration';

export const GET = handle(async (req) => {
  const admin = await getAdminUser(req, { permission: 'listings.moderate' });
  return json({
    ...await listListingsAdmin(admin, Object.fromEntries(new URL(req.url).searchParams)),
    aiReviewEnabled: aiModerationEnabled(),
  });
});
