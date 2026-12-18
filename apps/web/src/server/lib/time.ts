// server/lib/time.ts
// All date maths lives here so tests can use a fake clock (RF-25). Times are UTC.
let fixedNow: Date | null = null;

/** Current time. Tests call setClock() to freeze or move it. */
export function now(): Date {
  return fixedNow ? new Date(fixedNow.getTime()) : new Date();
}

/** Freeze the clock at a date, or pass null to use the real time again. Tests only. */
export function setClock(date: Date | string | null): void {
  fixedNow = date === null ? null : new Date(date);
}

export function advanceClock(ms: number): void {
  fixedNow = new Date(now().getTime() + ms);
}

const MIN = 60_000;
const DAY = 86_400_000;

export const addMinutes = (d: Date, n: number) => new Date(d.getTime() + n * MIN);
export const addHours = (d: Date, n: number) => new Date(d.getTime() + n * 60 * MIN);
export const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);

/** Midnight UTC of the same day. */
export function startOfUtcDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/** Whole days from a to b (b later than a gives a positive number), by UTC calendar day. */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((startOfUtcDay(b).getTime() - startOfUtcDay(a).getTime()) / DAY);
}

/** 'YYYY-MM-DD' in UTC, the format Postgres `date` columns use. */
export function toDateString(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** The harvest date for "harvested N days ago" (0 means today). */
export function harvestDateFromDaysAgo(daysAgo: number, at: Date = now()): string {
  return toDateString(addDays(startOfUtcDay(at), -daysAgo));
}

/** Expiry moment = harvest date (UTC midnight) + shelf life days. */
export function expiryFromHarvest(harvestedOn: string, shelfLifeDays: number): Date {
  return addDays(new Date(`${harvestedOn}T00:00:00.000Z`), shelfLifeDays);
}
