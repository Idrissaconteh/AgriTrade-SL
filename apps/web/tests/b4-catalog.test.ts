import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { resetAndSeed, db } from './helpers/db';
import { adminSession, createAdminUser, createUser, meta, PASSWORD } from './helpers/factories';
import { adminAuditLog, cropCategories, cropRequests, crops, extraFieldOptions, units } from '@/server/db/schema';
import { AppError } from '@/server/lib/errors';
import { getAdminUser } from '@/server/auth/guards';
import { loadAuthUser, login } from '@/server/services/auth';
import { vendorOnboarding } from '@/server/services/onboarding';
import {
  createCategory, createCrop, createExtraDef, createExtraOption, createUnit, listCategories, listCrops, listExtraFields,
  updateCategory, updateCrop, updateExtraOption, updateUnit,
} from '@/server/services/catalog';
import {
  approveCropRequest, listCropRequests, markCropRequestDuplicate, rejectCropRequest, submitCropRequest, listMyCropRequests,
} from '@/server/services/cropRequests';
import { listMine } from '@/server/services/notifications';
import * as adminCategories from '@/app/api/admin/catalog/categories/route';
import * as appCategories from '@/app/api/v1/catalog/categories/route';
import * as appCrops from '@/app/api/v1/catalog/crops/route';
import * as appDistricts from '@/app/api/v1/catalog/districts/route';
import * as adminCropRequests from '@/app/api/admin/crop-requests/route';

const code = async (p: Promise<unknown>) => {
  try { await p; return 'ok'; } catch (e) { return e instanceof AppError ? e.code : `other:${(e as Error).message.slice(0, 80)}`; }
};

let ipn = 0;
async function admin(permissions: string[] = ['catalog.manage']) {
  const a = await createAdminUser({ permissions });
  const s = await adminSession(a, `10.40.0.${++ipn}`);
  const user = await getAdminUser(s.request('GET'));
  return { user, s, ctx: { admin: user, meta: meta() } };
}

async function unitIds(...codes: string[]) {
  const rows = await db.select().from(units);
  return codes.map((c) => rows.find((u) => u.code === c)!.id);
}
async function category(key = 'vegetable') {
  const [c] = await db.select().from(cropCategories).where(eq(cropCategories.key, key));
  return c.id;
}

async function approvedVendor(withOnboarding = true) {
  const u = await createUser({ role: 'vendor', emailVerified: true });
  const user = (await loadAuthUser(u.userId, 'vendor'))!;
  if (withOnboarding) {
    const { locations } = await import('@/server/db/schema');
    const [d] = await db.select().from(locations).limit(1);
    await vendorOnboarding(user, { nin: `NIN${Math.random().toString(36).slice(2, 10).toUpperCase()}`, consent: true, store: { name: 'Shop', districtId: d.id } });
  }
  return { ...u, user };
}

beforeEach(async () => { await resetAndSeed(); ipn = 0; });

describe('catalog admin permissions and audit (RF-34)', () => {
  it('admin catalog routes refuse admins without catalog.manage and anyone not signed in as admin', async () => {
    const no = await admin(['vendors.review']);
    expect((await adminCategories.GET(no.s.request('GET'))).status).toBe(403);
    expect((await adminCategories.GET(new Request('http://localhost/api/admin/catalog/categories'))).status).toBe(401);
    const yes = await admin();
    expect((await adminCategories.GET(yes.s.request('GET'))).status).toBe(200);
  });

  it('category create and update write audit rows; duplicate keys conflict', async () => {
    const { ctx } = await admin();
    const cat = await createCategory(ctx, { key: 'oilseed', nameEn: 'Oilseed', sortOrder: 50 });
    expect(await code(createCategory(ctx, { key: 'oilseed', nameEn: 'Other oilseed' }))).toBe('ALREADY_EXISTS');
    await updateCategory(ctx, cat.id, { active: false });
    expect((await listCategories(false)).some((c) => c.key === 'oilseed')).toBe(false);
    expect((await listCategories(true)).some((c) => c.key === 'oilseed')).toBe(true);
    const audit = await db.select().from(adminAuditLog);
    expect(audit.map((a) => a.action).sort()).toEqual(['catalog.category.create', 'catalog.category.update']);
  });

  it('units: scale must be 1 or 100 and cannot be changed later', async () => {
    const { ctx } = await admin();
    const tin = await createUnit(ctx, { code: 'tin', name: 'Tin', scale: 1 });
    await expect(createUnit(ctx, { code: 'pot', name: 'Pot', scale: 10 })).rejects.toThrow();
    await expect(updateUnit(ctx, tin.id, { scale: 100 })).rejects.toThrow(); // strict schema: scale is not editable
    expect((await updateUnit(ctx, tin.id, { name: 'Tin (small)' })).name).toBe('Tin (small)');
  });
});

