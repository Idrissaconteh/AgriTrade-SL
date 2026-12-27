// server/services/vendors.ts
// Admin side of vendor review: queue, approve, reject, Verified badge, NIN reveal.
// Every action writes admin_audit_log in the same transaction (RF-34).
import { desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { locations, profiles, stores, users, vendorProfiles } from '@/server/db/schema';
import { Conflict, NotFound } from '@/server/lib/errors';
import { decryptNin } from '@/server/lib/nin';
import { idSchema, reasonSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { notify } from './notifications';
import { ensureWallet } from './wallets';
import { saveStoreLocation } from './locationAssist';

export const queueQuery = z.object({
  status: z.enum(['pending_review', 'approved', 'rejected', 'incomplete']).default('pending_review'),
}).strict();

/** Review queue. The NIN is masked: only the last 3 characters are returned (RF-12). */
export async function reviewQueue(raw: unknown) {
  const { status } = queueQuery.parse(raw);
  return db.select({
    vendorProfileId: vendorProfiles.profileId,
    userId: users.id,
    displayName: profiles.displayName,
    email: users.email,
    phone: users.phone,
    ninLast3: vendorProfiles.ninLast3,
    reviewStatus: vendorProfiles.reviewStatus,
    submittedAt: vendorProfiles.submittedAt,
    rejectionReason: vendorProfiles.rejectionReason,
    storeId: stores.id,
    storeName: stores.name,
    storeStatus: stores.status,
    verified: stores.verified,
    district: locations.name,
    address: stores.address,
    latitude: stores.latitude,
    longitude: stores.longitude,
    locationLabel: stores.locationLabel,
    locationConfidence: stores.locationConfidence,
    locationPrecision: stores.locationPrecision,
    locationSource: stores.locationSource,
    locationApprovedAt: stores.locationApprovedAt,
  }).from(vendorProfiles)
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId))
    .innerJoin(users, eq(users.id, profiles.userId))
    .leftJoin(stores, eq(stores.vendorProfileId, vendorProfiles.profileId))
    .leftJoin(locations, eq(locations.id, stores.districtId))
    .where(eq(vendorProfiles.reviewStatus, status))
    .orderBy(desc(vendorProfiles.submittedAt))
    .limit(100);
}

async function loadVendor(vendorProfileId: string) {
  idSchema.parse(vendorProfileId);
  const [row] = await db.select({
    profileId: vendorProfiles.profileId, userId: profiles.userId, reviewStatus: vendorProfiles.reviewStatus,
    ninEncrypted: vendorProfiles.ninEncrypted, storeId: stores.id, storeStatus: stores.status, verified: stores.verified, locationApprovedAt: stores.locationApprovedAt,
  }).from(vendorProfiles)
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId))
    .leftJoin(stores, eq(stores.vendorProfileId, vendorProfiles.profileId))
    .where(eq(vendorProfiles.profileId, vendorProfileId));
  if (!row) throw NotFound('Vendor not found.');
  return row;
}

export async function approveVendor(admin: AdminUser, vendorProfileId: string, meta: ReqMeta) {
  const v = await loadVendor(vendorProfileId);
  if (v.reviewStatus !== 'pending_review') throw Conflict('NOT_PENDING', 'This vendor is not waiting for review.');
  await db.transaction(async (tx) => {
    await tx.update(vendorProfiles).set({ reviewStatus: 'approved', reviewedBy: admin.id, reviewedAt: now(), rejectionReason: null })
      .where(eq(vendorProfiles.profileId, v.profileId));
    if (v.storeId) await tx.update(stores).set({ status: 'active', updatedAt: now() }).where(eq(stores.id, v.storeId));
    await notify(tx, v.userId, 'vendor_approved', {});
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'vendor.approve', targetType: 'vendor', targetId: v.profileId,
      before: { reviewStatus: v.reviewStatus, storeStatus: v.storeStatus }, after: { reviewStatus: 'approved', storeStatus: 'active' },
      ip: meta.ip, userAgent: meta.userAgent,
    });
  });
  // The vendor gets their own Monime wallet. Best effort: if Monime is unreachable the `wallet-sync` job makes it a few minutes later.
  if (v.storeId) await ensureWallet(v.storeId).catch((err) => console.error('wallet: not made at approval; the job will retry', err instanceof Error ? err.message : err));
}

