// server/db/schema.ts
// Tables for phases B1 to B4 (see agritrade-context/context/ptd.md sections 3.5 and 13).
// Money columns end in `_minor` (integer SLE minor units). Times are UTC.
import {
  pgTable, pgEnum, uuid, text, integer, bigint, numeric, timestamp, boolean, jsonb, primaryKey, date, doublePrecision,
  index, uniqueIndex, check, type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/* ---------- enums ---------- */
export const profileRole      = pgEnum('profile_role', ['buyer', 'vendor', 'admin']);
export const verifyEnum       = pgEnum('verification_level', ['unverified', 'verified']);
export const userStatus       = pgEnum('user_status', ['active', 'suspended', 'blocked', 'deactivated']);
export const locationType     = pgEnum('location_type', ['district', 'chiefdom', 'town']);
export const onboardingStatus = pgEnum('onboarding_status', ['incomplete', 'complete']);
export const adminLevel       = pgEnum('admin_level', ['super_admin', 'admin']);
export const reviewStatus     = pgEnum('vendor_review_status', ['incomplete', 'pending_review', 'approved', 'rejected']);
export const storeStatus      = pgEnum('store_status', ['active', 'hidden', 'suspended']);
export const cropRequestStatus = pgEnum('crop_request_status', ['pending', 'approved', 'rejected', 'duplicate']);
export const channelEnum      = pgEnum('notification_channel', ['in_app', 'push']); // 'sms' added later
export const listingStatus    = pgEnum('listing_status', ['draft', 'active', 'paused', 'sold_out', 'expired', 'removed', 'hidden_by_admin']);
export const optionStatus     = pgEnum('listing_option_status', ['active', 'sold_out', 'hidden']);
export const promoType        = pgEnum('promo_type', ['banner', 'sponsored_listing', 'store_spotlight']);
export const promoStatus      = pgEnum('promo_status', ['draft', 'scheduled', 'active', 'paused', 'ended']);
export const orderStatus      = pgEnum('order_status', ['pending_payment', 'paid', 'fulfilled', 'completed', 'expired', 'cancelled', 'disputed', 'refund_pending', 'refunded', 'paid_needs_review']);
export const discountScope    = pgEnum('discount_scope', ['platform', 'store']);
export const discountKind     = pgEnum('discount_kind', ['percent', 'fixed']);
export const discountStatus   = pgEnum('discount_status', ['active', 'paused']);
export const complaintStatus  = pgEnum('complaint_status', ['open', 'upheld', 'dismissed']);
export const reportTarget     = pgEnum('report_target', ['listing', 'vendor', 'rating', 'buyer']);
export const reportReason     = pgEnum('report_reason', ['fake', 'unsafe', 'not_fresh', 'abusive', 'other']);
export const reportStatus     = pgEnum('report_status', ['open', 'actioned', 'dismissed']);
export const assistantMessageRole = pgEnum('assistant_message_role', ['user', 'assistant']);
export const supportCaseStatus = pgEnum('support_case_status', ['open', 'in_progress', 'resolved', 'closed']);

/* ---------- reference data ---------- */
export const locations = pgTable('locations', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  type: locationType('type').notNull(),
  parentId: uuid('parent_id').references((): AnyPgColumn => locations.id),
  province: text('province'),                              // set on district rows
}, (t) => [
  index('locations_parent_idx').on(t.parentId),
  uniqueIndex('locations_district_name_idx').on(t.name).where(sql`${t.type} = 'district'`),
]);

export const units = pgTable('units', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),                  // 'kg', 'lb', 'bag', 'set'
  name: text('name').notNull(),
  approxKg: numeric('approx_kg', { precision: 8, scale: 2 }), // null if not weight-based
  scale: integer('scale').notNull().default(1),            // stored integer = shown quantity x scale
  requiresPieces: boolean('requires_pieces').notNull().default(false), // 'set' needs pieces per set
}, (t) => [check('units_scale_ok', sql`${t.scale} IN (1, 100)`)]);

export const markets = pgTable('markets', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  locationId: uuid('location_id').notNull().references(() => locations.id),
});

export const cropCategories = pgTable('crop_categories', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  nameEn: text('name_en').notNull(),
  nameKrio: text('name_krio'),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
});

export const crops = pgTable('crops', {
  id: uuid('id').primaryKey().defaultRandom(),
  nameEn: text('name_en').notNull(),
  nameKrio: text('name_krio'),
  categoryId: uuid('category_id').notNull().references(() => cropCategories.id),
  shelfLifeDays: integer('shelf_life_days').notNull(),
  shelfLifeNeedsReview: boolean('shelf_life_needs_review').notNull().default(true), // RF-39
  defaultUnitId: uuid('default_unit_id').references(() => units.id),
  typicalPiecesPerSet: integer('typical_pieces_per_set'),
  photoUrl: text('photo_url'),
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('crops_name_en_lower_idx').on(sql`lower(${t.nameEn})`),
  index('crops_category_idx').on(t.categoryId),
  index('crops_name_trgm_idx').using('gin', t.nameEn.op('gin_trgm_ops')),
  check('crops_shelf_life_ok', sql`${t.shelfLifeDays} BETWEEN 1 AND 365`),
  check('crops_pieces_ok', sql`${t.typicalPiecesPerSet} IS NULL OR ${t.typicalPiecesPerSet} > 0`),
]);

export const cropUnits = pgTable('crop_units', {
  cropId: uuid('crop_id').notNull().references(() => crops.id, { onDelete: 'cascade' }),
  unitId: uuid('unit_id').notNull().references(() => units.id),
}, (t) => [primaryKey({ columns: [t.cropId, t.unitId] })]);

export const cropPriceRanges = pgTable('crop_price_ranges', {
  cropId: uuid('crop_id').notNull().references(() => crops.id, { onDelete: 'cascade' }),
  unitId: uuid('unit_id').notNull().references(() => units.id),
  minMinor: integer('min_minor').notNull(),
  maxMinor: integer('max_minor').notNull(),
  needsReview: boolean('needs_review').notNull().default(true),
}, (t) => [
  primaryKey({ columns: [t.cropId, t.unitId] }),
  check('crop_price_range_ok', sql`${t.minMinor} > 0 AND ${t.maxMinor} >= ${t.minMinor}`),
]);

