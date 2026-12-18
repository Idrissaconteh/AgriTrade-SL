// server/lib/quantity.ts
// Stored integer = shown quantity x unit scale. kg and lb have scale 100 (2.5 kg is stored as 250);
// bag and set have scale 1 (whole numbers only). Conversion for display happens only here.
export const MAX_QUANTITY_STORED = 100_000_000;

export function toStored(shown: number, scale: number): number {
  if (!Number.isFinite(shown) || shown < 0) throw new RangeError('quantity must be a non-negative number');
  const stored = Math.round(shown * scale);
  // Reject more decimals than the unit allows (a bag cannot be 2.5, a kg cannot be 2.505)
  if (Math.abs(stored / scale - shown) > 1e-9) throw new RangeError('too many decimal places for this unit');
  return stored;
}

export function fromStored(stored: number, scale: number): number {
  if (!Number.isSafeInteger(stored)) throw new RangeError('stored quantity must be an integer');
  return stored / scale;
}

/** "2.5" for 250 at scale 100, "3" for 3 at scale 1. Display only. */
export function formatQuantity(stored: number, scale: number): string {
  const shown = fromStored(stored, scale);
  return scale === 1 ? String(shown) : shown.toFixed(2).replace(/\.?0+$/, '');
}
