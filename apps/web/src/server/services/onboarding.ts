// server/services/onboarding.ts
// Buyer onboarding (district, interests) and vendor onboarding (NIN, store, then admin approval).
// Nothing of a vendor is public until an admin approves (content/auth-and-onboarding).
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { cropCategories, locations, profiles, stores, vendorProfiles } from '@/server/db/schema';
import { AppError, Conflict, Forbidden, Invalid, isUniqueViolation } from '@/server/lib/errors';
import { encryptNin, hashNin, ninLast3, assertValidNin } from '@/server/lib/nin';
import { idSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AuthUser } from '@/server/auth/types';
import { saveStoreLocation } from './locationAssist';

export const buyerOnboardingInput = z.object({
  districtId: idSchema,
  interestCategoryIds: z.array(idSchema).max(10).optional(),
  buyerType: z.enum(['trader', 'wholesaler', 'processor', 'institution', 'individual']).optional(),
  businessName: z.string().trim().min(2).max(120).optional(),
}).strict();

export const vendorOnboardingInput = z.object({
  nin: z.string().trim().min(3).max(60),
  consent: z.literal(true, { error: 'Please agree to the ID check' }),
  store: z.object({
    name: z.string().trim().min(2).max(80),
    description: z.string().trim().max(500).optional(),
    districtId: idSchema,
    address: z.string().trim().min(5).max(250),
  }).strict(),
}).strict();

async function assertDistrict(districtId: string) {
  const [d] = await db.select({ id: locations.id }).from(locations).where(and(eq(locations.id, districtId), eq(locations.type, 'district')));
  if (!d) throw Invalid('Choose a district from the list.');
}

async function activeProfile(user: AuthUser) {
  const [p] = await db.select().from(profiles).where(and(eq(profiles.userId, user.id), eq(profiles.role, user.activeRole)));
  if (!p) throw Forbidden('No profile for this role.');
  return p;
}

export async function buyerOnboarding(user: AuthUser, raw: unknown) {
  if (user.activeRole !== 'buyer') throw Forbidden('Only buyers use this step.');
  const input = buyerOnboardingInput.parse(raw);
  await assertDistrict(input.districtId);
  if (input.interestCategoryIds?.length) {
    const found = await db.select({ id: cropCategories.id }).from(cropCategories).where(inArray(cropCategories.id, input.interestCategoryIds));
    if (found.length !== new Set(input.interestCategoryIds).size) throw Invalid('One of the interests is not valid.');
  }
  const p = await activeProfile(user);
  await db.update(profiles).set({
    districtId: input.districtId, interestCategoryIds: input.interestCategoryIds ?? null,
    buyerType: input.buyerType ?? null, businessName: input.businessName ?? null,
    onboardingStatus: 'complete', updatedAt: now(),
  }).where(eq(profiles.id, p.id));
  return onboardingStatus(user);
}

const NIN_REFUSED = () => Conflict('NIN_NOT_ALLOWED', 'This ID cannot be used. Please contact support.');

export async function vendorOnboarding(user: AuthUser, raw: unknown) {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors use this step.');
  const input = vendorOnboardingInput.parse(raw);
  // Vendors with an email must confirm it first. Vendors without an email rely on the admin review (Q28).
  if (user.email && !user.emailVerified) throw new AppError('EMAIL_NOT_VERIFIED', 403, 'Please confirm your email first.');
  await assertDistrict(input.store.districtId);
  const nin = await assertValidNin(input.nin);
  const ninHash = hashNin(nin);
  const profile = await activeProfile(user);

  const [existing] = await db.select().from(vendorProfiles).where(eq(vendorProfiles.profileId, profile.id));
  if (existing && (existing.reviewStatus === 'pending_review' || existing.reviewStatus === 'approved')) {
    throw Conflict('ALREADY_SUBMITTED', 'Your details are already with us.');
  }
  const [owner] = await db.select({ profileId: vendorProfiles.profileId }).from(vendorProfiles).where(eq(vendorProfiles.ninHash, ninHash));
  if (owner && owner.profileId !== profile.id) throw NIN_REFUSED(); // duplicate NIN (RF-10), also blocks blocked users coming back (RF-17)

  try {
    await db.transaction(async (tx) => {
      const values = {
        ninEncrypted: encryptNin(nin), ninHash, ninLast3: ninLast3(nin), ninConsentAt: now(),
        reviewStatus: 'pending_review' as const, submittedAt: now(), rejectionReason: null, reviewedBy: null, reviewedAt: null,
      };
      await tx.insert(vendorProfiles).values({ profileId: profile.id, ...values })
        .onConflictDoUpdate({ target: vendorProfiles.profileId, set: values });
      await tx.insert(stores).values({
        vendorProfileId: profile.id, name: input.store.name, description: input.store.description ?? null,
        districtId: input.store.districtId, address: input.store.address, status: 'hidden',
      }).onConflictDoUpdate({
        target: stores.vendorProfileId,
        set: { name: input.store.name, description: input.store.description ?? null, districtId: input.store.districtId, address: input.store.address, updatedAt: now() },
      });
      await tx.update(profiles).set({ districtId: input.store.districtId, onboardingStatus: 'complete', updatedAt: now() }).where(eq(profiles.id, profile.id));
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw NIN_REFUSED();
    throw err;
  }
  const [store] = await db.select({ id: stores.id }).from(stores).where(eq(stores.vendorProfileId, profile.id));
  const [district] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, input.store.districtId));
  if (store) await saveStoreLocation(store.id, input.store.address, district?.name ?? null);
  return onboardingStatus(user);
}

/** What the app needs to decide which screen to show. Never includes the NIN. */
export async function onboardingStatus(user: AuthUser) {
  const p = await activeProfile(user);
  const base = { role: user.activeRole, onboardingStatus: p.onboardingStatus, emailVerified: user.emailVerified };
  if (user.activeRole !== 'vendor') return { ...base, reviewStatus: null, rejectionReason: null, store: null };
  const [v] = await db.select({ reviewStatus: vendorProfiles.reviewStatus, rejectionReason: vendorProfiles.rejectionReason })
    .from(vendorProfiles).where(eq(vendorProfiles.profileId, p.id));
  const [s] = await db.select({ id: stores.id, name: stores.name, status: stores.status, verified: stores.verified, address: stores.address, latitude: stores.latitude, longitude: stores.longitude, locationLabel: stores.locationLabel, locationConfidence: stores.locationConfidence, locationPrecision: stores.locationPrecision }).from(stores).where(eq(stores.vendorProfileId, p.id));
  return { ...base, reviewStatus: v?.reviewStatus ?? 'incomplete', rejectionReason: v?.rejectionReason ?? null, store: s ?? null };
}

