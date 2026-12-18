// server/services/catalog.ts
// Crop catalog: categories, units, crops (with allowed units and price warning ranges), dropdown extras.
// Admin writes need catalog.manage and are audited in the same transaction. Reads are for any signed-in user.
import { and, asc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db, type DbOrTx } from '@/server/db';
import {
  cropCategories, cropPriceRanges, cropUnits, crops, extraFieldDefs, extraFieldOptions, locations, units,
} from '@/server/db/schema';
import { Conflict, Invalid, NotFound, isUniqueViolation } from '@/server/lib/errors';
import { idSchema, moneyMinor } from '@/server/lib/schemas';
import { now } from '@/server/lib/time';
import type { AdminUser } from '@/server/auth/types';
import type { ReqMeta } from '@/server/lib/http';
import { recordAudit } from './audit';
import { recomputeFlagsForCrop } from './priceFlags';

/* ---------- inputs ---------- */
const keySchema = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,40}$/, 'Use letters, numbers and underscores');
const nameSchema = z.string().trim().min(2).max(80);

export const categoryInput = z.object({
  key: keySchema, nameEn: nameSchema, nameKrio: nameSchema.optional(), sortOrder: z.number().int().min(0).max(1000).default(0),
}).strict();
export const categoryPatch = z.object({
  nameEn: nameSchema.optional(), nameKrio: nameSchema.nullable().optional(), sortOrder: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional(),
}).strict();

export const unitInput = z.object({
  code: keySchema, name: nameSchema, scale: z.union([z.literal(1), z.literal(100)]).default(1),
  requiresPieces: z.boolean().default(false), approxKg: z.number().positive().max(1000).nullable().optional(),
}).strict();
export const unitPatch = z.object({
  name: nameSchema.optional(), approxKg: z.number().positive().max(1000).nullable().optional(),
}).strict(); // code, scale and requiresPieces never change once listings may use them

const priceRange = z.object({ unitId: idSchema, minMinor: moneyMinor, maxMinor: moneyMinor }).strict()
  .refine((r) => r.maxMinor >= r.minMinor, { message: 'The highest price must not be below the lowest', path: ['maxMinor'] });

export const cropInput = z.object({
  nameEn: nameSchema, nameKrio: nameSchema.optional(), categoryId: idSchema,
  shelfLifeDays: z.number().int().min(1).max(365),
  shelfLifeNeedsReview: z.boolean().default(false),
  unitIds: z.array(idSchema).min(1).max(10), defaultUnitId: idSchema.optional(),
  typicalPiecesPerSet: z.number().int().min(1).max(1000).optional(),
  priceRanges: z.array(priceRange).max(10).default([]),
}).strict();
export const cropPatch = z.object({
  nameEn: nameSchema.optional(), nameKrio: nameSchema.nullable().optional(), categoryId: idSchema.optional(),
  shelfLifeDays: z.number().int().min(1).max(365).optional(), shelfLifeNeedsReview: z.boolean().optional(),
  unitIds: z.array(idSchema).min(1).max(10).optional(), defaultUnitId: idSchema.nullable().optional(),
  typicalPiecesPerSet: z.number().int().min(1).max(1000).nullable().optional(),
  priceRanges: z.array(priceRange).max(10).optional(), active: z.boolean().optional(),
}).strict();

export const extraDefInput = z.object({
  key: keySchema, label: nameSchema, appliesToCategoryId: idSchema.optional(), appliesToCropId: idSchema.optional(),
  required: z.boolean().default(false), sortOrder: z.number().int().min(0).max(1000).default(0),
}).strict().refine((v) => !(v.appliesToCategoryId && v.appliesToCropId), { message: 'Choose a category or a crop, not both' });
export const extraDefPatch = z.object({
  label: nameSchema.optional(), required: z.boolean().optional(), active: z.boolean().optional(), sortOrder: z.number().int().min(0).max(1000).optional(),
}).strict();
export const extraOptionInput = z.object({ value: keySchema, label: nameSchema, sortOrder: z.number().int().min(0).max(1000).default(0) }).strict();
export const extraOptionPatch = z.object({ label: nameSchema.optional(), sortOrder: z.number().int().min(0).max(1000).optional(), active: z.boolean().optional() }).strict();

/* ---------- helpers ---------- */
type Ctx = { admin: AdminUser; meta: ReqMeta };