export const extraFieldDefs = pgTable('extra_field_defs', {
  id: uuid('id').primaryKey().defaultRandom(),
  key: text('key').notNull().unique(),
  label: text('label').notNull(),
  appliesToCategoryId: uuid('applies_to_category_id').references(() => cropCategories.id),
  appliesToCropId: uuid('applies_to_crop_id').references(() => crops.id),
  required: boolean('required').notNull().default(false),
  active: boolean('active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const extraFieldOptions = pgTable('extra_field_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  defId: uuid('def_id').notNull().references(() => extraFieldDefs.id, { onDelete: 'cascade' }),
  value: text('value').notNull(),
  label: text('label').notNull(),
  sortOrder: integer('sort_order').notNull().default(0),
  active: boolean('active').notNull().default(true),
}, (t) => [uniqueIndex('extra_field_options_value_idx').on(t.defId, t.value)]);

/* ---------- identity ---------- */
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  phone: text('phone').unique(),                           // E.164 +232..., unique when set
  email: text('email').unique(),                           // lower case, unique when set (Q28: optional)
  passwordHash: text('password_hash').notNull(),
  googleSub: text('google_sub').unique(),                  // Google account id, set when the person signs in with Google
  verificationLevel: verifyEnum('verification_level').notNull().default('unverified'),
  status: userStatus('status').notNull().default('active'),
  suspendedUntil: ts('suspended_until'),
  statusReason: text('status_reason'),
  emailVerifiedAt: ts('email_verified_at'),
  mustChangePassword: boolean('must_change_password').notNull().default(false),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  lastLoginAt: ts('last_login_at'),
  language: text('language').notNull().default('en'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  check('users_login_id_ok', sql`${t.email} IS NOT NULL OR ${t.phone} IS NOT NULL`),
  check('users_email_lower', sql`${t.email} IS NULL OR ${t.email} = lower(${t.email})`),
  check('users_failed_logins_ok', sql`${t.failedLogins} >= 0`),
]);