export async function rejectVendor(admin: AdminUser, vendorProfileId: string, reasonRaw: unknown, meta: ReqMeta) {
  const reason = reasonSchema.parse(reasonRaw);
  const v = await loadVendor(vendorProfileId);
  if (v.reviewStatus !== 'pending_review') throw Conflict('NOT_PENDING', 'This vendor is not waiting for review.');
  await db.transaction(async (tx) => {
    await tx.update(vendorProfiles).set({ reviewStatus: 'rejected', reviewedBy: admin.id, reviewedAt: now(), rejectionReason: reason })
      .where(eq(vendorProfiles.profileId, v.profileId));
    await notify(tx, v.userId, 'vendor_rejected', { reason });
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'vendor.reject', targetType: 'vendor', targetId: v.profileId, reason,
      before: { reviewStatus: v.reviewStatus }, after: { reviewStatus: 'rejected' }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/** Verified badge on the store. Only for approved vendors. */
export async function setVerified(admin: AdminUser, vendorProfileId: string, verified: boolean, meta: ReqMeta) {
  const v = await loadVendor(vendorProfileId);
  if (v.reviewStatus !== 'approved' || !v.storeId) throw Conflict('NOT_APPROVED', 'Only approved vendors can get the Verified badge.');
  await db.transaction(async (tx) => {
    await tx.update(stores).set({ verified, updatedAt: now() }).where(eq(stores.id, v.storeId!));
    await recordAudit(tx, {
      adminUserId: admin.id, action: verified ? 'store.verify' : 'store.unverify', targetType: 'store', targetId: v.storeId,
      before: { verified: v.verified }, after: { verified }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/** Publish or withdraw the precise map point. The vendor's address remains private until this is approved. */
export async function setLocationApproved(admin: AdminUser, vendorProfileId: string, approved: boolean, meta: ReqMeta) {
  const v = await loadVendor(vendorProfileId);
  if (v.reviewStatus !== 'approved' || !v.storeId) throw Conflict('NOT_APPROVED', 'Only approved vendors can have a public map point.');
  await db.transaction(async (tx) => {
    await tx.update(stores).set({ locationApprovedAt: approved ? now() : null, locationApprovedBy: approved ? admin.id : null, updatedAt: now() }).where(eq(stores.id, v.storeId!));
    await recordAudit(tx, {
      adminUserId: admin.id, action: approved ? 'store.location_publish' : 'store.location_unpublish', targetType: 'store', targetId: v.storeId,
      before: { locationApprovedAt: v.locationApprovedAt }, after: { locationApproved: approved }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

/** Re-run the OpenStreetMap geocoder for an approved vendor's store address. */
export async function refreshLocation(admin: AdminUser, vendorProfileId: string, meta: ReqMeta) {
  const v = await loadVendor(vendorProfileId);
  if (v.reviewStatus !== 'approved' || !v.storeId) throw Conflict('NOT_APPROVED', 'Only approved vendors can have a map point.');
  const [store] = await db.select({ address: stores.address, districtId: stores.districtId }).from(stores).where(eq(stores.id, v.storeId));
  if (!store?.address) throw Conflict('ADDRESS_REQUIRED', 'This store has no address to locate.');
  const [district] = await db.select({ name: locations.name }).from(locations).where(eq(locations.id, store.districtId));
  const candidate = await saveStoreLocation(v.storeId, store.address, district?.name ?? null);
  await recordAudit(db, {
    adminUserId: admin.id, action: 'store.location_refresh', targetType: 'store', targetId: v.storeId,
    after: { found: !!candidate, source: candidate?.source ?? null, precision: candidate?.precision ?? null },
    ip: meta.ip, userAgent: meta.userAgent,
  });
  return candidate;
}

/** Reveal the full NIN. Needs vendors.view_nin and a reason. The audit row records "revealed" and the reason only. */
export async function revealNin(admin: AdminUser, vendorProfileId: string, reasonRaw: unknown, meta: ReqMeta): Promise<string> {
  const reason = reasonSchema.parse(reasonRaw);
  const v = await loadVendor(vendorProfileId);
  if (!v.ninEncrypted) throw NotFound('No ID on file.');
  return db.transaction(async (tx) => {
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'vendor.nin_reveal', targetType: 'vendor', targetId: v.profileId, reason,
      after: { revealed: true }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return decryptNin(v.ninEncrypted!);
  });
}

