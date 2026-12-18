// server/services/cropRequests.ts
// "Request a crop": a vendor asks for a crop that is not in the catalog; an admin approves, rejects or marks a duplicate.
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/server/db';
import { cropCategories, cropRequests, crops, profiles, vendorProfiles } from '@/server/db/schema';
import { Conflict, Forbidden, NotFound } from '@/server/lib/errors';
import { idSchema, reasonSchema } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { createCrop, cropInput } from './catalog';
import { notify } from './notifications';

export const MAX_OPEN_REQUESTS = 5;

export const cropRequestInput = z.object({
  name: z.string().trim().min(2).max(80),
  categoryGuessId: idSchema.optional(),
  note: z.string().trim().max(500).optional(),
}).strict();

export const approveInput = cropInput.omit({ nameEn: true, categoryId: true }).extend({
  nameEn: z.string().trim().min(2).max(80).optional(), // admin may fix the spelling
  categoryId: idSchema.optional(),                       // defaults to the vendor's guess
}).strict();

async function vendorProfileOf(user: AuthUser): Promise<string> {
  if (user.activeRole !== 'vendor') throw Forbidden('Only vendors can request a crop.');
  const [row] = await db.select({ id: vendorProfiles.profileId }).from(vendorProfiles)
    .innerJoin(profiles, eq(profiles.id, vendorProfiles.profileId))
    .where(and(eq(profiles.userId, user.id), eq(profiles.role, 'vendor')));
  if (!row) throw Forbidden('Finish vendor sign up first.');
  return row.id;
}

export async function submitCropRequest(user: AuthUser, raw: unknown) {
  const input = cropRequestInput.parse(raw);
  const vendorProfileId = await vendorProfileOf(user);
  if (input.categoryGuessId) {
    const [c] = await db.select({ id: cropCategories.id }).from(cropCategories).where(eq(cropCategories.id, input.categoryGuessId));
    if (!c) throw Conflict('INVALID_CATEGORY', 'Choose a category from the list.');
  }
  const lower = input.name.toLowerCase();
  const [exists] = await db.select({ id: crops.id }).from(crops).where(sql`lower(${crops.nameEn}) = ${lower}`);
  if (exists) throw Conflict('CROP_EXISTS', 'This crop is already in the list.');
  const [pending] = await db.select({ id: cropRequests.id }).from(cropRequests)
    .where(and(eq(cropRequests.status, 'pending'), sql`lower(${cropRequests.name}) = ${lower}`));
  if (pending) throw Conflict('REQUEST_EXISTS', 'Someone has already asked for this crop.');
  const [open] = await db.select({ n: sql<number>`count(*)::int` }).from(cropRequests)
    .where(and(eq(cropRequests.vendorProfileId, vendorProfileId), eq(cropRequests.status, 'pending')));
  if (open.n >= MAX_OPEN_REQUESTS) throw Conflict('TOO_MANY_REQUESTS', `You can have ${MAX_OPEN_REQUESTS} open requests at a time.`);
  const [row] = await db.insert(cropRequests).values({
    vendorProfileId, name: input.name, categoryGuessId: input.categoryGuessId ?? null, note: input.note ?? null,
  }).returning();
  return row;
}

export async function listMyCropRequests(user: AuthUser) {
  const vendorProfileId = await vendorProfileOf(user);
  return db.select().from(cropRequests).where(eq(cropRequests.vendorProfileId, vendorProfileId)).orderBy(desc(cropRequests.createdAt)).limit(50);
}

export async function listCropRequests(status: 'pending' | 'approved' | 'rejected' | 'duplicate' = 'pending') {
  return db.select({
    id: cropRequests.id, name: cropRequests.name, categoryGuessId: cropRequests.categoryGuessId, note: cropRequests.note,
    status: cropRequests.status, createdAt: cropRequests.createdAt, decisionNote: cropRequests.decisionNote,
    vendorName: profiles.displayName,
  }).from(cropRequests)
    .innerJoin(profiles, eq(profiles.id, cropRequests.vendorProfileId))
    .where(eq(cropRequests.status, status)).orderBy(asc(cropRequests.createdAt)).limit(100);
}

