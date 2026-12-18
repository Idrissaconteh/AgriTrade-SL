// server/feed/config.ts
// All feed weights in one place so they can be tuned without touching the logic (content/feed-workflow/01).
// Score = base_score + NEARNESS * nearness + INTEREST * interest, where
// base_score = FRESHNESS * freshness + TRUST * trust + QUALITY * quality + newVendorBoost - complaintPenalty.
export const FEED = {
  weights: { freshness: 0.35, nearness: 0.25, interest: 0.20, trust: 0.10, quality: 0.10 },
  nearness: { sameDistrict: 1.0, sameProvince: 0.5, elsewhere: 0.2, unknown: 0.5 },
  newVendor: { maxBoost: 0.05, fadeDays: 14, maxListings: 5 },
  complaint: { perUpheld: 0.05, max: 0.15 },
  quality: { photos: 0.4, description: 0.2, extras: 0.2, normalPrice: 0.2 },
  trust: { verifiedBonus: 0.05, neutral: 0.5 },
  diversify: { maxInRow: 2, maxSameCropIn10: 3, minCandidates: 10 },
  promoSlots: [3, 10] as const,                 // 1-based positions inside a page
  pageSize: 20,
  maxPageSize: 30,
  fewLeftUnits: 3,                              // "Few left" when this many units or fewer remain
  eventWeights: { view: 1, save: 3, cart_add: 4, contact: 2, purchase: 8, share: 2 } as Record<string, number>,
  eventScoreDivisor: 10,                        // interest = min(1, sum of event weights / 10)
  eventKeepDays: 90,
  affinityWindowDays: 30,
  popularityWindowDays: 7,
  baseScoreMaxAgeMinutes: 55,
} as const;

export type EventType = 'view' | 'save' | 'cart_add' | 'contact' | 'purchase' | 'share';

// Ratings and Top Seller (content/feed-workflow/04-ratings-top-seller.md). Thresholds are config, not hard-coded rules.
export const RATINGS = {
  priorMean: 4.0,                 // Bayesian prior m
  priorWeight: 5,                 // Bayesian weight C
  topSeller: { minRatings: 10, minRaters: 5, minAverage: 4.5, noUpheldDays: 30 },
  editDays: 7,                    // a buyer can change a rating for 7 days
  maxWritesPerDay: 10,            // rating writes per buyer per day
  commentMax: 500,
  burst: { fiveStar: 5, windowHours: 24, accountAgeDays: 14 },
  reports: { perDay: 10, strictPerDay: 1, strictAfterDismissed: 5, dismissedWindowDays: 30 },
} as const;