export const profiles = pgTable('profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: profileRole('role').notNull(),
  displayName: text('display_name').notNull(),
  districtId: uuid('district_id').references(() => locations.id),
  onboardingStatus: onboardingStatus('onboarding_status').notNull().default('incomplete'),
  interestCategoryIds: uuid('interest_category_ids').array(),   // buyer interests (optional)
  buyerType: text('buyer_type'),
  businessName: text('business_name'),
  cooperative: text('cooperative'),
  registeredById: uuid('registered_by_id').references(() => users.id), // agent, if assisted (deferred)
  consentRecordedAt: ts('consent_recorded_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('profiles_user_role_idx').on(t.userId, t.role)]);

export const adminProfiles = pgTable('admin_profiles', {
  profileId: uuid('profile_id').primaryKey().references(() => profiles.id, { onDelete: 'cascade' }),
  level: adminLevel('level').notNull().default('admin'),
  permissions: text('permissions').array().notNull().default(sql`'{}'::text[]`),
  createdBy: uuid('created_by').references(() => users.id),
});

// Web admin sessions (cookie). Mobile uses refresh_tokens.
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),       // sha256 of the opaque token
  client: text('client').notNull().default('web'),
  deviceLabel: text('device_label'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
  expiresAt: ts('expires_at').notNull(),
  revokedAt: ts('revoked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('sessions_user_idx').on(t.userId)]);

export const refreshTokens = pgTable('refresh_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  familyId: uuid('family_id').notNull(),                  // one family per device login
  tokenHash: text('token_hash').notNull().unique(),
  deviceLabel: text('device_label'),
  usedAt: ts('used_at'),                                  // set when rotated; reuse of a used token revokes the family
  revokedAt: ts('revoked_at'),
  expiresAt: ts('expires_at').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('refresh_tokens_user_idx').on(t.userId), index('refresh_tokens_family_idx').on(t.familyId)]);

export const passwordResetTokens = pgTable('password_reset_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('password_reset_user_idx').on(t.userId)]);

export const emailVerificationTokens = pgTable('email_verification_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  tokenHash: text('token_hash').notNull().unique(),
  expiresAt: ts('expires_at').notNull(),
  usedAt: ts('used_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('email_verification_user_idx').on(t.userId)]);

// Database-backed rate limits (no Redis). kind: login | signup | forgot | verify | refresh
export const loginAttempts = pgTable('login_attempts', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  identifier: text('identifier'),
  ip: text('ip'),
  success: boolean('success').notNull().default(false),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('login_attempts_ip_idx').on(t.kind, t.ip, t.createdAt),
  index('login_attempts_ident_idx').on(t.kind, t.identifier, t.createdAt),
]);

/* ---------- vendors and stores ---------- */
export const vendorProfiles = pgTable('vendor_profiles', {
  profileId: uuid('profile_id').primaryKey().references(() => profiles.id, { onDelete: 'cascade' }),
  ninEncrypted: text('nin_encrypted'),
  ninHash: text('nin_hash').unique(),                     // blind index; stays reserved for blocked users (RF-17)
  ninLast3: text('nin_last3'),
  ninConsentAt: ts('nin_consent_at'),
  reviewStatus: reviewStatus('review_status').notNull().default('incomplete'),
  submittedAt: ts('submitted_at'),
  reviewedBy: uuid('reviewed_by').references(() => users.id),
  reviewedAt: ts('reviewed_at'),
  rejectionReason: text('rejection_reason'),
});

export const stores = pgTable('stores', {
  id: uuid('id').primaryKey().defaultRandom(),
  vendorProfileId: uuid('vendor_profile_id').notNull().unique().references(() => vendorProfiles.profileId, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  description: text('description'),
  districtId: uuid('district_id').notNull().references(() => locations.id),
  address: text('address'),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  locationLabel: text('location_label'),
  locationConfidence: integer('location_confidence'),
  locationPrecision: text('location_precision'),
  locationSource: text('location_source'),
  locationUpdatedAt: ts('location_updated_at'),
  locationApprovedAt: ts('location_approved_at'),
  locationApprovedBy: uuid('location_approved_by').references(() => users.id),
  logoUrl: text('logo_url'),
  bannerUrl: text('banner_url'),
  status: storeStatus('status').notNull().default('hidden'),   // hidden until the vendor is approved
  verified: boolean('verified').notNull().default(false),      // admin Verified badge
  offersPickup: boolean('offers_pickup').notNull().default(true),     // buyer collects in person (the default)
  offersDelivery: boolean('offers_delivery').notNull().default(false), // the vendor delivers
  monimeAccountId: text('monime_account_id').unique(),                  // this vendor's own Monime financial account (wallet), made when they are approved
  deliveryFeeMinor: integer('delivery_fee_minor'),                      // the vendor's own flat delivery fee (SLE minor units, 0 = free); null until set
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('stores_district_idx').on(t.districtId), index('stores_name_trgm_idx').using('gin', t.name.op('gin_trgm_ops')),
  check('stores_latitude_ok', sql`${t.latitude} IS NULL OR ${t.latitude} BETWEEN -90 AND 90`),
  check('stores_longitude_ok', sql`${t.longitude} IS NULL OR ${t.longitude} BETWEEN -180 AND 180`),
  check('stores_location_confidence_ok', sql`${t.locationConfidence} IS NULL OR ${t.locationConfidence} BETWEEN 0 AND 100`),
  check('stores_delivery_fee_ok', sql`${t.deliveryFeeMinor} IS NULL OR ${t.deliveryFeeMinor} >= 0`),
  check('stores_delivery_needs_fee', sql`${t.offersDelivery} = false OR ${t.deliveryFeeMinor} IS NOT NULL`),   // a store cannot deliver without a fee
]);

/* ---------- crop requests ---------- */
export const cropRequests = pgTable('crop_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  vendorProfileId: uuid('vendor_profile_id').notNull().references(() => vendorProfiles.profileId),
  name: text('name').notNull(),
  categoryGuessId: uuid('category_guess_id').references(() => cropCategories.id),
  note: text('note'),
  photoUrl: text('photo_url'),
  status: cropRequestStatus('status').notNull().default('pending'),
  adminUserId: uuid('admin_user_id').references(() => users.id),
  decisionNote: text('decision_note'),
  createdCropId: uuid('created_crop_id').references(() => crops.id),
  duplicateOfCropId: uuid('duplicate_of_crop_id').references(() => crops.id),
  createdAt: ts('created_at').notNull().defaultNow(),
  decidedAt: ts('decided_at'),
}, (t) => [index('crop_requests_status_idx').on(t.status, t.createdAt), index('crop_requests_vendor_idx').on(t.vendorProfileId)]);

/* ---------- system ---------- */
export const adminAuditLog = pgTable('admin_audit_log', {
  id: uuid('id').primaryKey().defaultRandom(),
  adminUserId: uuid('admin_user_id').references(() => users.id),
  action: text('action').notNull(),                        // e.g. 'vendor.approve'
  targetType: text('target_type').notNull(),
  targetId: text('target_id'),
  reason: text('reason'),
  before: jsonb('before'),                                 // never NIN, tokens or passwords
  after: jsonb('after'),
  ip: text('ip'),
  userAgent: text('user_agent'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('audit_admin_idx').on(t.adminUserId, t.createdAt), index('audit_target_idx').on(t.targetType, t.targetId)]);
// Append-only: a database trigger (see the migration) refuses UPDATE and DELETE (RF-34).

export const notifications = pgTable('notifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  channel: channelEnum('channel').notNull().default('in_app'),
  type: text('type').notNull(),                            // 'vendor_approved', 'crop_request_approved', ...
  payload: jsonb('payload').notNull().default({}),
  readAt: ts('read_at'),
  pushedAt: ts('pushed_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('notif_user_idx').on(t.userId, t.readAt)]);

// System configuration. One row per setting; the list of known settings, their limits and defaults lives in
// server/lib/settingsRegistry.ts. Changes are made by admins (permission settings.manage) and audited.
export const appSettings = pgTable('app_settings', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  updatedByUserId: uuid('updated_by_user_id').references(() => users.id),
});

export const jobRuns = pgTable('job_runs', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  startedAt: ts('started_at').notNull().defaultNow(),
  finishedAt: ts('finished_at'),
  status: text('status').notNull().default('running'),     // running | ok | error | skipped
  rowsAffected: integer('rows_affected'),
  error: text('error'),
}, (t) => [index('job_runs_name_idx').on(t.name, t.startedAt)]);

/* ---------- listings, stock and freshness (B5) ---------- */
export const listings = pgTable('listings', {
  id: uuid('id').primaryKey().defaultRandom(),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  cropId: uuid('crop_id').references(() => crops.id),
  customCropName: text('custom_crop_name'),                // "Other" crop until an admin maps it (RF-11)
  districtId: uuid('district_id').notNull().references(() => locations.id),
  shelfLifeDays: integer('shelf_life_days').notNull(),     // copied from the crop (3 for "Other")
  harvestedOn: date('harvested_on').notNull(),
  expiresAt: ts('expires_at').notNull(),                   // harvested_on + shelf life, UTC
  description: text('description'),
  status: listingStatus('status').notNull().default('draft'),
  baseScore: doublePrecision('base_score').notNull().default(0), // maintained by the feed (B6)
  priceFlag: boolean('price_flag').notNull().default(false),     // price far from the usual range (RF-06)
  publishedAt: ts('published_at'),
  lastConfirmedAt: ts('last_confirmed_at'),
  promptCount: integer('prompt_count').notNull().default(0),     // unanswered "still available?" prompts
  lastPromptAt: ts('last_prompt_at'),
  sellSoonNoticeAt: ts('sell_soon_notice_at'),
  baseScoreAt: ts('base_score_at'),                        // when base_score was last worked out
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('listings_status_expires_idx').on(t.status, t.expiresAt),
  index('listings_store_idx').on(t.storeId),
  index('listings_crop_idx').on(t.cropId),
  index('listings_custom_name_trgm_idx').using('gin', t.customCropName.op('gin_trgm_ops')),
  index('listings_feed_idx').on(t.baseScore, t.id).where(sql`${t.status} = 'active'`),
  check('listings_crop_or_custom', sql`(${t.cropId} IS NOT NULL) <> (${t.customCropName} IS NOT NULL)`),
  check('listings_shelf_life_ok', sql`${t.shelfLifeDays} BETWEEN 1 AND 365`),
  check('listings_description_len', sql`${t.description} IS NULL OR char_length(${t.description}) <= 1000`),
]);

export const listingOptions = pgTable('listing_options', {
  id: uuid('id').primaryKey().defaultRandom(),
  listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
  unitId: uuid('unit_id').notNull().references(() => units.id),
  priceMinor: integer('price_minor').notNull(),            // SLE minor units per unit, > 0
  quantityAvailable: integer('quantity_available').notNull().default(0), // scaled integer (kg x100)
  minOrderQty: integer('min_order_qty').notNull(),         // scaled integer
  piecesPerSet: integer('pieces_per_set'),                 // sets only
  note: text('note'),
  status: optionStatus('status').notNull().default('active'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('listing_options_unit_idx').on(t.listingId, t.unitId),
  check('listing_options_price_ok', sql`${t.priceMinor} > 0`),
  check('listing_options_qty_ok', sql`${t.quantityAvailable} >= 0`),
  check('listing_options_min_ok', sql`${t.minOrderQty} >= 1`),
  check('listing_options_pieces_ok', sql`${t.piecesPerSet} IS NULL OR ${t.piecesPerSet} > 0`),
]);

export const listingPhotos = pgTable('listing_photos', {
  id: uuid('id').primaryKey().defaultRandom(),
  listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
  // A photo is either a file we stored (keys, size) or a link to an image the vendor hosts elsewhere (external_url). Never both.
  storageKey: text('storage_key'),                         // random file name, never the client's
  thumbKey: text('thumb_key'),
  externalUrl: text('external_url'),                       // https link; the phone loads it directly, the server never fetches it
  sortOrder: integer('sort_order').notNull().default(0),   // 0 is the cover
  bytes: integer('bytes'),
  width: integer('width'),
  height: integer('height'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('listing_photos_listing_idx').on(t.listingId, t.sortOrder),
  check('listing_photos_order_ok', sql`${t.sortOrder} BETWEEN 0 AND 4`),
  check('listing_photos_source_ok', sql`(${t.externalUrl} IS NOT NULL) <> (${t.storageKey} IS NOT NULL)`),
]);

export const listingExtraValues = pgTable('listing_extra_values', {
  listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
  defId: uuid('def_id').notNull().references(() => extraFieldDefs.id),
  optionId: uuid('option_id').notNull().references(() => extraFieldOptions.id),
}, (t) => [primaryKey({ columns: [t.listingId, t.defId] })]);

// Every listing change worth remembering (harvest edits, confirmations, auto-pause).
export const listingEvents = pgTable('listing_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id').references(() => users.id),
  type: text('type').notNull(),
  detail: jsonb('detail'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('listing_events_listing_idx').on(t.listingId, t.createdAt)]);

// Ledger: quantity_available always equals the sum of its movements (checked by a test).
export const stockMovements = pgTable('stock_movements', {
  id: uuid('id').primaryKey().defaultRandom(),
  optionId: uuid('option_id').notNull().references(() => listingOptions.id, { onDelete: 'cascade' }),
  change: integer('change').notNull(),
  reason: text('reason').notNull(),                        // initial | vendor_edit | hold | hold_release | sale | refund_restock | expiry_writeoff
  referenceId: uuid('reference_id'),                       // order or hold id
  actorUserId: uuid('actor_user_id').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('stock_movements_option_idx').on(t.optionId, t.createdAt)]);

// Unpaid stock held for 15 minutes. Orders (B8) create them; the expire-holds job and lazy release free them.
export const stockHolds = pgTable('stock_holds', {
  id: uuid('id').primaryKey().defaultRandom(),
  optionId: uuid('option_id').notNull().references(() => listingOptions.id, { onDelete: 'cascade' }),
  quantity: integer('quantity').notNull(),
  orderId: uuid('order_id').references((): AnyPgColumn => orders.id),
  expiresAt: ts('expires_at').notNull(),
  releasedAt: ts('released_at'),                           // set when returned to stock (expiry or cancel)
  consumedAt: ts('consumed_at'),                           // set when the order is paid (B8)
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('stock_holds_open_idx').on(t.expiresAt).where(sql`${t.releasedAt} IS NULL AND ${t.consumedAt} IS NULL`),
  index('stock_holds_option_idx').on(t.optionId),
  check('stock_holds_qty_ok', sql`${t.quantity} > 0`),
]);

/* ---------- feed, events, promotions (B6) ---------- */
// Feed interest events. Kept 90 days, for ranking only. NOT the study table (usage_events), see D33.
export const userEvents = pgTable('user_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  listingId: uuid('listing_id').references(() => listings.id, { onDelete: 'set null' }),
  cropId: uuid('crop_id').references(() => crops.id, { onDelete: 'set null' }),
  storeId: uuid('store_id').references(() => stores.id, { onDelete: 'set null' }),
  eventType: text('event_type').notNull(),                 // view | save | cart_add | contact | purchase | share
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('user_events_buyer_idx').on(t.buyerUserId, t.createdAt), index('user_events_created_idx').on(t.createdAt)]);

// How much a buyer cares about a crop, 0 to 1 (the feed "interest" part).
export const buyerCropAffinity = pgTable('buyer_crop_affinity', {
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  cropId: uuid('crop_id').notNull().references(() => crops.id, { onDelete: 'cascade' }),
  score: doublePrecision('score').notNull().default(0),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.buyerUserId, t.cropId] }), check('affinity_score_ok', sql`${t.score} BETWEEN 0 AND 1`)]);

// Popularity over the last 7 days, used for new buyers with no history.
export const cropPopularity = pgTable('crop_popularity', {
  cropId: uuid('crop_id').primaryKey().references(() => crops.id, { onDelete: 'cascade' }),
  score: doublePrecision('score').notNull().default(0),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [check('popularity_score_ok', sql`${t.score} BETWEEN 0 AND 1`)]);

export const buyerBlocks = pgTable('buyer_blocks', {
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  storeId: uuid('store_id').notNull().references(() => stores.id, { onDelete: 'cascade' }),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.buyerUserId, t.storeId] })]);