function conflictOnDuplicate(err: unknown, message: string): never {
  if (isUniqueViolation(err)) throw Conflict('ALREADY_EXISTS', message);
  throw err;
}

async function audited<T>(
  { admin, meta }: Ctx, action: string, targetType: string, targetId: string | null,
  fn: (tx: DbOrTx) => Promise<{ result: T; before?: unknown; after?: unknown }>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const { result, before, after } = await fn(tx);
    await recordAudit(tx, { adminUserId: admin.id, action, targetType, targetId, before, after, ip: meta.ip, userAgent: meta.userAgent });
    return result;
  });
}

async function assertUnitsExist(conn: DbOrTx, unitIds: string[]) {
  const found = await conn.select({ id: units.id }).from(units).where(inArray(units.id, unitIds));
  if (found.length !== new Set(unitIds).size) throw Invalid('One of the units does not exist.');
}

async function writeCropUnits(tx: DbOrTx, cropId: string, unitIds: string[], ranges: z.infer<typeof priceRange>[]) {
  const unique = [...new Set(unitIds)];
  await assertUnitsExist(tx, unique);
  for (const r of ranges) if (!unique.includes(r.unitId)) throw Invalid('A price range uses a unit the crop cannot be sold in.');
  await tx.delete(cropUnits).where(eq(cropUnits.cropId, cropId));
  await tx.insert(cropUnits).values(unique.map((unitId) => ({ cropId, unitId })));
  await tx.delete(cropPriceRanges).where(eq(cropPriceRanges.cropId, cropId));
  if (ranges.length) await tx.insert(cropPriceRanges).values(ranges.map((r) => ({ cropId, unitId: r.unitId, minMinor: r.minMinor, maxMinor: r.maxMinor, needsReview: false })));
}

/* ---------- admin: categories ---------- */
export async function createCategory(ctx: Ctx, raw: unknown) {
  const input = categoryInput.parse(raw);
  try {
    return await audited(ctx, 'catalog.category.create', 'crop_category', null, async (tx) => {
      const [row] = await tx.insert(cropCategories).values(input).returning();
      return { result: row, after: row };
    });
  } catch (e) { return conflictOnDuplicate(e, 'A category with this key already exists.'); }
}

export async function updateCategory(ctx: Ctx, id: string, raw: unknown) {
  const patch = categoryPatch.parse(raw);
  return audited(ctx, 'catalog.category.update', 'crop_category', id, async (tx) => {
    const [before] = await tx.select().from(cropCategories).where(eq(cropCategories.id, idSchema.parse(id)));
    if (!before) throw NotFound('Category not found.');
    const [after] = await tx.update(cropCategories).set(patch).where(eq(cropCategories.id, id)).returning();
    return { result: after, before, after };
  });
}

/* ---------- admin: units ---------- */
export async function createUnit(ctx: Ctx, raw: unknown) {
  const input = unitInput.parse(raw);
  try {
    return await audited(ctx, 'catalog.unit.create', 'unit', null, async (tx) => {
      const [row] = await tx.insert(units).values({
        code: input.code, name: input.name, scale: input.scale, requiresPieces: input.requiresPieces,
        approxKg: input.approxKg == null ? null : input.approxKg.toFixed(2),
      }).returning();
      return { result: row, after: row };
    });
  } catch (e) { return conflictOnDuplicate(e, 'A unit with this code already exists.'); }
}

export async function updateUnit(ctx: Ctx, id: string, raw: unknown) {
  const patch = unitPatch.parse(raw);
  return audited(ctx, 'catalog.unit.update', 'unit', id, async (tx) => {
    const [before] = await tx.select().from(units).where(eq(units.id, idSchema.parse(id)));
    if (!before) throw NotFound('Unit not found.');
    const set: Partial<typeof units.$inferInsert> = {};
    if (patch.name) set.name = patch.name;
    if (patch.approxKg !== undefined) set.approxKg = patch.approxKg === null ? null : patch.approxKg.toFixed(2);
    const [after] = Object.keys(set).length ? await tx.update(units).set(set).where(eq(units.id, id)).returning() : [before];
    return { result: after, before, after };
  });
}

