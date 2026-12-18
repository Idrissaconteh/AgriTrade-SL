import { beforeEach, describe, expect, it } from 'vitest';
import { EMAIL_VERIFICATION_REQUIRED } from '@/server/services/auth';
import { eq, sql } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { adminAuditLog, locations, notifications, profiles, stores, users, vendorProfiles } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser, login } from '@/server/services/auth';
import { buyerOnboarding, onboardingStatus, vendorOnboarding } from '@/server/services/onboarding';
import { approveVendor, rejectVendor, reviewQueue, revealNin, setVerified } from '@/server/services/vendors';
import { listMine, unreadCount } from '@/server/services/notifications';
import { decryptNin, hashNin } from '@/server/lib/nin';
import * as approveRoute from '@/app/api/admin/vendors/[id]/approve/route';
import * as revealRoute from '@/app/api/admin/vendors/[id]/reveal-nin/route';
import * as auditRoute from '@/app/api/admin/audit/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message}`; }
};

async function kambiaId() {
  const [d] = await db.select().from(locations).where(eq(locations.name, 'Kambia'));
  return d.id;
}

async function makeVendor(opts: { email?: string | null; phone?: string; verified?: boolean } = {}) {
  const u = await createUser({
    role: 'vendor', email: opts.email === undefined ? `v${Math.random().toString(36).slice(2)}@example.com` : opts.email,
    phone: opts.phone ?? null, emailVerified: opts.verified ?? true, displayName: 'Vendor Vee',
  });
  const user = (await loadAuthUser(u.userId, 'vendor'))!;
  return { ...u, user };
}

const submit = async (v: Awaited<ReturnType<typeof makeVendor>>, nin = 'SL12345678', storeName = 'Vee Farm') =>
  vendorOnboarding(v.user, { nin, consent: true, store: { name: storeName, description: 'Fresh from Kambia', districtId: await kambiaId() } });

async function adminWith(permissions: string[], level: 'admin' | 'super_admin' = 'admin') {
  const a = await createAdminUser({ permissions, level });
  const s = await adminSession(a, `10.20.${Math.floor(Math.random() * 200)}.${Math.floor(Math.random() * 200)}`);
  return { a, s, user: await getAdminUser(s.request('GET')) };
}

beforeEach(resetAndSeed);