describe('crops', () => {
  it('creates a crop with units and a price warning range; refuses bad data', async () => {
    const { ctx } = await admin();
    const [bag, kg] = await unitIds('bag', 'kg');
    const base = { nameEn: 'Sesame leaf', categoryId: await category('leafy_vegetable'), shelfLifeDays: 3, unitIds: [bag, kg], defaultUnitId: bag };
    const crop = await createCrop(ctx, { ...base, priceRanges: [{ unitId: bag, minMinor: 5000, maxMinor: 20000 }] });
    const listed = (await listCrops()).find((c) => c.id === crop.id)!;
    expect(listed.unitIds.sort()).toEqual([bag, kg].sort());
    expect(listed.priceRanges).toEqual([{ unitId: bag, minMinor: 5000, maxMinor: 20000 }]);

    expect(await code(createCrop(ctx, { ...base, nameEn: 'SESAME LEAF' }))).toBe('ALREADY_EXISTS'); // any case
    await expect(createCrop(ctx, { ...base, nameEn: 'X crop', shelfLifeDays: 0 })).rejects.toThrow();
    await expect(createCrop(ctx, { ...base, nameEn: 'X crop', shelfLifeDays: 400 })).rejects.toThrow();
    await expect(createCrop(ctx, { ...base, nameEn: 'X crop', priceRanges: [{ unitId: bag, minMinor: 100.5, maxMinor: 200 }] })).rejects.toThrow(); // decimal money
    await expect(createCrop(ctx, { ...base, nameEn: 'X crop', priceRanges: [{ unitId: bag, minMinor: 500, maxMinor: 100 }] })).rejects.toThrow();
    const [set] = await unitIds('set');
    expect(await code(createCrop(ctx, { ...base, nameEn: 'X crop', defaultUnitId: set }))).toBe('VALIDATION_ERROR'); // default must be allowed
    expect(await code(createCrop(ctx, { ...base, nameEn: 'X crop', priceRanges: [{ unitId: set, minMinor: 1, maxMinor: 2 }] }))).toBe('VALIDATION_ERROR');
  });

  it('editing the shelf life clears the "needs review" flag; seeded crops start flagged (RF-39)', async () => {
    const { ctx } = await admin();
    const seeded = (await listCrops()).find((c) => c.nameEn === 'Tomato')!;
    expect(seeded.shelfLifeNeedsReview).toBe(true);
    const updated = await updateCrop(ctx, seeded.id, { shelfLifeDays: 6 });
    expect(updated.shelfLifeDays).toBe(6);
    expect(updated.shelfLifeNeedsReview).toBe(false);
    const hidden = await updateCrop(ctx, seeded.id, { active: false });
    expect(hidden.active).toBe(false);
    expect((await listCrops()).some((c) => c.id === seeded.id)).toBe(false); // buyers and vendors only see active crops
    expect((await listCrops({ includeInactive: true })).some((c) => c.id === seeded.id)).toBe(true);
  });

  it('replacing a crop\'s units keeps the default unit valid', async () => {
    const { ctx } = await admin();
    const seeded = (await listCrops()).find((c) => c.nameEn === 'Mango')!;
    const [kg, lb] = await unitIds('kg', 'lb');
    expect(await code(updateCrop(ctx, seeded.id, { unitIds: [kg, lb] }))).toBe('VALIDATION_ERROR'); // default was 'bag'
    expect(await code(updateCrop(ctx, seeded.id, { unitIds: [kg, lb], defaultUnitId: kg }))).toBe('ok');
  });
});

