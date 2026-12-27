// server/services/storesPublic.ts
// The store page banner for buyers: name, district, rating, Verified, Top Seller, member since, rounded sales.
import { eq } from 'drizzle-orm';
import { db } from '@/server/db';
import { locations, profiles, stores, users, vendorProfiles, vendorStats } from '@/server/db/schema';
import { NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';

/** 7 stays "7"; 52 becomes "50+"; 130 becomes "130+". Exact counts are not shown. */
export function roundedSales(n: number): string {
  return n < 10 ? String(n) : `${Math.floor(n / 10) * 10}+`;
}

export async function storeBanner(storeId: string) {
  const [row] = await db.select({ s: stores, district: locations.name, userStatus: users.status, review: vendorProfiles.reviewStatus }).from(stores)
    .innerJoin(locations, eq(locations.id, stores.districtId))
    .innerJoin(vendorProfiles, eq(vendorProfiles.profileId, stores.vendorProfileId))
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId)).innerJoin(users, eq(users.id, profiles.userId))
    .where(eq(stores.id, idSchema.parse(storeId)));
  if (!row || row.s.status !== 'active' || row.userStatus !== 'active' || row.review !== 'approved') throw NotFound('Store not found.');
  const [st] = await db.select().from(vendorStats).where(eq(vendorStats.storeId, storeId));
  return {
    id: row.s.id, name: row.s.name, description: row.s.description, address: row.s.address, district: row.district, districtId: row.s.districtId, verified: row.s.verified,
    offersPickup: row.s.offersPickup, offersDelivery: row.s.offersDelivery,
    location: row.s.locationApprovedAt && row.s.latitude !== null && row.s.longitude !== null ? {
      latitude: row.s.latitude, longitude: row.s.longitude, label: row.s.locationLabel, confidence: row.s.locationConfidence,
      precision: row.s.locationPrecision, source: row.s.locationSource,
    } : null,
    topSeller: !!st?.topSeller, memberSince: row.s.createdAt,
    rating: st?.ratingCount ? { average: Math.round(st.avgRating * 10) / 10, count: st.ratingCount } : null,
    completedSales: roundedSales(st?.completedOrders ?? 0),
  };
}