/* ---------- admin: crops ---------- */
export async function createCrop(ctx: Ctx, raw: unknown, conn?: DbOrTx) {
  const input = cropInput.parse(raw);
  if (input.defaultUnitId && !input.unitIds.includes(input.defaultUnitId)) throw Invalid('The default unit must be one of the crop units.');
  const run = async (tx: DbOrTx) => {
    const [cat] = await tx.select({ id: cropCategories.id }).from(cropCategories).where(eq(cropCategories.id, input.categoryId));
    if (!cat) throw Invalid('Category not found.');
    const [row] = await tx.insert(crops).values({
      nameEn: input.nameEn, nameKrio: input.nameKrio ?? null, categoryId: input.categoryId, shelfLifeDays: input.shelfLifeDays,
      shelfLifeNeedsReview: input.shelfLifeNeedsReview, defaultUnitId: input.defaultUnitId ?? null, typicalPiecesPerSet: input.typicalPiecesPerSet ?? null,
    }).returning();
    await writeCropUnits(tx, row.id, input.unitIds, input.priceRanges);
    return { result: row, after: { ...row, unitIds: input.unitIds } };
  };
  try {
    if (conn) { // called from inside another audited transaction (crop request approval)
      return (await run(conn)).result;
    }
    return await audited(ctx, 'catalog.crop.create', 'crop', null, run);
  } catch (e) { return conflictOnDuplicate(e, 'A crop with this name already exists.'); }
}

export async function updateCrop(ctx: Ctx, id: string, raw: unknown) {
  const patch = cropPatch.parse(raw);
  return audited(ctx, 'catalog.crop.update', 'crop', id, async (tx) => {
    const [before] = await tx.select().from(crops).where(eq(crops.id, idSchema.parse(id)));
    if (!before) throw NotFound('Crop not found.');
    const set: Partial<typeof crops.$inferInsert> = { updatedAt: now() };
    if (patch.nameEn !== undefined) set.nameEn = patch.nameEn;
    if (patch.nameKrio !== undefined) set.nameKrio = patch.nameKrio;
    if (patch.categoryId !== undefined) set.categoryId = patch.categoryId;
    if (patch.shelfLifeDays !== undefined) { set.shelfLifeDays = patch.shelfLifeDays; set.shelfLifeNeedsReview = patch.shelfLifeNeedsReview ?? false; }
    else if (patch.shelfLifeNeedsReview !== undefined) set.shelfLifeNeedsReview = patch.shelfLifeNeedsReview;
    if (patch.defaultUnitId !== undefined) set.defaultUnitId = patch.defaultUnitId;
    if (patch.typicalPiecesPerSet !== undefined) set.typicalPiecesPerSet = patch.typicalPiecesPerSet;
    if (patch.active !== undefined) set.active = patch.active;
    try {
      const [after] = await tx.update(crops).set(set).where(eq(crops.id, id)).returning();
      if (patch.unitIds || patch.priceRanges) {
        const currentUnits = patch.unitIds ?? (await tx.select({ u: cropUnits.unitId }).from(cropUnits).where(eq(cropUnits.cropId, id))).map((r) => r.u);
        // Limits are managed in Price Control. When the caller sends none, keep the existing ones, except those of a unit
        // the crop can no longer be sold in (they go with the unit).
        const ranges = patch.priceRanges ?? (await tx.select().from(cropPriceRanges).where(eq(cropPriceRanges.cropId, id))).filter((r) => currentUnits.includes(r.unitId));
        await writeCropUnits(tx, id, currentUnits, ranges.map((r) => ({ unitId: r.unitId, minMinor: r.minMinor, maxMinor: r.maxMinor })));
        await recomputeFlagsForCrop(tx, id);
      }
      const unitRows = await tx.select({ u: cropUnits.unitId }).from(cropUnits).where(eq(cropUnits.cropId, id));
      if (after.defaultUnitId && !unitRows.some((r) => r.u === after.defaultUnitId)) throw Invalid('The default unit must be one of the crop units.');
      return { result: after, before, after };
    } catch (e) { return conflictOnDuplicate(e, 'A crop with this name already exists.'); }
  });
}

/* ---------- admin: dropdown extras ---------- */
export async function createExtraDef(ctx: Ctx, raw: unknown) {
  const input = extraDefInput.parse(raw);
  try {
    return await audited(ctx, 'catalog.extra_field.create', 'extra_field_def', null, async (tx) => {
      const [row] = await tx.insert(extraFieldDefs).values(input).returning();
      return { result: row, after: row };
    });
  } catch (e) { return conflictOnDuplicate(e, 'A field with this key already exists.'); }
}