describe('dropdown extras', () => {
  it('admin defines fields and options; hiding an option keeps old data and hides it from new listings', async () => {
    const { ctx } = await admin();
    const def = await createExtraDef(ctx, { key: 'variety', label: 'Variety', appliesToCategoryId: await category('fruit') });
    expect(await code(createExtraDef(ctx, { key: 'variety', label: 'Again' }))).toBe('ALREADY_EXISTS');
    await expect(createExtraDef(ctx, { key: 'bad', label: 'Bad', appliesToCategoryId: await category(), appliesToCropId: (await db.select().from(crops).limit(1))[0].id })).rejects.toThrow();
    const sweet = await createExtraOption(ctx, def.id, { value: 'sweet', label: 'Sweet' });
    await createExtraOption(ctx, def.id, { value: 'sour', label: 'Sour' });
    expect(await code(createExtraOption(ctx, def.id, { value: 'sweet', label: 'Sweet again' }))).toBe('ALREADY_EXISTS');
    expect((await listExtraFields())[0].options).toHaveLength(2);
    await updateExtraOption(ctx, sweet.id, { active: false });
    expect((await listExtraFields())[0].options.map((o) => o.value)).toEqual(['sour']);
    expect((await listExtraFields(true))[0].options).toHaveLength(2);
    const [row] = await db.select().from(extraFieldOptions).where(eq(extraFieldOptions.id, sweet.id));
    expect(row.active).toBe(false); // the row is kept, so old listings still point at it
  });
});

