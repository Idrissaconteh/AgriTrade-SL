import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import { db, resetAndSeed } from './helpers/db';
import { adminSession, bearer, createAdminUser, createUser, meta } from './helpers/factories';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser, login } from '@/server/services/auth';
import { assistantChat } from '@/server/services/assistant';
import { addCommunicationEvidence, assistCommunication, communicationDetail, createCommunication, draftCommunication, listCommunication, readCommunicationEvidence, replyCommunication } from '@/server/services/communication';
import { adminAuditLog, communicationEvidence, communicationThreads, notifications, users } from '@/server/db/schema';
import * as audit from '@/server/services/audit';
import * as adminRoute from '@/app/api/admin/communication/route';
import * as mobileRoute from '@/app/api/v1/communication/[id]/route';
import * as mobileReplyRoute from '@/app/api/v1/communication/[id]/messages/route';
import * as evidenceUploadRoute from '@/app/api/admin/communication/[id]/evidence/route';
import * as photoRoute from '@/app/api/v1/photos/[name]/route';

let storageDir: string;
beforeAll(async () => { storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'agritrade-communication-test-')); });
afterAll(async () => { await fs.rm(storageDir, { recursive: true, force: true }); });
beforeEach(async () => { await resetAndSeed(); vi.stubEnv('AI_ASSISTANT_MODE', 'local'); vi.stubEnv('STORAGE_DIR', storageDir); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function fixture() {
  const a = await createAdminUser({ permissions: ['vendors.review'] });
  const session = await adminSession(a);
  const admin = await getAdminUser(session.request('GET'));
  const v = await createUser({ role: 'vendor' });
  const vendor = (await loadAuthUser(v.userId, 'vendor'))!;
  const other = await createUser({ role: 'vendor' });
  const otherVendor = (await loadAuthUser(other.userId, 'vendor'))!;
  return { a, session, admin, v, vendor, otherVendor };
}
const warning = (vendorUserId: string) => ({ kind: 'warning', vendorUserId, subject: 'Please review the listing description', body: 'Please review the recorded issue and reply.',
  reason: 'The description needs review.', correctiveActions: 'Clarify the description.', policyText: 'Approved test policy excerpt: describe produce accurately.', deadline: new Date(Date.now() + 86400000).toISOString() });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

describe('Vendor communication and compliance', () => {
  it('drafts an official warning for human review without issuing it or notifying a vendor', async () => {
    const f = await fixture();
    expect((await draftCommunication(f.admin, warning(f.vendor.id))).reply).toContain('Draft for administrator review only');
    expect(await db.select().from(communicationThreads)).toHaveLength(0);
    expect(await db.select().from(notifications)).toHaveLength(0);
  });
  it('creates private warning/history/notice/audit atomically without changing account state', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    const detail = await communicationDetail(f.vendor, thread.id);
    expect(detail.thread.correctiveActions).toBe('Clarify the description.');
    expect(detail.messages).toHaveLength(1);
    expect((await db.select().from(notifications).where(eq(notifications.userId, f.vendor.id)))[0]).toMatchObject({ type: 'communication_warning', payload: { threadId: thread.id } });
    expect((await db.select().from(adminAuditLog)).map((r) => r.action)).toContain('communication.warning');
    expect((await db.select().from(users).where(eq(users.id, f.vendor.id)))[0].status).toBe('active');
    expect((await listCommunication(f.otherVendor)).items).toEqual([]);
    await expect(communicationDetail(f.otherVendor, thread.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(replyCommunication(f.otherVendor, thread.id, { body: 'Intrusion' }, meta())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(assistCommunication(f.otherVendor, thread.id, { task: 'explain' })).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('supports vendor replies, appeals and explicit human review with notifications and preserved history', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    await replyCommunication(f.vendor, thread.id, { body: 'A technical issue affected my update.' }, meta());
    await replyCommunication(f.vendor, thread.id, { kind: 'appeal', body: 'Please review my explanation.' }, meta());
    await expect(replyCommunication(f.vendor, thread.id, { kind: 'appeal', body: 'Duplicate appeal' }, meta())).rejects.toMatchObject({ code: 'APPEAL_PENDING' });
    await expect(replyCommunication(f.vendor, thread.id, { kind: 'appeal_review', decision: 'accepted', body: 'Self approval' }, meta())).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await replyCommunication(f.admin, thread.id, { kind: 'appeal_review', decision: 'accepted', body: 'Explanation accepted after human review.' }, meta());
    const detail = await communicationDetail(f.vendor, thread.id);
    expect(detail.thread.appealStatus).toBe('accepted');
    expect(detail.messages).toHaveLength(4);
    expect(detail.messages.map((m) => m.kind)).toContain('appeal_review');
    expect((await db.select().from(notifications).where(eq(notifications.userId, f.admin.id))).length).toBe(2);
    expect((await db.select().from(adminAuditLog)).map((r) => r.action)).toContain('communication.appeal_review');
    await expect(replyCommunication(f.admin, thread.id, { kind: 'appeal_review', decision: 'rejected', body: 'Already reviewed' }, meta())).rejects.toMatchObject({ code: 'NO_PENDING_APPEAL' });
  });

  it('announces to vendors only, keeps announcements readable and rejects replies', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, { kind: 'announcement', subject: 'Marketplace update', body: 'Please read the latest approved update.' }, meta());
    expect((await listCommunication(f.otherVendor)).items[0].id).toBe(thread.id);
    expect((await db.select().from(notifications)).filter((r) => r.type === 'communication_announcement')).toHaveLength(2);
    await expect(replyCommunication(f.vendor, thread.id, { body: 'Reply' }, meta())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    const buyer = (await loadAuthUser((await createUser()).userId))!;
    await expect(listCommunication(buyer)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('validates required warning fields, future deadlines, recipients and appeal decisions', async () => {
    const f = await fixture();
    for (const key of ['reason', 'correctiveActions', 'policyText', 'deadline'] as const) {
      await expect(createCommunication(f.admin, { ...warning(f.vendor.id), [key]: undefined }, meta())).rejects.toThrow();
    }
    await expect(createCommunication(f.admin, { ...warning(f.vendor.id), deadline: '2020-01-01T00:00:00Z' }, meta())).rejects.toThrow();
    await expect(createCommunication(f.admin, { kind: 'announcement', vendorUserId: f.vendor.id, subject: 'Invalid', body: 'Invalid' }, meta())).rejects.toThrow();
    const buyer = await createUser();
    await expect(createCommunication(f.admin, { kind: 'message', vendorUserId: buyer.userId, subject: 'Invalid', body: 'Invalid' }, meta())).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const { thread } = await createCommunication(f.admin, { kind: 'message', vendorUserId: f.vendor.id, subject: 'Private', body: 'Hello' }, meta());
    await expect(replyCommunication(f.vendor, thread.id, { kind: 'appeal', body: 'Not a warning' }, meta())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    await expect(replyCommunication(f.admin, thread.id, { kind: 'message', decision: 'accepted', body: 'Invalid' }, meta())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('enforces session, CSRF, vendor role and record ownership in HTTP routes', async () => {
    const f = await fixture();
    expect((await adminRoute.GET(new Request('http://localhost/api/admin/communication'))).status).toBe(401);
    const unprivileged = await adminSession(await createAdminUser({ permissions: ['orders.manage'] }), '10.0.1.2');
    expect((await adminRoute.GET(unprivileged.request('GET'))).status).toBe(403);
    expect((await adminRoute.POST(f.session.request('POST', warning(f.vendor.id), { 'x-csrf-token': '' }))).status).toBe(403);
    const created = await adminRoute.POST(f.session.request('POST', warning(f.vendor.id)));
    expect(created.status).toBe(201);
    const { thread } = await created.json();
    const signedIn = await login({ identifier: f.v.email, password: f.v.password }, meta('10.0.3.2'));
    expect((await mobileRoute.GET(bearer(signedIn.accessToken), ctx(thread.id))).status).toBe(200);
    expect((await mobileReplyRoute.POST(bearer(signedIn.accessToken, 'POST', { body: 'Thank you' }), ctx(thread.id))).status).toBe(200);
    const buyer = await createUser();
    const buyerSession = await login({ identifier: buyer.email, password: buyer.password }, meta('10.0.3.3'));
    expect((await mobileRoute.GET(bearer(buyerSession.accessToken), ctx(thread.id))).status).toBe(403);
  });

  it('protects evidence from other vendors, public photo URLs and unsafe files', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#008800' } }).png().toBuffer();
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(png)], { type: 'image/png' }), 'evidence.png');
    const headers = f.session.request('POST').headers;
    headers.delete('content-type');
    const uploaded = await evidenceUploadRoute.POST(new Request('http://localhost:3000/api/admin/communication/evidence', { method: 'POST', headers, body: form }), ctx(thread.id));
    expect(uploaded.status).toBe(201);
    expect((await evidenceUploadRoute.POST(f.session.request('POST', undefined, { 'content-length': '9999999' }), ctx(thread.id))).status).toBe(413);
    const detail = await communicationDetail(f.vendor, thread.id);
    expect(detail.evidence).toHaveLength(1);
    expect(JSON.stringify(detail)).not.toContain('storageKey');
    const evidenceId = detail.evidence[0].id;
    const response = await readCommunicationEvidence(f.vendor, thread.id, evidenceId);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('content-type')).toBe('image/jpeg');
    await expect(readCommunicationEvidence(f.otherVendor, thread.id, evidenceId)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const [row] = await db.select().from(communicationEvidence);
    expect((await photoRoute.GET(new Request('http://localhost'), { params: Promise.resolve({ name: row.storageKey }) })).status).toBe(404);
    await expect(addCommunicationEvidence(f.admin, thread.id, new Blob(['<script>bad</script>']), meta())).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('keeps advisory AI isolated and communication working during provider outages; existing assistant still works', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    const guidance = await assistCommunication(f.vendor, thread.id, { task: 'explain' });
    expect(guidance.reply).toContain('Clarify the description.');
    await expect(assistCommunication(f.vendor, thread.id, { task: 'draft_warning' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const before = await communicationDetail(f.vendor, thread.id);
    vi.stubEnv('AI_ASSISTANT_MODE', 'ai'); vi.stubEnv('AI_SUPPORT_PROVIDER', 'openai'); vi.stubEnv('OPENAI_API_KEY', 'test-no-network');
    const fetchMock = vi.fn().mockRejectedValue(new Error('Provider offline')); vi.stubGlobal('fetch', fetchMock);
    expect((await assistCommunication(f.admin, thread.id, { task: 'summarize' })).reply).toContain('Local guidance');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await communicationDetail(f.vendor, thread.id)).messages).toHaveLength(before.messages.length);
    await replyCommunication(f.vendor, thread.id, { body: 'Message while AI is offline' }, meta());
    vi.stubEnv('AI_ASSISTANT_MODE', 'local');
    expect((await assistantChat(f.vendor, { message: 'How can I update my listing stock?' })).suggestedRoute).toBe('vendor-listings');
  });

  it('rolls back the warning and notification when audit logging fails', async () => {
    const f = await fixture();
    vi.spyOn(audit, 'recordAudit').mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(createCommunication(f.admin, warning(f.vendor.id), meta())).rejects.toThrow('Audit unavailable');
    expect(await db.select().from(communicationThreads)).toHaveLength(0);
    expect(await db.select().from(notifications)).toHaveLength(0);
  });

  it('paginates timestamp ties without losing or repeating private threads', async () => {
    const f = await fixture();
    await db.insert(communicationThreads).values(Array.from({ length: 52 }, (_, i) => ({ createdBy: f.admin.id, vendorUserId: f.vendor.id, kind: 'message', subject: `Thread ${i}`, createdAt: new Date('2026-12-01T12:00:00.123Z') })));
    const first = await listCommunication(f.vendor);
    expect(first.items).toHaveLength(50);
    const second = await listCommunication(f.vendor, first.nextCursor);
    expect(second.items).toHaveLength(2);
    expect(new Set([...first.items, ...second.items].map((t) => t.id)).size).toBe(52);
    await expect(listCommunication(f.vendor, 'invalid')).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
  });

  it('passes only the authorized case to the existing provider and treats its output as advice', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    await createCommunication(f.admin, { kind: 'message', vendorUserId: f.otherVendor.id, subject: 'Other private case', body: 'OTHER-VENDOR-PRIVATE-CONTENT' }, meta());
    vi.stubEnv('AI_ASSISTANT_MODE', 'ai'); vi.stubEnv('AI_SUPPORT_PROVIDER', 'openai'); vi.stubEnv('OPENAI_API_KEY', 'test-no-network');
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ reply: 'Explain the recorded actions; contact an administrator for a decision.', category: 'vendor', needsHuman: false, suggestedRoute: 'support' }) } }] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect((await assistCommunication(f.vendor, thread.id, { task: 'explain' })).reply).toContain('AI advisory only');
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(JSON.stringify(sent)).toContain('describe produce accurately');
    expect(JSON.stringify(sent)).not.toContain('OTHER-VENDOR-PRIVATE-CONTENT');
    expect((await communicationDetail(f.vendor, thread.id)).messages).toHaveLength(1);
  });

  it('serializes simultaneous appeal reviews so only one decision is recorded', async () => {
    const f = await fixture();
    const { thread } = await createCommunication(f.admin, warning(f.vendor.id), meta());
    await replyCommunication(f.vendor, thread.id, { kind: 'appeal', body: 'Please review.' }, meta());
    const results = await Promise.allSettled(['accepted', 'rejected'].map((decision) => replyCommunication(f.admin, thread.id, { kind: 'appeal_review', decision, body: 'Reviewed by administrator.' }, meta())));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect((await communicationDetail(f.vendor, thread.id)).messages.filter((m) => m.kind === 'appeal_review')).toHaveLength(1);
  });
});
