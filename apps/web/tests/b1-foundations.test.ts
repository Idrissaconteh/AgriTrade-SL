import { beforeEach, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { resetAndSeed, resetDb, db } from './helpers/db';
import { countSeeded, seedReferenceData } from '@/server/db/seeds';
import { cropCategories, cropPriceRanges, crops, locations, units } from '@/server/db/schema';
import { addDays, advanceClock, daysBetween, expiryFromHarvest, harvestDateFromDaysAgo, now, setClock, toDateString } from '@/server/lib/time';
import { formatSLE, percentOfBps } from '@/server/lib/money';
import { formatQuantity, toStored } from '@/server/lib/quantity';
import { moneyMinor, normalizePhone, passwordSchema, phoneSchema, quantityStored, reasonSchema } from '@/server/lib/schemas';

describe('time helper and fake clock (RF-25)', () => {
  it('freezes and advances the clock', () => {
    setClock('2026-10-01T10:00:00Z');
    expect(now().toISOString()).toBe('2026-10-01T10:00:00.000Z');
    advanceClock(3_600_000);
    expect(now().toISOString()).toBe('2026-10-01T11:00:00.000Z');
    setClock(null);
    expect(Math.abs(now().getTime() - Date.now())).toBeLessThan(1000);
  });
  it('works out harvest dates and expiry at the day boundary', () => {
    setClock('2026-10-01T23:59:59Z');
    expect(harvestDateFromDaysAgo(0)).toBe('2026-10-01');
    expect(harvestDateFromDaysAgo(2)).toBe('2026-09-29');
    expect(expiryFromHarvest('2026-09-29', 4).toISOString()).toBe('2026-10-03T00:00:00.000Z');
    expect(daysBetween(new Date('2026-09-29T23:00:00Z'), new Date('2026-10-01T01:00:00Z'))).toBe(2);
    expect(toDateString(addDays(new Date('2026-12-31T12:00:00Z'), 1))).toBe('2027-01-01');
    setClock(null);
  });
});

describe('money and quantity (RF-44, RF-28)', () => {
  it('formats whole leones for display and never uses floats', () => {
    expect(formatSLE(123400)).toBe('SLE 1,234');
    expect(formatSLE(123450)).toBe('SLE 1,234.50');
    expect(formatSLE(5)).toBe('SLE 0.05');
    expect(() => formatSLE(10.5)).toThrow();
  });
  it('does percentage maths with integers, rounded down', () => {
    expect(percentOfBps(10_000, 250)).toBe(250);
    expect(percentOfBps(999, 333)).toBe(33);
  });
  it('rejects decimal money and bad quantities in Zod', () => {
    expect(moneyMinor.safeParse(1500).success).toBe(true);
    expect(moneyMinor.safeParse(15.5).success).toBe(false);
    expect(moneyMinor.safeParse(0).success).toBe(false);
    expect(moneyMinor.safeParse(-1).success).toBe(false);
    expect(quantityStored.safeParse(250).success).toBe(true);
    expect(quantityStored.safeParse(2.5).success).toBe(false);
    expect(quantityStored.safeParse(-1).success).toBe(false);
  });
  it('stores kg in hundredths and bags as whole numbers', () => {
    expect(toStored(2.5, 100)).toBe(250);
    expect(formatQuantity(250, 100)).toBe('2.5');
    expect(toStored(3, 1)).toBe(3);
    expect(() => toStored(2.5, 1)).toThrow();
    expect(() => toStored(2.505, 100)).toThrow();
  });
});

describe('input schemas', () => {
  it('normalises Sierra Leone phone numbers', () => {
    expect(normalizePhone('+232 76 123456')).toBe('+23276123456');
    expect(normalizePhone('076123456')).toBe('+23276123456');
    expect(normalizePhone('23276123456')).toBe('+23276123456');
    expect(normalizePhone('12345')).toBeNull();
    expect(phoneSchema.safeParse('abc').success).toBe(false);
  });
  it('checks passwords and reasons', () => {
    expect(passwordSchema.safeParse('short').success).toBe(false);
    expect(passwordSchema.safeParse('Password123').success).toBe(false); // common
    expect(passwordSchema.safeParse('a-long-random-pass').success).toBe(true);
    expect(reasonSchema.safeParse('too short').success).toBe(false);
    expect(reasonSchema.safeParse('A clear reason here').success).toBe(true);
  });
});

describe('seed data (RF-39) and constraints (RF-29)', () => {
  beforeEach(resetAndSeed);

  it('seeds 16 districts with provinces, 4 units, about 50 crops flagged for review', async () => {
    const seeded = await countSeeded(db);
    expect(seeded.districts).toBe(16);
    expect(seeded.crops).toBeGreaterThanOrEqual(48);
    const kambia = await db.select().from(locations).where(sql`${locations.name} = 'Kambia'`);
    expect(kambia[0].province).toBe('North West');
    expect((await db.select().from(units)).map((u) => u.code).sort()).toEqual(['bag', 'kg', 'lb', 'set']);
    const unreviewed = await db.select().from(crops).where(sql`${crops.shelfLifeNeedsReview} = false`);
    expect(unreviewed).toHaveLength(0);
  });

  it('is safe to run twice', async () => {
    const before = await countSeeded(db);
    await seedReferenceData(db);
    expect(await countSeeded(db)).toEqual(before);
    expect((await db.select().from(cropCategories)).length).toBe(9);
  });

  it('refuses a crop with a duplicate name (any case) or a shelf life outside 1 to 365', async () => {
    const [cat] = await db.select().from(cropCategories).limit(1);
    await expect(db.insert(crops).values({ nameEn: 'MANGO', categoryId: cat.id, shelfLifeDays: 5 })).rejects.toThrow();
    await expect(db.insert(crops).values({ nameEn: 'Test crop', categoryId: cat.id, shelfLifeDays: 0 })).rejects.toThrow();
    await expect(db.insert(crops).values({ nameEn: 'Test crop', categoryId: cat.id, shelfLifeDays: 400 })).rejects.toThrow();
  });

  it('refuses bad price ranges and bad unit scales', async () => {
    const [crop] = await db.select().from(crops).limit(1);
    const [unit] = await db.select().from(units).limit(1);
    await expect(db.insert(cropPriceRanges).values({ cropId: crop.id, unitId: unit.id, minMinor: 0, maxMinor: 100 })).rejects.toThrow();
    await expect(db.insert(cropPriceRanges).values({ cropId: crop.id, unitId: unit.id, minMinor: 500, maxMinor: 100 })).rejects.toThrow();
    await expect(db.insert(units).values({ code: 'tin', name: 'Tin', scale: 10 })).rejects.toThrow();
  });
});

describe('reset helper', () => {
  it('empties the tables', async () => {
    await resetDb();
    expect((await countSeeded(db)).crops).toBe(0);
  });
});