// One row per store. Rating numbers come from B7; the feed already reads this table.
export const vendorStats = pgTable('vendor_stats', {
  storeId: uuid('store_id').primaryKey().references(() => stores.id, { onDelete: 'cascade' }),
  ratingCount: integer('rating_count').notNull().default(0),
  ratingSum: integer('rating_sum').notNull().default(0),
  avgRating: doublePrecision('avg_rating').notNull().default(0),
  distinctRaters: integer('distinct_raters').notNull().default(0),
  bayesScore: doublePrecision('bayes_score').notNull().default(0),
  completedOrders: integer('completed_orders').notNull().default(0),
  upheldComplaints30d: integer('upheld_complaints_30d').notNull().default(0),
  topSeller: boolean('top_seller').notNull().default(false),
  burstFlag: boolean('burst_flag').notNull().default(false),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [check('vendor_stats_ok', sql`${t.ratingCount} >= 0 AND ${t.completedOrders} >= 0 AND ${t.upheldComplaints30d} >= 0`)]);

export const promotions = pgTable('promotions', {
  id: uuid('id').primaryKey().defaultRandom(),
  type: promoType('type').notNull(),
  targetStoreId: uuid('target_store_id').references(() => stores.id),
  targetListingId: uuid('target_listing_id').references(() => listings.id),
  placement: text('placement').notNull(),                  // home_top | feed_slot_3 | feed_slot_10
  startsAt: ts('starts_at').notNull(),
  endsAt: ts('ends_at').notNull(),
  status: promoStatus('status').notNull().default('scheduled'),
  title: text('title').notNull(),
  imageUrl: text('image_url'),                             // banners only
  note: text('note'),
  createdByAdminId: uuid('created_by_admin_id').references(() => users.id),
  impressions: integer('impressions').notNull().default(0),
  clicks: integer('clicks').notNull().default(0),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('promotions_status_idx').on(t.status, t.startsAt, t.endsAt),
  check('promotions_dates_ok', sql`${t.endsAt} > ${t.startsAt}`),
  check('promotions_placement_ok', sql`${t.placement} IN ('home_top', 'feed_slot_3', 'feed_slot_10')`),
  check('promotions_target_ok', sql`(${t.type} = 'sponsored_listing' AND ${t.targetListingId} IS NOT NULL)
    OR (${t.type} = 'store_spotlight' AND ${t.targetStoreId} IS NOT NULL) OR (${t.type} = 'banner')`),
]);

/* ---------- cart, orders, discounts (B8) ---------- */
export const carts = pgTable('carts', {
  id: uuid('id').primaryKey().defaultRandom(),
  buyerUserId: uuid('buyer_user_id').notNull().unique().references(() => users.id, { onDelete: 'cascade' }),
  updatedAt: ts('updated_at').notNull().defaultNow(),
});

// The cart stores no prices to pay. priceSeenMinor only lets the app say "the price changed".
export const cartItems = pgTable('cart_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  cartId: uuid('cart_id').notNull().references(() => carts.id, { onDelete: 'cascade' }),
  optionId: uuid('option_id').notNull().references(() => listingOptions.id, { onDelete: 'cascade' }),
  quantity: integer('quantity').notNull(),                 // scaled integer
  priceSeenMinor: integer('price_seen_minor').notNull(),
  addedAt: ts('added_at').notNull().defaultNow(),
}, (t) => [uniqueIndex('cart_items_option_idx').on(t.cartId, t.optionId), check('cart_items_qty_ok', sql`${t.quantity} > 0`)]);

