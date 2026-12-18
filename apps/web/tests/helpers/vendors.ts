import { eq } from 'drizzle-orm';
import { db } from './db';
import { createUser } from './factories';
import { cropCategories, crops, locations, stores, units, vendorProfiles, cropUnits } from '@/server/db/schema';
import { loadAuthUser } from '@/server/services/auth';
import { vendorOnboarding } from '@/server/services/onboarding';
import type { AuthUser } from '@/server/auth/types';

export async function districtId(name = 'Kambia') {
  const [d] = await db.select().from(locations).where(eq(locations.name, name));
  return d.id;
}

/** A vendor who finished onboarding. With approved = true the store is already live. */
export async function makeVendor(opts: { approved?: boolean; onboard?: boolean } = {}) {
  const u = await createUser({ role: 'vendor', emailVerified: true, displayName: 'Vendor Vee' });
  const user = (await loadAuthUser(u.userId, 'vendor')) as AuthUser;
  if (opts.onboard === false) return { ...u, user, storeId: null as string | null };
  await vendorOnboarding(user, {
    nin: `NIN${Math.random().toString(36).slice(2, 10).toUpperCase()}`, consent: true,
    store: { name: 'Vee Farm', districtId: await districtId() },
  });
  const [s] = await db.select().from(stores).where(eq(stores.vendorProfileId, u.profileId));
  if (opts.approved !== false) {
    await db.update(stores).set({ status: 'active' }).where(eq(stores.id, s.id));
    await db.update(vendorProfiles).set({ reviewStatus: 'approved' }).where(eq(vendorProfiles.profileId, u.profileId));
  }
  return { ...u, user, storeId: s.id as string | null };
}

export async function cropByName(name: string) {
  const [c] = await db.select().from(crops).where(eq(crops.nameEn, name));
  return c;
}

export async function unitByCode(code: string) {
  const [u] = await db.select().from(units).where(eq(units.code, code));
  return u;
}

export async function allowedUnitCodes(cropId: string) {
  const rows = await db.select({ code: units.code }).from(cropUnits).innerJoin(units, eq(units.id, cropUnits.unitId)).where(eq(cropUnits.cropId, cropId));
  return rows.map((r) => r.code);
}

export async function otherCategory() {
  const [c] = await db.select().from(cropCategories).where(eq(cropCategories.key, 'other'));
  return c;
}

import { profiles } from '@/server/db/schema';
import { createListing, publishListing } from '@/server/services/listings';

/** A buyer with a home district (default Kambia). */
export async function makeBuyer(district = 'Kambia') {
  const u = await createUser({ role: 'buyer', displayName: 'Buyer Bee' });
  await db.update(profiles).set({ districtId: await districtId(district), onboardingStatus: 'complete' }).where(eq(profiles.id, u.profileId));
  const user = (await loadAuthUser(u.userId, 'buyer')) as AuthUser;
  return { ...u, user };
}

/** A published listing for a vendor. Defaults: Tomato, 10 bags at SLE 500. */
export async function liveListing(
  v: { user: AuthUser },
  o: { crop?: string; unit?: string; price?: number; qty?: number; daysAgo?: number; district?: string; publish?: boolean; extraUnits?: Array<{ unit: string; price: number; qty: number }> } = {},
) {
  const crop = await cropByName(o.crop ?? 'Tomato');
  const unit = await unitByCode(o.unit ?? 'bag');
  const options = [{ unitId: unit.id, priceMinor: o.price ?? 50000, quantity: o.qty ?? 10 }];
  for (const e of o.extraUnits ?? []) options.push({ unitId: (await unitByCode(e.unit)).id, priceMinor: e.price, quantity: e.qty });
  const l = await createListing(v.user, {
    cropId: crop.id, harvestedDaysAgo: o.daysAgo ?? 0, options, ...(o.district ? { districtId: await districtId(o.district) } : {}),
  });
  return o.publish === false ? l : publishListing(v.user, l.id);
}
