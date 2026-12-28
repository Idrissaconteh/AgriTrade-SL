import path from 'node:path';
import { and, asc, desc, eq, isNull, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import { communicationThreads as threads, communicationMessages as messages, communicationEvidence as evidence, profiles, stores } from '@/server/db/schema';
import type { AdminUser, AuthUser } from '@/server/auth/types';
import { requireRole } from '@/server/auth/guards';
import { assertRate, recordAttempt } from '@/server/auth/rateLimit';
import { Conflict, Forbidden, Invalid, NotFound } from '@/server/lib/errors';
import { idSchema } from '@/server/lib/schemas';
import type { ReqMeta } from '@/server/lib/http';
import { now } from '@/server/lib/time';
import { LocalDiskStorage } from '@/server/storage';
import { MAX_PHOTO_BYTES, processPhoto } from '@/server/storage/images';
import { notify } from './notifications';
import { recordAudit } from './audit';
import { complianceAdvice } from './assistant';

type Actor = AuthUser | AdminUser;
function adminActor(user: Actor): user is AdminUser {
  if (user.activeRole !== 'admin') return false;
  if (!('adminLevel' in user) || (user.adminLevel !== 'super_admin' && !user.permissions.includes('vendors.review'))) throw Forbidden();
  return true;
}
function participant(user: Actor) {
  if (!adminActor(user)) requireRole(user, 'vendor');
}

async function communicationRate(user: Actor, ai = false) {
  const kind = ai ? 'communication_assist' : 'communication_write';
  await assertRate(kind, { identifier: user.id, maxPerIdentifier: ai ? 10 : 30, windowMinutes: 10 });
  await recordAttempt(kind, { identifier: user.id });
}

export const createCommunicationInput = z.object({
  kind: z.enum(['message', 'warning', 'announcement']),
  vendorUserId: idSchema.optional(),
  subject: z.string().trim().min(1).max(160),
  body: z.string().trim().min(1).max(4000),
  reason: z.string().trim().min(1).max(2000).optional(),
  correctiveActions: z.string().trim().min(1).max(2000).optional(),
  // A human administrator supplies an already-approved policy excerpt, not an AI-generated policy.
  policyText: z.string().trim().min(1).max(4000).optional(),
  deadline: z.iso.datetime({ offset: true }).optional(),
}).strict().superRefine((v, ctx) => {
  if (v.kind === 'announcement' ? !!v.vendorUserId : !v.vendorUserId) ctx.addIssue({ code: 'custom', path: ['vendorUserId'], message: 'Choose one vendor for a private message or warning; announcements go to all vendors.' });
  if (v.kind === 'warning') {
    for (const key of ['reason', 'correctiveActions', 'policyText', 'deadline'] as const) if (!v[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Required for an official warning.' });
    if (v.deadline && new Date(v.deadline) <= now()) ctx.addIssue({ code: 'custom', path: ['deadline'], message: 'Choose a future deadline.' });
  } else if (v.reason || v.correctiveActions || v.policyText || v.deadline) {
    ctx.addIssue({ code: 'custom', message: 'Warning fields are only allowed for warnings.' });
  }
});

async function threadFor(conn: DbOrTx, user: Actor, id: string, lock = false) {
  participant(user);
  const condition = and(eq(threads.id, idSchema.parse(id)), adminActor(user) ? undefined : or(eq(threads.vendorUserId, user.id), isNull(threads.vendorUserId)));
  const query = conn.select().from(threads).where(condition);
  const [thread] = await (lock ? query.for('update') : query);
  if (!thread) throw NotFound('Communication not found.');
  return thread;
}

export async function communicationVendors(admin: AdminUser) {
  if (!adminActor(admin)) throw Forbidden();
  return db.select({ userId: profiles.userId, displayName: profiles.displayName, storeName: stores.name })
    .from(profiles).leftJoin(stores, eq(stores.vendorProfileId, profiles.id))
    .where(eq(profiles.role, 'vendor')).orderBy(asc(profiles.displayName), asc(profiles.userId));
}

export async function listCommunication(user: Actor, before?: string | null) {
  participant(user);
  // Compound cursor preserves threads created at exactly the same instant. Treat it as opaque in clients.
  let cursor: { at: Date; id: string } | undefined;
  if (before) {
    const parts = before.split('|');
    if (parts.length !== 2) throw Invalid('Invalid communication cursor.');
    cursor = { at: new Date(z.iso.datetime({ offset: true }).parse(parts[0])), id: idSchema.parse(parts[1]) };
  }
  const rows = await db.select().from(threads).where(and(
    adminActor(user) ? undefined : or(eq(threads.vendorUserId, user.id), isNull(threads.vendorUserId)),
    cursor ? or(lt(threads.createdAt, cursor.at), and(eq(threads.createdAt, cursor.at), lt(threads.id, cursor.id))) : undefined,
  )).orderBy(desc(threads.createdAt), desc(threads.id)).limit(51);
  const items = rows.slice(0, 50);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > 50 && last ? `${last.createdAt.toISOString()}|${last.id}` : null };
}

export async function communicationDetail(user: Actor, id: string) {
  const thread = await threadFor(db, user, id);
  const history = await db.select({ id: messages.id, authorRole: messages.authorRole, kind: messages.kind, body: messages.body, createdAt: messages.createdAt })
    .from(messages).where(eq(messages.threadId, thread.id)).orderBy(asc(messages.createdAt), asc(messages.id));
  const files = await db.select({ id: evidence.id, createdAt: evidence.createdAt }).from(evidence).where(eq(evidence.threadId, thread.id)).orderBy(asc(evidence.createdAt), asc(evidence.id));
  return { thread, messages: history, evidence: files };
}

async function notifyReviewers(conn: DbOrTx, threadId: string) {
  // Reuse existing administrator permissions and the same in-app/push queue. No message contents on lock screens.
  await conn.execute(sql`insert into notifications (user_id, type, payload, channel)
    select p.user_id, 'communication_message', ${JSON.stringify({ threadId })}::jsonb, 'in_app'
    from profiles p join admin_profiles a on a.profile_id = p.id join users u on u.id = p.user_id
    where p.role = 'admin' and u.status = 'active' and (a.level = 'super_admin' or 'vendors.review' = any(a.permissions))`);
}

export async function createCommunication(admin: AdminUser, raw: unknown, meta: ReqMeta) {
  if (!adminActor(admin)) throw Forbidden();
  const input = createCommunicationInput.parse(raw);
  await communicationRate(admin);
  return db.transaction(async (tx) => {
    if (input.vendorUserId) {
      const [vendor] = await tx.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.userId, input.vendorUserId), eq(profiles.role, 'vendor')));
      if (!vendor) throw NotFound('Vendor not found.');
    }
    const [thread] = await tx.insert(threads).values({
      vendorUserId: input.vendorUserId ?? null, createdBy: admin.id, kind: input.kind, subject: input.subject,
      reason: input.reason, correctiveActions: input.correctiveActions, policyText: input.policyText,
      deadline: input.deadline ? new Date(input.deadline) : null,
    }).returning();
    await tx.insert(messages).values({ threadId: thread.id, authorUserId: admin.id, authorRole: 'admin', body: input.body });
    const type = `communication_${input.kind}`;
    if (thread.vendorUserId) await notify(tx, thread.vendorUserId, type, { threadId: thread.id });
    else await tx.execute(sql`insert into notifications (user_id, type, payload, channel)
      select p.user_id, ${type}, ${JSON.stringify({ threadId: thread.id })}::jsonb, 'in_app'
      from profiles p join users u on u.id = p.user_id where p.role = 'vendor' and u.status = 'active'`);
    await recordAudit(tx, { adminUserId: admin.id, action: `communication.${input.kind}`, targetType: 'communication', targetId: thread.id,
      reason: input.reason ?? null, after: { subject: input.subject, vendorUserId: thread.vendorUserId, correctiveActions: input.correctiveActions, policyText: input.policyText, deadline: input.deadline }, ...meta });
    return { thread };
  });
}