export const discountCodes = pgTable('discount_codes', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: text('code').notNull().unique(),                   // upper case, 4 to 20 characters
  scope: discountScope('scope').notNull(),
  storeId: uuid('store_id').references(() => stores.id),   // store codes only work for this store
  kind: discountKind('kind').notNull(),
  value: integer('value').notNull(),                       // percent (1 to 50) or fixed minor units
  minOrderMinor: integer('min_order_minor').notNull().default(0),
  maxUses: integer('max_uses'),
  maxUsesPerBuyer: integer('max_uses_per_buyer').notNull().default(1),
  startsAt: ts('starts_at').notNull(),
  expiresAt: ts('expires_at').notNull(),
  status: discountStatus('status').notNull().default('active'),
  fundedBy: text('funded_by').notNull(),                   // platform | vendor
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  check('discount_code_format', sql`${t.code} = upper(${t.code}) AND char_length(${t.code}) BETWEEN 4 AND 20`),
  check('discount_value_ok', sql`(${t.kind} = 'percent' AND ${t.value} BETWEEN 1 AND 50) OR (${t.kind} = 'fixed' AND ${t.value} > 0)`),
  check('discount_scope_ok', sql`(${t.scope} = 'store' AND ${t.storeId} IS NOT NULL) OR (${t.scope} = 'platform' AND ${t.storeId} IS NULL)`),
  check('discount_limits_ok', sql`${t.minOrderMinor} >= 0 AND (${t.maxUses} IS NULL OR ${t.maxUses} > 0) AND ${t.maxUsesPerBuyer} > 0 AND ${t.expiresAt} > ${t.startsAt}`),
  check('discount_funded_ok', sql`${t.fundedBy} IN ('platform', 'vendor')`),
]);

export const orders = pgTable('orders', {
  id: uuid('id').primaryKey().defaultRandom(),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  status: orderStatus('status').notNull().default('pending_payment'),
  subtotalMinor: integer('subtotal_minor').notNull(),
  discountMinor: integer('discount_minor').notNull().default(0),
  totalMinor: integer('total_minor').notNull(),
  platformFeeMinor: integer('platform_fee_minor').notNull().default(0),
  // What the vendor earns, fixed when payment is confirmed (B9). vendorGross = total + platform-funded discount.
  vendorGrossMinor: integer('vendor_gross_minor').notNull().default(0),
  monimeFeeMinor: integer('monime_fee_minor').notNull().default(0),
  vendorNetMinor: integer('vendor_net_minor'),
  currency: text('currency').notNull().default('SLE'),
  discountCodeId: uuid('discount_code_id').references(() => discountCodes.id),
  discountFundedBy: text('discount_funded_by'),            // platform | vendor, for the vendor credit (B9)
  fulfilmentMethod: text('fulfilment_method').notNull(),   // pickup | delivery (arranged between the two people)
  fulfilmentNote: text('fulfilment_note'),
  // Delivery (fixed at checkout). The fee is on top of the produce: it is part of what the buyer pays and of what the vendor earns,
  // but the platform fee is worked out on the produce only.
  deliveryFeeMinor: integer('delivery_fee_minor').notNull().default(0),
  deliveryDistrictId: uuid('delivery_district_id').references(() => locations.id),
  deliveryAddress: text('delivery_address'),
  idempotencyKey: text('idempotency_key').notNull(),
  expiresAt: ts('expires_at'),                             // end of the 15 minute stock hold while pending payment
  paidAt: ts('paid_at'),
  fulfilledAt: ts('fulfilled_at'),
  completedAt: ts('completed_at'),
  cancelledAt: ts('cancelled_at'),
  autoCompleteAt: ts('auto_complete_at'),                  // 3 days after fulfilled
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('orders_buyer_key_idx').on(t.buyerUserId, t.idempotencyKey),
  index('orders_buyer_idx').on(t.buyerUserId, t.createdAt),
  index('orders_store_idx').on(t.storeId, t.status),
  index('orders_pending_idx').on(t.expiresAt).where(sql`${t.status} = 'pending_payment'`),
  check('orders_money_ok', sql`${t.subtotalMinor} >= 0 AND ${t.discountMinor} BETWEEN 0 AND ${t.subtotalMinor} AND ${t.deliveryFeeMinor} >= 0 AND ${t.totalMinor} = ${t.subtotalMinor} - ${t.discountMinor} + ${t.deliveryFeeMinor} AND ${t.platformFeeMinor} >= 0`),
  check('orders_fulfilment_ok', sql`${t.fulfilmentMethod} IN ('pickup', 'delivery')`),
  check('orders_delivery_ok', sql`(${t.fulfilmentMethod} = 'delivery') OR (${t.deliveryFeeMinor} = 0 AND ${t.deliveryAddress} IS NULL)`),
]);

// Price, unit and crop name are COPIED here, so a later price change never touches an old order (RF-20).
export const orderItems = pgTable('order_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  optionId: uuid('option_id').notNull().references(() => listingOptions.id),
  listingId: uuid('listing_id').notNull().references(() => listings.id),
  cropName: text('crop_name').notNull(),
  unitCode: text('unit_code').notNull(),
  unitName: text('unit_name').notNull(),
  unitScale: integer('unit_scale').notNull(),
  piecesPerSet: integer('pieces_per_set'),
  unitPriceMinor: integer('unit_price_minor').notNull(),
  quantity: integer('quantity').notNull(),                 // scaled integer
  lineTotalMinor: integer('line_total_minor').notNull(),
}, (t) => [index('order_items_order_idx').on(t.orderId), check('order_items_ok', sql`${t.unitPriceMinor} > 0 AND ${t.quantity} > 0 AND ${t.lineTotalMinor} >= 0`)]);

