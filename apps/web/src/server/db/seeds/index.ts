// server/db/seed/index.ts
// Idempotent reference-data seed: running it twice changes nothing. Development and tests only.
import { eq, sql } from 'drizzle-orm';
import type { Db } from '../index';
import {
  appSettings, cropCategories, cropUnits, crops, locations, units,
} from '../schema';
import { CATEGORIES, CROPS, DISTRICTS, NIN_RULE_DEFAULT, UNITS } from './data';

export async function seedReferenceData(db: Db) {
  await db.transaction(async (tx) => {
    // districts (type = district, with province)
    for (const d of DISTRICTS) {
      await tx.insert(locations).values({ name: d.name, type: 'district', province: d.province }).onConflictDoNothing();
    }
    // units
    for (const u of UNITS) {
      await tx.insert(units).values({ ...u }).onConflictDoNothing({ target: units.code });
    }
    // categories
    for (const c of CATEGORIES) {
      await tx.insert(cropCategories).values({ ...c }).onConflictDoNothing({ target: cropCategories.key });
    }
    const unitRows = await tx.select().from(units);
    const unitId = new Map(unitRows.map((u) => [u.code, u.id]));
    const catRows = await tx.select().from(cropCategories);
    const catId = new Map(catRows.map((c) => [c.key, c.id]));

    // crops: shelf life values are estimates, flagged for review
    for (const c of CROPS) {
      const categoryId = catId.get(c.category);
      if (!categoryId) throw new Error(`Seed: unknown category ${c.category}`);
      await tx.insert(crops).values({
        nameEn: c.name,
        categoryId,
        shelfLifeDays: c.shelfLifeDays,
        shelfLifeNeedsReview: true,
        defaultUnitId: c.defaultUnit ? unitId.get(c.defaultUnit) : null,
      }).onConflictDoNothing();
    }
    const cropRows = await tx.select({ id: crops.id, name: crops.nameEn }).from(crops);
    const cropId = new Map(cropRows.map((r) => [r.name.toLowerCase(), r.id]));
    for (const c of CROPS) {
      const id = cropId.get(c.name.toLowerCase());
      if (!id) continue;
      for (const code of c.units ?? []) {
        const uid = unitId.get(code);
        if (uid) await tx.insert(cropUnits).values({ cropId: id, unitId: uid }).onConflictDoNothing();
      }
    }

    await tx.insert(appSettings).values({ key: 'nin_rule', value: NIN_RULE_DEFAULT }).onConflictDoNothing({ target: appSettings.key });
  });
}

export async function countSeeded(db: Db) {
  const [d] = await db.select({ n: sql<number>`count(*)::int` }).from(locations).where(eq(locations.type, 'district'));
  const [c] = await db.select({ n: sql<number>`count(*)::int` }).from(crops);
  return { districts: d.n, crops: c.n };
}