/** Preview a warning with the existing assistant before an administrator explicitly sends it. */
export async function draftCommunication(admin: AdminUser, raw: unknown) {
  if (!adminActor(admin)) throw Forbidden();
  const input = createCommunicationInput.parse(raw);
  if (input.kind !== 'warning') throw Invalid('This preview is for a warning draft.');
  const [vendor] = await db.select({ id: profiles.id }).from(profiles).where(and(eq(profiles.userId, input.vendorUserId!), eq(profiles.role, 'vendor')));
  if (!vendor) throw NotFound('Vendor not found.');
  await communicationRate(admin, true);
  return complianceAdvice('draft_warning', { subject: input.subject, kind: input.kind, reason: input.reason!, correctiveActions: input.correctiveActions!,
    policyText: input.policyText!, deadline: new Date(input.deadline!), appealStatus: 'none', messages: [] });
}

const replyInput = z.object({ body: z.string().trim().min(1).max(4000), kind: z.enum(['message', 'appeal', 'appeal_review']).default('message'), decision: z.enum(['accepted', 'rejected']).optional() }).strict();
export async function replyCommunication(user: Actor, id: string, raw: unknown, meta: ReqMeta) {
  participant(user);
  const input = replyInput.parse(raw);
  await communicationRate(user);
  const isAdmin = adminActor(user);
  if ((input.kind === 'appeal' && isAdmin) || (input.kind === 'appeal_review' && !isAdmin)) throw Forbidden();
  if ((input.kind === 'appeal_review') !== !!input.decision) throw Invalid('Only an appeal review requires a decision.');
  return db.transaction(async (tx) => {
    const thread = await threadFor(tx, user, id, true);
    if (thread.kind === 'announcement') throw Invalid('Announcements are read-only. Contact AgriTrade support for assistance.');
    let appealStatus = thread.appealStatus;
    if (input.kind === 'appeal') {
      if (thread.kind !== 'warning') throw Invalid('Only a warning can be appealed.');
      if (thread.appealStatus === 'pending') throw Conflict('APPEAL_PENDING', 'An administrator is already reviewing your appeal.');
      appealStatus = 'pending';
    }
    if (input.kind === 'appeal_review') {
      if (thread.appealStatus !== 'pending') throw Conflict('NO_PENDING_APPEAL', 'There is no pending appeal to review.');
      appealStatus = input.decision!;
    }
    // The row lock also makes history ordering unambiguous for replies within the same millisecond.
    const sentAt = new Date(Math.max(now().getTime(), thread.updatedAt.getTime() + 1));
    await tx.insert(messages).values({ threadId: thread.id, authorUserId: user.id, authorRole: isAdmin ? 'admin' : 'vendor', kind: input.kind, body: input.body, createdAt: sentAt });
    await tx.update(threads).set({ appealStatus, updatedAt: sentAt }).where(eq(threads.id, thread.id));
    if (isAdmin) {
      await notify(tx, thread.vendorUserId!, 'communication_message', { threadId: thread.id });
      await recordAudit(tx, { adminUserId: user.id, action: `communication.${input.kind}`, targetType: 'communication', targetId: thread.id,
        reason: input.kind === 'appeal_review' ? input.body : null, after: { appealStatus }, ...meta });
    } else await notifyReviewers(tx, thread.id);
    return { ok: true };
  });
}

