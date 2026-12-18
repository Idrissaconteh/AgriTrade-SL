// server/lib/freshness.ts
// Freshness comes from the harvest date and the crop's shelf life, never from the vendor's choice.
// Labels: Fresh (ratio > 0.66), Good (> 0.33), Sell soon (> 0), Expired (<= 0). See content/feed-workflow/03-freshness.md.
import { now } from './time';

export type FreshnessLabel = 'fresh' | 'good' | 'sell_soon' | 'expired';

const DAY_MS = 86_400_000;

export interface Freshness {
  label: FreshnessLabel;
  /** Whole days left, rounded up, 0 when expired. The app shows "about N days left", never the ratio. */
  daysLeft: number;
  ratio: number;
}

export function freshness(expiresAt: Date, shelfLifeDays: number, at: Date = now()): Freshness {
  const msLeft = expiresAt.getTime() - at.getTime();
  const ratio = Math.min(1, Math.max(0, msLeft / (shelfLifeDays * DAY_MS)));
  const label: FreshnessLabel = msLeft <= 0 ? 'expired' : ratio > 0.66 ? 'fresh' : ratio > 0.33 ? 'good' : 'sell_soon';
  return { label, daysLeft: msLeft <= 0 ? 0 : Math.ceil(msLeft / DAY_MS), ratio };
}

/** Default shelf life for an "Other" crop until an admin maps it to a real crop. */
export const OTHER_CROP_SHELF_LIFE_DAYS = 3;