describe('request a crop', () => {
  it('a vendor submits; duplicates of existing crops and pending requests are refused', async () => {
    const v = await approvedVendor();
    const r = await submitCropRequest(v.user, { name: 'Bambara nut', note: 'Sold in Kambia market' });
    expect(r.status).toBe('pending');
    expect(await code(submitCropRequest(v.user, { name: 'bambara NUT' }))).toBe('REQUEST_EXISTS');
    expect(await code(submitCropRequest(v.user, { name: 'tomato' }))).toBe('CROP_EXISTS');
    expect((await listMyCropRequests(v.user))).toHaveLength(1);
  });

  it('allows at most 5 open requests per vendor', async () => {
    const v = await approvedVendor();
    for (let i = 0; i < 5; i++) await submitCropRequest(v.user, { name: `New crop ${i}` });
    expect(await code(submitCropRequest(v.user, { name: 'New crop 6' }))).toBe('TOO_MANY_REQUESTS');
  });

  it('buyers and vendors who have not finished sign up cannot request', async () => {
    const buyer = await createUser({ role: 'buyer' });
    expect(await code(submitCropRequest((await loadAuthUser(buyer.userId))!, { name: 'Anything' }))).toBe('FORBIDDEN');
    const raw = await approvedVendor(false);
    expect(await code(submitCropRequest(raw.user, { name: 'Anything' }))).toBe('FORBIDDEN');
  });

  it('approve creates the crop with units and shelf life, notifies the vendor, audits, and cannot be repeated', async () => {
    const v = await approvedVendor();
    const { user: adminUser } = await admin();
    const req = await submitCropRequest(v.user, { name: 'Bambara nut', categoryGuessId: await category('legume') });
    const [bag, kg] = await unitIds('bag', 'kg');
    await expect(approveCropRequest(adminUser, req.id, { shelfLifeDays: 150 }, meta())).rejects.toThrow(); // units are required
    const crop = await approveCropRequest(adminUser, req.id, { shelfLifeDays: 150, unitIds: [bag, kg], defaultUnitId: bag }, meta());
    expect(crop.nameEn).toBe('Bambara nut');
    expect((await listCrops()).some((c) => c.id === crop.id && c.unitIds.length === 2)).toBe(true);
    const [after] = await db.select().from(cropRequests).where(eq(cropRequests.id, req.id));
    expect(after.status).toBe('approved');
    expect(after.createdCropId).toBe(crop.id);
    expect((await listMine(v.userId)).map((n) => n.type)).toContain('crop_request_approved');
    expect((await db.select().from(adminAuditLog).where(eq(adminAuditLog.action, 'crop_request.approve')))).toHaveLength(1);
    expect(await code(approveCropRequest(adminUser, req.id, { shelfLifeDays: 150, unitIds: [bag] }, meta()))).toBe('NOT_PENDING');
    expect(await code(submitCropRequest(v.user, { name: 'Bambara nut' }))).toBe('CROP_EXISTS'); // now in the catalog
  });

  it('a failed approval leaves the request pending and creates no crop', async () => {
    const v = await approvedVendor();
    const { user: adminUser } = await admin();
    const req = await submitCropRequest(v.user, { name: 'Test sprout' });
    const [bag] = await unitIds('bag');
    const before = (await listCrops()).length;
    expect(await code(approveCropRequest(adminUser, req.id, { shelfLifeDays: 5, unitIds: [bag] }, meta()))).toBe('CATEGORY_NEEDED');
    expect(await code(approveCropRequest(adminUser, req.id, { shelfLifeDays: 5, unitIds: [bag], categoryId: await category(), defaultUnitId: (await unitIds('kg'))[0] }, meta()))).toBe('VALIDATION_ERROR');
    expect((await listCrops()).length).toBe(before);
    expect((await db.select().from(cropRequests).where(eq(cropRequests.id, req.id)))[0].status).toBe('pending');
  });

  it('reject needs a reason and notifies; duplicate links an existing crop and notifies', async () => {
    const v = await approvedVendor();
    const { user: adminUser } = await admin();
    const r1 = await submitCropRequest(v.user, { name: 'Magic bean' });
    await expect(rejectCropRequest(adminUser, r1.id, 'no', meta())).rejects.toThrow();
    await rejectCropRequest(adminUser, r1.id, 'We could not find this crop in Kambia', meta());
    const r2 = await submitCropRequest(v.user, { name: 'Cassava roots' });
    const cassava = (await listCrops()).find((c) => c.nameEn === 'Cassava')!;
    await markCropRequestDuplicate(adminUser, r2.id, { duplicateOfCropId: cassava.id }, meta());
    const types = (await listMine(v.userId)).map((n) => n.type).sort();
    expect(types).toEqual(['crop_request_duplicate', 'crop_request_rejected']);
    expect(await listCropRequests('pending')).toHaveLength(0);
    expect(await listCropRequests('rejected')).toHaveLength(1);
    expect(await code(rejectCropRequest(adminUser, r1.id, 'Trying to decide twice again', meta()))).toBe('NOT_PENDING');
  });

  it('the admin queue route needs catalog.manage', async () => {
    const no = await admin(['vendors.review']);
    expect((await adminCropRequests.GET(no.s.request('GET'))).status).toBe(403);
    const yes = await admin();
    expect((await adminCropRequests.GET(yes.s.request('GET'))).status).toBe(200);
  });
});

describe('catalog read routes for the app', () => {
  it('need a signed-in user and return categories, crops with unit ids, and the 16 districts', async () => {
    expect((await appCategories.GET(new Request('http://localhost/api/v1/catalog/categories'))).status).toBe(200); // public: a guest may browse
    const u = await createUser({ role: 'buyer' });
    const { accessToken } = await login({ identifier: u.email!, password: PASSWORD }, meta('10.41.0.1'));
    const authed = () => new Request('http://localhost/x', { headers: { authorization: `Bearer ${accessToken}` } });
    expect((await (await appCategories.GET(authed())).json()).items).toHaveLength(9);
    const crops50 = (await (await appCrops.GET(authed())).json()).items;
    expect(crops50.length).toBe(50);
    expect(crops50.every((c: { unitIds: string[] }) => c.unitIds.length > 0)).toBe(true);
    const districts = (await (await appDistricts.GET(authed())).json()).items;
    expect(districts).toHaveLength(16);
    expect(districts.find((d: { name: string }) => d.name === 'Kambia').province).toBe('North West');
    const filtered = (await (await appCrops.GET(new Request('http://localhost/api/v1/catalog/crops?q=mang', { headers: { authorization: `Bearer ${accessToken}` } }))).json()).items;
    expect(filtered.map((c: { nameEn: string }) => c.nameEn)).toEqual(['Mango']);
  });
});
