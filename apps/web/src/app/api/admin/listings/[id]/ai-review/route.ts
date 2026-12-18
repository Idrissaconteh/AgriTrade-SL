import { getAdminUser } from '@/server/auth/guards';
import { handle, json } from '@/server/lib/http';
import { reviewListingText } from '@/server/services/aiListingReview';

export const POST = handle(async (req, ctx: { params: Promise<{ id: string }> }) => {
  await getAdminUser(req, { permission: 'listings.moderate' });
  return json({ review: await reviewListingText((await ctx.params).id) });
});