export async function updateExtraDef(ctx: Ctx, id: string, raw: unknown) {
  const patch = extraDefPatch.parse(raw);
  return audited(ctx, 'catalog.extra_field.update', 'extra_field_def', id, async (tx) => {
    const [before] = await tx.select().from(extraFieldDefs).where(eq(extraFieldDefs.id, idSchema.parse(id)));
    if (!before) throw NotFound('Field not found.');
    const [after] = await tx.update(extraFieldDefs).set(patch).where(eq(extraFieldDefs.id, id)).returning();
    return { result: after, before, after };
  });
}

export async function createExtraOption(ctx: Ctx, defId: string, raw: unknown) {
  const input = extraOptionInput.parse(raw);
  try {
    return await audited(ctx, 'catalog.extra_option.create', 'extra_field_option', null, async (tx) => {
      const [def] = await tx.select({ id: extraFieldDefs.id }).from(extraFieldDefs).where(eq(extraFieldDefs.id, idSchema.parse(defId)));
      if (!def) throw NotFound('Field not found.');
      const [row] = await tx.insert(extraFieldOptions).values({ ...input, defId }).returning();
      return { result: row, after: row };
    });
  } catch (e) { return conflictOnDuplicate(e, 'This option already exists.'); }
}

/** Setting active = false only hides the option from NEW listings; old listings keep their value. */
export async function updateExtraOption(ctx: Ctx, id: string, raw: unknown) {
  const patch = extraOptionPatch.parse(raw);
  return audited(ctx, 'catalog.extra_option.update', 'extra_field_option', id, async (tx) => {
    const [before] = await tx.select().from(extraFieldOptions).where(eq(extraFieldOptions.id, idSchema.parse(id)));
    if (!before) throw NotFound('Option not found.');
    const [after] = await tx.update(extraFieldOptions).set(patch).where(eq(extraFieldOptions.id, id)).returning();
    return { result: after, before, after };
  });
}

/* ---------- reads ---------- */
export async function listCategories(includeInactive = false) {
  return db.select().from(cropCategories).where(includeInactive ? undefined : eq(cropCategories.active, true)).orderBy(asc(cropCategories.sortOrder), asc(cropCategories.nameEn));
}

export async function listUnits() {
  return db.select().from(units).orderBy(asc(units.code));
}

export async function listDistricts() {
  return db.select({ id: locations.id, name: locations.name, province: locations.province }).from(locations).where(eq(locations.type, 'district')).orderBy(asc(locations.province), asc(locations.name));
}

/** Crops with their allowed units and price ranges. Buyers and vendors see active crops only. */
export async function listCrops(opts: { categoryId?: string; q?: string; includeInactive?: boolean } = {}) {
  const rows = await db.select().from(crops).where(and(
    opts.includeInactive ? undefined : eq(crops.active, true),
    opts.categoryId ? eq(crops.categoryId, opts.categoryId) : undefined,
    opts.q ? ilike(crops.nameEn, `%${opts.q.replace(/[%_]/g, '')}%`) : undefined,
  )).orderBy(asc(crops.nameEn));
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const cu = await db.select().from(cropUnits).where(inArray(cropUnits.cropId, ids));
  const pr = await db.select().from(cropPriceRanges).where(inArray(cropPriceRanges.cropId, ids));
  return rows.map((r) => ({
    ...r,
    unitIds: cu.filter((x) => x.cropId === r.id).map((x) => x.unitId),
    priceRanges: pr.filter((x) => x.cropId === r.id).map(({ unitId, minMinor, maxMinor }) => ({ unitId, minMinor, maxMinor })),
  }));
}

export async function listExtraFields(includeInactive = false) {
  const defs = await db.select().from(extraFieldDefs).where(includeInactive ? undefined : eq(extraFieldDefs.active, true)).orderBy(asc(extraFieldDefs.sortOrder), asc(extraFieldDefs.label));
  const opts = defs.length
    ? await db.select().from(extraFieldOptions).where(and(inArray(extraFieldOptions.defId, defs.map((d) => d.id)), includeInactive ? undefined : eq(extraFieldOptions.active, true))).orderBy(asc(extraFieldOptions.sortOrder))
    : [];
  return defs.map((d) => ({ ...d, options: opts.filter((o) => o.defId === d.id) }));
}

export async function countCrops(): Promise<number> {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(crops);
  return r.n;
}
