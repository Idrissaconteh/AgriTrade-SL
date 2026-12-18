// server/lib/money.ts
// Money is an integer count of SLE minor units (cents). Never floats (RF-44).
export const MAX_MONEY_MINOR = 100_000_000_000; // 1 billion leones in cents; a sanity limit

export function assertMinor(value: number, label = 'amount'): number {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be an integer number of minor units`);
  return value;
}

/** Display only. 123400 -> "SLE 1,234", 123450 -> "SLE 1,234.50". Never parse this back. */
export function formatSLE(minor: number): string {
  assertMinor(minor);
  const negative = minor < 0;
  const abs = Math.abs(minor);
  const whole = Math.floor(abs / 100);
  const cents = abs % 100;
  const grouped = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const text = cents === 0 ? grouped : `${grouped}.${cents.toString().padStart(2, '0')}`;
  return `${negative ? '-' : ''}SLE ${text}`;
}

/** Percentage of an amount with integers only, rounded down. percent is in basis points (100 = 1%). */
export function percentOfBps(amountMinor: number, bps: number): number {
  assertMinor(amountMinor);
  assertMinor(bps, 'bps');
  return Math.floor((amountMinor * bps) / 10_000);
}
