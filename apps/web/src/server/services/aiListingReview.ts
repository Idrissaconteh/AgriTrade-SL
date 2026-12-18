import { eq, sql } from 'drizzle-orm';
import { db } from '@/server/db';
import { crops, listings } from '@/server/db/schema';
import { NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import { reviewTextWithAi } from '@/server/lib/aiModeration';

/** Analyze only public listing text. The result is a non-persisted suggestion for an admin to review. */
export async function reviewListingText(idRaw: string) {
  const id = idSchema.parse(idRaw);
  const [listing] = await db.select({
    cropName: sql<string>`coalesce(${crops.nameEn}, ${listings.customCropName})`,
    description: listings.description,
  }).from(listings).leftJoin(crops, eq(crops.id, listings.cropId)).where(eq(listings.id, id));
  if (!listing) throw NotFound('Listing not found.');

  const text = [
    `Produce: ${listing.cropName}`,
    listing.description ? `Listing description: ${listing.description}` : '',
  ].filter(Boolean).join('\n').slice(0, 2_000);
  const result = await reviewTextWithAi(text);
  return {
    ...result,
    flagged: result.flaggedCategories.length > 0,
    disclaimer: 'This checks supported content-safety categories only, not every marketplace policy. It is a suggestion; an admin must review and decide.',
  };
}