// The same local-disk storage implementation, in a separate private directory. Public /photos cannot access it.
function privateStorage() { return new LocalDiskStorage(path.join(process.env.STORAGE_DIR ?? path.resolve(process.cwd(), '.storage'), 'communication-private')); }

export async function addCommunicationEvidence(admin: AdminUser, id: string, file: Blob, meta: ReqMeta) {
  if (!adminActor(admin)) throw Forbidden();
  await threadFor(db, admin, id);
  await communicationRate(admin);
  if (file.size > MAX_PHOTO_BYTES) throw Invalid('Evidence must be a JPEG, PNG or WebP image of at most 2 MB.');
  const photo = await processPhoto(Buffer.from(await file.arrayBuffer()));
  const storage = privateStorage();
  await storage.put(photo.key, photo.main);
  try {
    return await db.transaction(async (tx) => {
      const thread = await threadFor(tx, admin, id, true);
      const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(evidence).where(eq(evidence.threadId, id));
      if (count.n >= 5) throw Invalid('A communication can have up to five evidence images.');
      await tx.insert(evidence).values({ threadId: id, storageKey: photo.key });
      await tx.update(threads).set({ updatedAt: new Date(Math.max(now().getTime(), thread.updatedAt.getTime() + 1)) }).where(eq(threads.id, id));
      if (thread.vendorUserId) await notify(tx, thread.vendorUserId, 'communication_message', { threadId: id });
      await recordAudit(tx, { adminUserId: admin.id, action: 'communication.evidence', targetType: 'communication', targetId: id, ...meta });
      return { ok: true };
    });
  } catch (error) {
    await storage.delete(photo.key).catch(() => {});
    throw error;
  }
}

export async function readCommunicationEvidence(user: Actor, id: string, evidenceId: string) {
  await threadFor(db, user, id);
  const [row] = await db.select().from(evidence).where(and(eq(evidence.threadId, id), eq(evidence.id, idSchema.parse(evidenceId))));
  const file = row ? await privateStorage().get(row.storageKey) : null;
  if (!file) throw NotFound('Evidence not found.');
  return new Response(new Uint8Array(file.data), { headers: { 'content-type': file.contentType, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff' } });
}

export async function assistCommunication(user: Actor, id: string, raw: unknown) {
  const { task } = z.object({ task: z.enum(['draft_warning', 'suggest_reply', 'summarize', 'explain', 'troubleshoot']) }).strict().parse(raw);
  const isAdmin = adminActor(user);
  if (isAdmin ? !['draft_warning', 'suggest_reply', 'summarize'].includes(task) : !['explain', 'troubleshoot'].includes(task)) throw Forbidden();
  const detail = await communicationDetail(user, id);
  await communicationRate(user, true);
  return complianceAdvice(task, { ...detail.thread, messages: detail.messages.slice(-20).map(({ authorRole, kind, body }) => ({ authorRole, kind, body })) });
}