async function loadPending(id: string) {
  const [r] = await db.select({ req: cropRequests, userId: profiles.userId }).from(cropRequests)
    .innerJoin(profiles, eq(profiles.id, cropRequests.vendorProfileId))
    .where(eq(cropRequests.id, idSchema.parse(id)));
  if (!r) throw NotFound('Request not found.');
  if (r.req.status !== 'pending') throw Conflict('NOT_PENDING', 'This request was already decided.');
  return r;
}

/** Approve: creates the crop (with units, shelf life, price range), notifies the vendor, audits. */
export async function approveCropRequest(admin: AdminUser, id: string, raw: unknown, meta: ReqMeta) {
  const input = approveInput.parse(raw);
  const { req, userId } = await loadPending(id);
  const categoryId = input.categoryId ?? req.categoryGuessId;
  if (!categoryId) throw Conflict('CATEGORY_NEEDED', 'Choose a category for the new crop.');
  return db.transaction(async (tx) => {
    const crop = await createCrop({ admin, meta }, { ...input, nameEn: input.nameEn ?? req.name, categoryId }, tx);
    await tx.update(cropRequests).set({ status: 'approved', adminUserId: admin.id, createdCropId: crop.id, decidedAt: now() }).where(eq(cropRequests.id, req.id));
    await notify(tx, userId, 'crop_request_approved', { requestId: req.id, cropId: crop.id, name: crop.nameEn });
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'crop_request.approve', targetType: 'crop_request', targetId: req.id,
      before: { status: 'pending', name: req.name }, after: { status: 'approved', cropId: crop.id }, ip: meta.ip, userAgent: meta.userAgent,
    });
    return crop;
  });
}

export async function rejectCropRequest(admin: AdminUser, id: string, reasonRaw: unknown, meta: ReqMeta) {
  const reason = reasonSchema.parse(reasonRaw);
  const { req, userId } = await loadPending(id);
  await db.transaction(async (tx) => {
    await tx.update(cropRequests).set({ status: 'rejected', adminUserId: admin.id, decisionNote: reason, decidedAt: now() }).where(eq(cropRequests.id, req.id));
    await notify(tx, userId, 'crop_request_rejected', { requestId: req.id, name: req.name, reason });
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'crop_request.reject', targetType: 'crop_request', targetId: req.id, reason,
      before: { status: 'pending' }, after: { status: 'rejected' }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}

export async function markCropRequestDuplicate(admin: AdminUser, id: string, raw: unknown, meta: ReqMeta) {
  const input = z.object({ duplicateOfCropId: idSchema, note: z.string().trim().max(300).optional() }).strict().parse(raw);
  const { req, userId } = await loadPending(id);
  const [crop] = await db.select({ id: crops.id, name: crops.nameEn }).from(crops).where(eq(crops.id, input.duplicateOfCropId));
  if (!crop) throw NotFound('Crop not found.');
  await db.transaction(async (tx) => {
    await tx.update(cropRequests).set({
      status: 'duplicate', adminUserId: admin.id, duplicateOfCropId: crop.id, decisionNote: input.note ?? null, decidedAt: now(),
    }).where(eq(cropRequests.id, req.id));
    await notify(tx, userId, 'crop_request_duplicate', { requestId: req.id, name: req.name, existingCropId: crop.id, existingName: crop.name });
    await recordAudit(tx, {
      adminUserId: admin.id, action: 'crop_request.duplicate', targetType: 'crop_request', targetId: req.id,
      before: { status: 'pending' }, after: { status: 'duplicate', duplicateOfCropId: crop.id }, ip: meta.ip, userAgent: meta.userAgent,
    });
  });
}
