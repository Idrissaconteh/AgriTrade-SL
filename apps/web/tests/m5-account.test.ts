import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ZodError } from 'zod';
import { resetAndSeed, db } from './helpers/db';
import { createUser } from './helpers/factories';
import { locations, profiles, stores } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { addRole, loadAuthUser } from '@/server/services/auth';
import { onboardingStatus, vendorOnboarding } from '@/server/services/onboarding';
import { updateMyStore } from '@/server/services/storeProfile';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : e instanceof ZodError ? 'VALIDATION_ERROR' : `other:${(e as Error).message}`; }
};
const district = async (name: string) => (await db.select().from(locations).where(eq(locations.name, name)))[0].id;

beforeEach(resetAndSeed);

describe('M5: add a second role', () => {
  it('a buyer adds the vendor role, switches to it, and cannot add it twice', async () => {
    const b = await createUser({ role: 'buyer', email: 'bb@example.com', emailVerified: true, displayName: 'Bea Buyer' });
    const user = (await loadAuthUser(b.userId, 'buyer'))!;
    const r = await addRole(user, 'vendor');
    expect(r.user.activeRole).toBe('vendor');
    expect(r.user.roles.sort()).toEqual(['buyer', 'vendor']);
    expect(r.user.displayName).toBe('Bea Buyer');
    expect(r.accessToken).toBeTruthy();
    const ps = await db.select().from(profiles).where(eq(profiles.userId, b.userId));
    expect(ps).toHaveLength(2);
    expect((await onboardingStatus(r.user)).reviewStatus).toBe('incomplete');
    expect(await code(addRole(r.user, 'vendor'))).toBe('ROLE_EXISTS');
    expect(await code(addRole(user, 'buyer'))).toBe('ROLE_EXISTS');
    expect(await code(addRole(user, 'admin'))).toBe('VALIDATION_ERROR');
  });
});

describe('M5: edit my store', () => {
  it('a vendor changes name, description and district; a buyer cannot', async () => {
    const v = await createUser({ role: 'vendor', email: 'vv@example.com', emailVerified: true, displayName: 'Vee' });
    const user = (await loadAuthUser(v.userId, 'vendor'))!;
    expect(await code(updateMyStore(user, { name: 'Nope' }))).toBe('NOT_FOUND');
    await vendorOnboarding(user, { nin: 'SL12345678', consent: true, store: { name: 'Vee Farm', districtId: await district('Kambia') } });
    const row = await updateMyStore(user, { name: 'Vee Farm Two', description: 'Fresh daily', districtId: await district('Bo') });
    expect(row.name).toBe('Vee Farm Two');
    expect(row.description).toBe('Fresh daily');
    const [s] = await db.select().from(stores);
    expect(s.districtId).toBe(await district('Bo'));
    expect((await updateMyStore(user, { description: '' })).description).toBeNull();
    expect(await code(updateMyStore(user, {}))).toBe('VALIDATION_ERROR');
    expect(await code(updateMyStore(user, { name: 'x' }))).toBe('VALIDATION_ERROR');
    expect(await code(updateMyStore(user, { districtId: s.id }))).toBe('VALIDATION_ERROR');
    const b = await createUser({ role: 'buyer', email: 'b2@example.com', emailVerified: true });
    expect(await code(updateMyStore((await loadAuthUser(b.userId, 'buyer'))!, { name: 'Hack' }))).toBe('FORBIDDEN');
  });
});