describe('buyer onboarding', () => {
  it('saves district and interests and completes onboarding', async () => {
    const u = await createUser({ role: 'buyer' });
    const user = (await loadAuthUser(u.userId))!;
    expect((await onboardingStatus(user)).onboardingStatus).toBe('incomplete');
    const status = await buyerOnboarding(user, { districtId: await kambiaId(), buyerType: 'trader' });
    expect(status.onboardingStatus).toBe('complete');
    const [p] = await db.select().from(profiles).where(eq(profiles.userId, u.userId));
    expect(p.districtId).toBe(await kambiaId());
  });
  it('rejects a district that does not exist and vendors on the buyer step', async () => {
    const u = await createUser({ role: 'buyer' });
    const user = (await loadAuthUser(u.userId))!;
    await expect(buyerOnboarding(user, { districtId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow();
    const v = await makeVendor();
    expect(await code(buyerOnboarding(v.user, { districtId: await kambiaId() }))).toBe('FORBIDDEN');
  });
});

describe('vendor onboarding (RF-10, RF-12, RF-38)', () => {
  it('stores the NIN encrypted with a blind-index hash, last 3 and a consent timestamp; the store stays hidden', async () => {
    const v = await makeVendor();
    const status = await submit(v);
    expect(status.reviewStatus).toBe('pending_review');
    const [row] = await db.select().from(vendorProfiles);
    expect(row.ninEncrypted).not.toContain('SL12345678');
    expect(decryptNin(row.ninEncrypted!)).toBe('SL12345678');
    expect(row.ninHash).toBe(hashNin('sl12345678'));
    expect(row.ninLast3).toBe('678');
    expect(row.ninConsentAt).not.toBeNull();
    const [s] = await db.select().from(stores);
    expect(s.status).toBe('hidden');
    expect(s.verified).toBe(false);
  });

  it('needs consent and a plausible NIN; the format rule comes from settings, not code (Q20)', async () => {
    const v = await makeVendor();
    const store = { name: 'Vee Farm', districtId: await kambiaId() };
    await expect(vendorOnboarding(v.user, { nin: 'SL12345678', consent: false, store })).rejects.toThrow();
    await expect(vendorOnboarding(v.user, { nin: 'SL12345678', store })).rejects.toThrow();
    expect(await code(vendorOnboarding(v.user, { nin: '!!!!!!', consent: true, store }))).toBe('VALIDATION_ERROR');
    await db.execute(sql`update app_settings set value = '{"min":10,"max":10,"pattern":"^[0-9]+$"}'::jsonb where key = 'nin_rule'`);
    expect(await code(vendorOnboarding(v.user, { nin: 'SL12345678', consent: true, store }))).toBe('VALIDATION_ERROR');
    expect(await code(vendorOnboarding(v.user, { nin: '1234567890', consent: true, store }))).toBe('ok');
  });

  it('vendors with an email must confirm it first; vendors without an email can submit (Q28)', async () => {
    const unverified = await makeVendor({ verified: false });
    // Email verification is switched off for now (EMAIL_VERIFICATION_REQUIRED = false), so an unconfirmed email no longer blocks.
    expect(await code(submit(unverified))).toBe(EMAIL_VERIFICATION_REQUIRED ? 'EMAIL_NOT_VERIFIED' : 'ok');
    const phoneOnly = await makeVendor({ email: null, phone: '+23276555111' });
    expect(await code(submit(phoneOnly, 'PHONE0001'))).toBe('ok');
  });

  it('rejects a duplicate NIN, however it is typed (RF-10)', async () => {
    const a = await makeVendor();
    const b = await makeVendor();
    await submit(a, 'SL 1234-5678');
    expect(await code(submit(b, 'sl12345678'))).toBe('NIN_NOT_ALLOWED');
    expect(await db.select().from(vendorProfiles)).toHaveLength(1);
  });

  it('keeps a blocked vendor NIN reserved so the person cannot register again (RF-17)', async () => {
    const a = await makeVendor();
    await submit(a, 'BLOCKED001');
    await db.update(users).set({ status: 'blocked' }).where(eq(users.id, a.userId));
    const again = await makeVendor();
    expect(await code(submit(again, 'BLOCKED001'))).toBe('NIN_NOT_ALLOWED');
  });

  it('cannot be submitted twice while pending', async () => {
    const v = await makeVendor();
    await submit(v);
    expect(await code(submit(v, 'SL99999999'))).toBe('ALREADY_SUBMITTED');
  });
});

describe('admin review, Verified badge and audit', () => {
  it('approve makes the store active, notifies the vendor and writes an audit row', async () => {
    const v = await makeVendor();
    await submit(v);
    const { user: admin } = await adminWith(['vendors.review']);
    expect((await reviewQueue({})).map((r) => r.vendorProfileId)).toEqual([v.profileId]);
    await approveVendor(admin, v.profileId, meta());
    const [s] = await db.select().from(stores);
    expect(s.status).toBe('active');
    expect((await onboardingStatus(v.user)).reviewStatus).toBe('approved');
    expect((await listMine(v.userId)).map((n) => n.type)).toEqual(['vendor_approved']);
    expect(await unreadCount(v.userId)).toBe(1);
    const audit = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'vendor.approve'));
    expect(audit).toHaveLength(1);
    expect(audit[0].adminUserId).toBe(admin.id);
    expect(await code(approveVendor(admin, v.profileId, meta()))).toBe('NOT_PENDING');
  });

  it('reject needs a reason; the vendor can fix and resubmit', async () => {
    const v = await makeVendor();
    await submit(v);
    const { user: admin } = await adminWith(['vendors.review']);
    await expect(rejectVendor(admin, v.profileId, 'bad', meta())).rejects.toThrow();
    await rejectVendor(admin, v.profileId, 'The ID number does not match our records', meta());
    const status = await onboardingStatus(v.user);
    expect(status.reviewStatus).toBe('rejected');
    expect(status.rejectionReason).toContain('does not match');
    expect(await code(submit(v, 'SL55555555'))).toBe('ok'); // resubmit
    expect((await onboardingStatus(v.user)).reviewStatus).toBe('pending_review');
    const [s] = await db.select().from(stores);
    expect(s.status).toBe('hidden'); // still hidden until approved
  });

  it('Verified badge only for approved vendors', async () => {
    const v = await makeVendor();
    await submit(v);
    const { user: admin } = await adminWith(['vendors.review']);
    expect(await code(setVerified(admin, v.profileId, true, meta()))).toBe('NOT_APPROVED');
    await approveVendor(admin, v.profileId, meta());
    await setVerified(admin, v.profileId, true, meta());
    expect((await db.select().from(stores))[0].verified).toBe(true);
  });

  it('the review routes refuse admins without the permission and buyers', async () => {
    const v = await makeVendor();
    await submit(v);
    const noPerm = await adminWith(['catalog.manage']);
    const res = await approveRoute.POST(noPerm.s.request('POST', {}), { params: Promise.resolve({ id: v.profileId }) });
    expect(res.status).toBe(403);
    const okPerm = await adminWith(['vendors.review']);
    const res2 = await approveRoute.POST(okPerm.s.request('POST', {}), { params: Promise.resolve({ id: v.profileId }) });
    expect(res2.status).toBe(200);
    const b = await createUser({ role: 'buyer' });
    const r = await login({ identifier: b.email!, password: PASSWORD }, meta('10.30.0.1'));
    const res3 = await approveRoute.POST(new Request('http://localhost/x', { method: 'POST', headers: { authorization: `Bearer ${r.accessToken}` } }), { params: Promise.resolve({ id: v.profileId }) });
    expect(res3.status).toBe(401);
  });
});

describe('the NIN never leaves the server by accident (RF-12)', () => {
  it('is absent from every response, queue, audit row and notification; reveal needs permission and a reason and is audited', async () => {
    const v = await makeVendor();
    const nin = 'SL12345678';
    const status = await submit(v, nin);
    const { user: reviewer, s: reviewerSession } = await adminWith(['vendors.review']);
    await approveVendor(reviewer, v.profileId, meta());

    const everything = JSON.stringify([
      status, await onboardingStatus(v.user), v.user, await reviewQueue({ status: 'approved' }),
      await listMine(v.userId), await db.select().from(adminAuditLog),
      await db.select({ id: stores.id, name: stores.name }).from(stores),
    ]);
    expect(everything).not.toContain(nin);
    expect(everything).not.toContain(nin.toLowerCase());
    expect(everything).not.toContain('nin_hash');

    // reveal: wrong permission refused at the route
    const res = await revealRoute.POST(reviewerSession.request('POST', { reason: 'Checking the ID with the registry' }), { params: Promise.resolve({ id: v.profileId }) });
    expect(res.status).toBe(403);

    const { s: viewerSession, user: viewer } = await adminWith(['vendors.view_nin']);
    await expect(revealNin(viewer, v.profileId, 'short', meta())).rejects.toThrow(); // reason needed
    const ok = await revealRoute.POST(viewerSession.request('POST', { reason: 'Checking the ID with the registry' }), { params: Promise.resolve({ id: v.profileId }) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).nin).toBe(nin);
    const rows = await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'vendor.nin_reveal'));
    expect(rows).toHaveLength(1);
    expect(rows[0].reason).toBe('Checking the ID with the registry');
    expect(JSON.stringify(rows[0])).not.toContain(nin);
  });

  it('the audit viewer needs audit.view', async () => {
    const no = await adminWith(['catalog.manage']);
    expect((await auditRoute.GET(no.s.request('GET'))).status).toBe(403);
    const yes = await adminWith(['audit.view']);
    expect((await auditRoute.GET(yes.s.request('GET'))).status).toBe(200);
  });

  it('notifications belong to their owner', async () => {
    const v = await makeVendor();
    await submit(v);
    const { user: admin } = await adminWith(['vendors.review']);
    await approveVendor(admin, v.profileId, meta());
    const other = await createUser();
    expect(await listMine(other.userId)).toHaveLength(0);
    expect((await db.select().from(notifications))).toHaveLength(1);
  });
});