export const orderEvents = pgTable('order_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id, { onDelete: 'cascade' }),
  actorUserId: uuid('actor_user_id').references(() => users.id), // null for the system (expiry, auto-complete)
  fromStatus: text('from_status'),
  toStatus: text('to_status').notNull(),
  reason: text('reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('order_events_order_idx').on(t.orderId, t.createdAt)]);

export const discountRedemptions = pgTable('discount_redemptions', {
  id: uuid('id').primaryKey().defaultRandom(),
  codeId: uuid('code_id').notNull().references(() => discountCodes.id),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id),
  orderId: uuid('order_id').notNull().unique().references(() => orders.id, { onDelete: 'cascade' }),
  amountMinor: integer('amount_minor').notNull(),
  releasedAt: ts('released_at'),                           // set when the order is cancelled or expires
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('discount_redemptions_code_idx').on(t.codeId, t.buyerUserId)]);

/* ---------- ratings, complaints, reports (B7) ---------- */
// One rating per COMPLETED order, from the buyer, for the store. Removed ratings stay (soft delete) but never count.
export const ratings = pgTable('ratings', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().unique().references(() => orders.id),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id),
  stars: integer('stars').notNull(),
  comment: text('comment'),
  removedAt: ts('removed_at'),
  removedByAdminId: uuid('removed_by_admin_id').references(() => users.id),
  removalReason: text('removal_reason'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('ratings_store_idx').on(t.storeId, t.createdAt),
  check('ratings_stars_ok', sql`${t.stars} BETWEEN 1 AND 5`),
  check('ratings_comment_len', sql`${t.comment} IS NULL OR char_length(${t.comment}) <= 500`),
]);

export const ratingReplies = pgTable('rating_replies', {
  id: uuid('id').primaryKey().defaultRandom(),
  ratingId: uuid('rating_id').notNull().unique().references(() => ratings.id, { onDelete: 'cascade' }), // one reply only
  storeId: uuid('store_id').notNull().references(() => stores.id),
  text: text('text').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [check('rating_reply_len', sql`char_length(${t.text}) BETWEEN 1 AND 500`)]);

// "Not as fresh as said". Only UPHELD complaints count against a vendor, and only for 30 days.
export const complaints = pgTable('complaints', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().unique().references(() => orders.id),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  buyerUserId: uuid('buyer_user_id').notNull().references(() => users.id),
  note: text('note'),
  status: complaintStatus('status').notNull().default('open'),
  adminUserId: uuid('admin_user_id').references(() => users.id),
  decisionNote: text('decision_note'),
  decidedAt: ts('decided_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('complaints_status_idx').on(t.status, t.createdAt), index('complaints_store_idx').on(t.storeId, t.decidedAt)]);

export const reports = pgTable('reports', {
  id: uuid('id').primaryKey().defaultRandom(),
  reporterUserId: uuid('reporter_user_id').notNull().references(() => users.id),
  targetType: reportTarget('target_type').notNull(),
  targetId: uuid('target_id').notNull(),                   // listing id, store id, rating id or buyer user id
  reason: reportReason('reason').notNull(),
  note: text('note'),
  status: reportStatus('status').notNull().default('open'),
  handledByAdminId: uuid('handled_by_admin_id').references(() => users.id),
  decisionNote: text('decision_note'),
  handledAt: ts('handled_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('reports_status_idx').on(t.status, t.createdAt),
  uniqueIndex('reports_open_once_idx').on(t.reporterUserId, t.targetType, t.targetId).where(sql`${t.status} = 'open'`),
]);

/* ---------- AgriTrade assistant support (Phase 1/2) ---------- */
export const assistantConversations = pgTable('assistant_conversations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  language: text('language').notNull().default('en'),
  pageContext: text('page_context'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('assistant_conversations_user_idx').on(t.userId, t.updatedAt)]);

export const assistantMessages = pgTable('assistant_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  conversationId: uuid('conversation_id').notNull().references(() => assistantConversations.id, { onDelete: 'cascade' }),
  role: assistantMessageRole('role').notNull(),
  content: text('content').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('assistant_messages_conversation_idx').on(t.conversationId, t.createdAt)]);

export const supportCases = pgTable('support_cases', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id),
  conversationId: uuid('conversation_id').references(() => assistantConversations.id),
  orderId: uuid('order_id').references(() => orders.id),
  category: text('category').notNull().default('general'),
  summary: text('summary').notNull(),
  status: supportCaseStatus('status').notNull().default('open'),
  adminUserId: uuid('admin_user_id').references(() => users.id),
  resolutionNote: text('resolution_note'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [index('support_cases_status_idx').on(t.status, t.createdAt), index('support_cases_user_idx').on(t.userId, t.createdAt)]);

/* ---------- vendor communication (additive; no enforcement changes) ---------- */
export const communicationThreads = pgTable('communication_threads', {
  id: uuid('id').primaryKey().defaultRandom(),
  vendorUserId: uuid('vendor_user_id').references(() => users.id),
  createdBy: uuid('created_by').notNull().references(() => users.id),
  kind: text('kind').notNull(),
  subject: text('subject').notNull(),
  reason: text('reason'),
  correctiveActions: text('corrective_actions'),
  policyText: text('policy_text'),
  deadline: ts('deadline'),
  appealStatus: text('appeal_status').notNull().default('none'),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, (t) => [
  index('communication_threads_vendor_idx').on(t.vendorUserId, t.createdAt, t.id),
  index('communication_threads_created_idx').on(t.createdAt, t.id),
  check('communication_kind_ok', sql`${t.kind} IN ('message', 'warning', 'announcement')`),
  check('communication_recipient_ok', sql`(${t.kind} = 'announcement') = (${t.vendorUserId} IS NULL)`),
  check('communication_warning_ok', sql`${t.kind} <> 'warning' OR (length(trim(${t.reason})) > 0 AND length(trim(${t.correctiveActions})) > 0 AND length(trim(${t.policyText})) > 0 AND ${t.reason} IS NOT NULL AND ${t.correctiveActions} IS NOT NULL AND ${t.policyText} IS NOT NULL AND ${t.deadline} IS NOT NULL)`),
  check('communication_appeal_ok', sql`${t.appealStatus} IN ('none', 'pending', 'accepted', 'rejected') AND (${t.kind} = 'warning' OR ${t.appealStatus} = 'none')`),
]);

export const communicationMessages = pgTable('communication_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  threadId: uuid('thread_id').notNull().references(() => communicationThreads.id),
  authorUserId: uuid('author_user_id').notNull().references(() => users.id),
  authorRole: text('author_role').notNull(),
  kind: text('kind').notNull().default('message'),
  body: text('body').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, (t) => [
  index('communication_messages_thread_idx').on(t.threadId, t.createdAt, t.id),
  check('communication_message_role_ok', sql`${t.authorRole} IN ('admin', 'vendor')`),
  check('communication_message_kind_ok', sql`${t.kind} IN ('message', 'appeal', 'appeal_review')`),
  check('communication_message_body_ok', sql`length(trim(${t.body})) BETWEEN 1 AND 4000`),
]);

export const communicationEvidence = pgTable('communication_evidence', {
  id: uuid('id').primaryKey().defaultRandom(),
  threadId: uuid('thread_id').notNull().references(() => communicationThreads.id),
  storageKey: text('storage_key').notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, (t) => [index('communication_evidence_thread_idx').on(t.threadId)]);

/* ---------- payments, ledger, withdrawals, refunds (B9) ---------- */
// Design: agritrade-context/context/content/commerce/internal-ledger.md
// Double entry: every journal sums to 0 (database trigger), rows are never changed or deleted (database trigger).
// Amounts are signed integers in SLE minor units: debit positive, credit negative.
export const LEDGER_KINDS = [
  'monime_cash', 'vendor_pending', 'vendor_available', 'payouts_in_transit', 'refunds_payable', 'unallocated_funds',
  'platform_revenue', 'platform_discount_cost', 'monime_fees', 'refund_loss', 'platform_withdrawn',
] as const;
export type LedgerKind = typeof LEDGER_KINDS[number];

export const ledgerAccounts = pgTable('ledger_accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  kind: text('kind').notNull(),
  storeId: uuid('store_id').references(() => stores.id),   // only the two vendor accounts have a store
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('ledger_accounts_global_idx').on(t.kind).where(sql`${t.storeId} IS NULL`),
  uniqueIndex('ledger_accounts_store_idx').on(t.kind, t.storeId).where(sql`${t.storeId} IS NOT NULL`),
  check('ledger_accounts_kind_ok', sql`${t.kind} IN ('monime_cash', 'vendor_pending', 'vendor_available', 'payouts_in_transit', 'refunds_payable', 'unallocated_funds', 'platform_revenue', 'platform_discount_cost', 'monime_fees', 'refund_loss', 'platform_withdrawn')`),
  check('ledger_accounts_store_ok', sql`(${t.kind} IN ('vendor_pending', 'vendor_available')) = (${t.storeId} IS NOT NULL)`),
]);

export const ledgerJournals = pgTable('ledger_journals', {
  id: uuid('id').primaryKey().defaultRandom(),
  seq: bigint('seq', { mode: 'number' }).notNull().generatedAlwaysAsIdentity(), // stable order for statements
  kind: text('kind').notNull(),                            // sale, release, wd_req, wd_done, wd_fee, wd_fail, refund, refund_paid, unalloc
  key: text('key').notNull().unique(),                     // e.g. sale:<orderId>; a retry posts nothing new
  orderId: uuid('order_id').references(() => orders.id),
  storeId: uuid('store_id').references(() => stores.id),
  refId: uuid('ref_id'),                                   // payout request, refund or payment id
  memo: text('memo'),
  createdByUserId: uuid('created_by_user_id').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('ledger_journals_store_idx').on(t.storeId, t.createdAt), index('ledger_journals_order_idx').on(t.orderId)]);

export const ledgerEntries = pgTable('ledger_entries', {
  id: uuid('id').primaryKey().defaultRandom(),
  journalId: uuid('journal_id').notNull().references(() => ledgerJournals.id),
  accountId: uuid('account_id').notNull().references(() => ledgerAccounts.id),
  amountMinor: bigint('amount_minor', { mode: 'number' }).notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('ledger_entries_account_idx').on(t.accountId, t.createdAt),
  index('ledger_entries_journal_idx').on(t.journalId),
  check('ledger_entries_nonzero', sql`${t.amountMinor} <> 0`),
]);

// One Monime checkout session per payment attempt. At most one open attempt per order.
export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  provider: text('provider').notNull(),                    // monime | mock
  providerSessionId: text('provider_session_id'),
  redirectUrl: text('redirect_url'),
  orderNumber: text('order_number'),                       // the provider's order number, used to find the payment
  status: text('status').notNull().default('created'),     // created | pending | succeeded | failed | expired | cancelled | mismatch | needs_review
  amountMinor: integer('amount_minor').notNull(),
  currency: text('currency').notNull().default('SLE'),
  receivedMinor: integer('received_minor'),                // what the provider says it received
  monimeFeeMinor: integer('monime_fee_minor'),
  providerPaymentId: text('provider_payment_id'),
  financialAccountId: text('financial_account_id'),        // the Monime wallet this payment settles into (null = the main account)
  expiresAt: ts('expires_at'),
  confirmedAt: ts('confirmed_at'),
  lastCheckedAt: ts('last_checked_at'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('payments_session_idx').on(t.provider, t.providerSessionId).where(sql`${t.providerSessionId} IS NOT NULL`),
  uniqueIndex('payments_open_order_idx').on(t.orderId).where(sql`${t.status} IN ('created', 'pending')`),
  index('payments_status_idx').on(t.status, t.createdAt),
  check('payments_status_ok', sql`${t.status} IN ('created', 'pending', 'succeeded', 'failed', 'expired', 'cancelled', 'mismatch', 'needs_review')`),
  check('payments_amount_ok', sql`${t.amountMinor} > 0`),
]);

// After an order is paid into a vendor's wallet, the platform's share (or, rarely, a top-up) moves between the wallet and the main account.
export const walletTransfers = pgTable('wallet_transfers', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().unique().references(() => orders.id),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  direction: text('direction').notNull(),                  // to_platform (wallet -> main account) | to_vendor (main account -> wallet)
  amountMinor: integer('amount_minor').notNull(),
  status: text('status').notNull().default('requested'),   // requested | processing | completed | failed
  providerTransferId: text('provider_transfer_id'),
  failureMessage: text('failure_message'),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  index('wallet_transfers_status_idx').on(t.status, t.createdAt),
  check('wallet_transfers_amount_ok', sql`${t.amountMinor} > 0`),
  check('wallet_transfers_direction_ok', sql`${t.direction} IN ('to_platform', 'to_vendor')`),
  check('wallet_transfers_status_ok', sql`${t.status} IN ('requested', 'processing', 'completed', 'failed')`),
]);

// A vendor cashing out. The money leaves the vendor's available balance when the request is made.
export const payoutRequests = pgTable('payout_requests', {
  id: uuid('id').primaryKey().defaultRandom(),
  storeId: uuid('store_id').notNull().references(() => stores.id),
  requestedByUserId: uuid('requested_by_user_id').notNull().references(() => users.id),
  amountMinor: integer('amount_minor').notNull(),
  feeMinor: integer('fee_minor'),                          // the provider's fee, known once the payout is processed
  status: text('status').notNull().default('requested'),   // requested | processing | completed | failed
  providerId: text('provider_id').notNull(),               // m17 | m18 (mobile money networks)
  phoneNumber: text('phone_number').notNull(),
  providerPayoutId: text('provider_payout_id'),
  sourceAccountId: text('source_account_id'),               // the Monime wallet this payout is paid from (null = main account); fixed at the first send so a retry sends the same request
  sourceChosenAt: ts('source_chosen_at'),
  failureCode: text('failure_code'),
  failureMessage: text('failure_message'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  completedAt: ts('completed_at'),
}, (t) => [
  uniqueIndex('payout_requests_key_idx').on(t.storeId, t.idempotencyKey),
  index('payout_requests_status_idx').on(t.status, t.createdAt),
  check('payout_requests_amount_ok', sql`${t.amountMinor} > 0`),
  check('payout_requests_status_ok', sql`${t.status} IN ('requested', 'processing', 'completed', 'failed')`),
]);

// The platform taking its own earnings out through a Monime Payout. Only what the platform has earned can be taken.
// The destination is copied from the settings at the moment of the request, so a later change never redirects an old payout.
export const platformWithdrawals = pgTable('platform_withdrawals', {
  id: uuid('id').primaryKey().defaultRandom(),
  requestedByAdminId: uuid('requested_by_admin_id').notNull().references(() => users.id),
  amountMinor: integer('amount_minor').notNull(),
  feeMinor: integer('fee_minor'),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('requested'),   // requested | processing | completed | failed
  providerId: text('provider_id').notNull(),
  phoneNumber: text('phone_number').notNull(),
  providerPayoutId: text('provider_payout_id'),
  failureCode: text('failure_code'),
  failureMessage: text('failure_message'),
  idempotencyKey: text('idempotency_key').notNull(),
  createdAt: ts('created_at').notNull().defaultNow(),
  updatedAt: ts('updated_at').notNull().defaultNow(),
  completedAt: ts('completed_at'),
}, (t) => [
  uniqueIndex('platform_withdrawals_key_idx').on(t.requestedByAdminId, t.idempotencyKey),
  index('platform_withdrawals_status_idx').on(t.status, t.createdAt),
  check('platform_withdrawals_amount_ok', sql`${t.amountMinor} > 0`),
  check('platform_withdrawals_status_ok', sql`${t.status} IN ('requested', 'processing', 'completed', 'failed')`),
]);

// Refunds are recorded by an admin, then paid to the buyer by hand (the Monime docs list no refund call).
export const refundRecords = pgTable('refund_records', {
  id: uuid('id').primaryKey().defaultRandom(),
  orderId: uuid('order_id').notNull().references(() => orders.id),
  amountMinor: integer('amount_minor').notNull(),
  reason: text('reason').notNull(),
  status: text('status').notNull().default('owed'),        // owed | paid
  recordedByAdminId: uuid('recorded_by_admin_id').notNull().references(() => users.id),
  paidAt: ts('paid_at'),
  paidReference: text('paid_reference'),
  paidByAdminId: uuid('paid_by_admin_id').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('refund_records_order_idx').on(t.orderId),
  check('refund_records_amount_ok', sql`${t.amountMinor} > 0`),
  check('refund_records_status_ok', sql`${t.status} IN ('owed', 'paid')`),
]);

/* ---------- market prices, alerts, study usage events, push tokens (E1, E3) ---------- */
export const marketPrices = pgTable('market_prices', {
  id: uuid('id').primaryKey().defaultRandom(),
  marketId: uuid('market_id').notNull().references(() => markets.id),
  cropId: uuid('crop_id').notNull().references(() => crops.id),
  unitId: uuid('unit_id').notNull().references(() => units.id),
  lowMinor: integer('low_minor').notNull(),
  highMinor: integer('high_minor').notNull(),
  observedOn: date('observed_on').notNull(),
  source: text('source').notNull().default('admin'),       // admin | collector | import
  recordedById: uuid('recorded_by_id').references(() => users.id),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [
  index('market_prices_lookup_idx').on(t.cropId, t.marketId, t.unitId, t.observedOn),
  check('market_price_range_ok', sql`${t.lowMinor} > 0 AND ${t.highMinor} >= ${t.lowMinor}`),
]);

export const priceAlerts = pgTable('price_alerts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  cropId: uuid('crop_id').notNull().references(() => crops.id),
  unitId: uuid('unit_id').notNull().references(() => units.id),
  thresholdMinor: integer('threshold_minor'),
  direction: text('direction'),                            // 'above' | 'below' | null = any new price
  active: boolean('active').notNull().default(true),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('price_alerts_crop_idx').on(t.cropId, t.active), index('price_alerts_user_idx').on(t.userId)]);

// The study table. A pseudonym, never a name, phone number or user id (ptd.md section 11). Not the same as user_events (D33).
export const usageEvents = pgTable('usage_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  pseudonym: text('pseudonym').notNull(),
  role: text('role').notNull(),
  client: text('client').notNull().default('mobile'),
  event: text('event').notNull(),
  payload: jsonb('payload').notNull().default({}),
  createdAt: ts('created_at').notNull().defaultNow(),
}, (t) => [index('usage_events_created_idx').on(t.createdAt), index('usage_events_event_idx').on(t.event, t.createdAt)]);

// Expo push tokens. One row per phone token; a notice is pushed once (notifications.pushed_at).
export const pushTokens = pgTable('push_tokens', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull().unique(),
  platform: text('platform'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastSeenAt: ts('last_seen_at').notNull().defaultNow(),
}, (t) => [index('push_tokens_user_idx').on(t.userId)]);

/* ---------- delivery fees by pair of districts (NO LONGER USED) ---------- */
// Replaced by stores.delivery_fee_minor: each vendor sets their own delivery fee. Nothing reads or writes this table any more.
// It is kept (with its old rows) so no data is lost; drop it in a later migration once the owner agrees.
export const deliveryFees = pgTable('delivery_fees', {
  id: uuid('id').primaryKey().defaultRandom(),
  fromDistrictId: uuid('from_district_id').notNull().references(() => locations.id),   // where the store is
  toDistrictId: uuid('to_district_id').notNull().references(() => locations.id),       // where the buyer is
  feeMinor: integer('fee_minor').notNull(),
  updatedById: uuid('updated_by_id').references(() => users.id),
  updatedAt: ts('updated_at').notNull().defaultNow(),
}, (t) => [
  uniqueIndex('delivery_fees_pair_idx').on(t.fromDistrictId, t.toDistrictId),
  check('delivery_fee_ok', sql`${t.feeMinor} >= 0`),
]);
