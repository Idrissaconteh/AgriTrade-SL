DO $$ BEGIN
  IF (SELECT count(*) FROM users) + (SELECT count(*) FROM profiles) + (SELECT count(*) FROM sessions)
     + (SELECT count(*) FROM products) + (SELECT count(*) FROM units) + (SELECT count(*) FROM markets)
     + (SELECT count(*) FROM locations) > 0 THEN
    RAISE EXCEPTION 'Migration 0001 recreates the first-design tables and needs them empty. Back up and move the data first.';
  END IF;
END $$;
--> statement-breakpoint
DROP TABLE IF EXISTS "markets", "sessions", "profiles", "products", "units", "users", "locations" CASCADE;
--> statement-breakpoint
DROP TYPE IF EXISTS "public"."role", "public"."user_status", "public"."verification_level", "public"."location_type";
--> statement-breakpoint
CREATE TYPE "public"."admin_level" AS ENUM('super_admin', 'admin');
--> statement-breakpoint
CREATE TYPE "public"."notification_channel" AS ENUM('in_app', 'push');
--> statement-breakpoint
CREATE TYPE "public"."crop_request_status" AS ENUM('pending', 'approved', 'rejected', 'duplicate');
--> statement-breakpoint
CREATE TYPE "public"."location_type" AS ENUM('district', 'chiefdom', 'town');
--> statement-breakpoint
CREATE TYPE "public"."onboarding_status" AS ENUM('incomplete', 'complete');
--> statement-breakpoint
CREATE TYPE "public"."profile_role" AS ENUM('buyer', 'vendor', 'admin');
--> statement-breakpoint
CREATE TYPE "public"."vendor_review_status" AS ENUM('incomplete', 'pending_review', 'approved', 'rejected');
--> statement-breakpoint
CREATE TYPE "public"."store_status" AS ENUM('active', 'hidden', 'suspended');
--> statement-breakpoint
CREATE TYPE "public"."user_status" AS ENUM('active', 'suspended', 'blocked', 'deactivated');
--> statement-breakpoint
CREATE TYPE "public"."verification_level" AS ENUM('unverified', 'verified');
--> statement-breakpoint
CREATE TABLE "admin_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"admin_user_id" uuid,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" text,
	"reason" text,
	"before" jsonb,
	"after" jsonb,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "admin_profiles" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"level" "admin_level" DEFAULT 'admin' NOT NULL,
	"permissions" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_by" uuid
);

--> statement-breakpoint
CREATE TABLE "app_settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "crop_categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"name_en" text NOT NULL,
	"name_krio" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crop_categories_key_unique" UNIQUE("key")
);

--> statement-breakpoint
CREATE TABLE "crop_price_ranges" (
	"crop_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"min_minor" integer NOT NULL,
	"max_minor" integer NOT NULL,
	"needs_review" boolean DEFAULT true NOT NULL,
	CONSTRAINT "crop_price_ranges_crop_id_unit_id_pk" PRIMARY KEY("crop_id","unit_id"),
	CONSTRAINT "crop_price_range_ok" CHECK ("crop_price_ranges"."min_minor" > 0 AND "crop_price_ranges"."max_minor" >= "crop_price_ranges"."min_minor")
);

--> statement-breakpoint
CREATE TABLE "crop_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_profile_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category_guess_id" uuid,
	"note" text,
	"photo_url" text,
	"status" "crop_request_status" DEFAULT 'pending' NOT NULL,
	"admin_user_id" uuid,
	"decision_note" text,
	"created_crop_id" uuid,
	"duplicate_of_crop_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone
);

--> statement-breakpoint
CREATE TABLE "crop_units" (
	"crop_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	CONSTRAINT "crop_units_crop_id_unit_id_pk" PRIMARY KEY("crop_id","unit_id")
);

--> statement-breakpoint
CREATE TABLE "crops" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name_en" text NOT NULL,
	"name_krio" text,
	"category_id" uuid NOT NULL,
	"shelf_life_days" integer NOT NULL,
	"shelf_life_needs_review" boolean DEFAULT true NOT NULL,
	"default_unit_id" uuid,
	"typical_pieces_per_set" integer,
	"photo_url" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "crops_shelf_life_ok" CHECK ("crops"."shelf_life_days" BETWEEN 1 AND 365),
	CONSTRAINT "crops_pieces_ok" CHECK ("crops"."typical_pieces_per_set" IS NULL OR "crops"."typical_pieces_per_set" > 0)
);

--> statement-breakpoint
CREATE TABLE "email_verification_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_verification_tokens_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "extra_field_defs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"label" text NOT NULL,
	"applies_to_category_id" uuid,
	"applies_to_crop_id" uuid,
	"required" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "extra_field_defs_key_unique" UNIQUE("key")
);

--> statement-breakpoint
CREATE TABLE "extra_field_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"def_id" uuid NOT NULL,
	"value" text NOT NULL,
	"label" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL
);

--> statement-breakpoint
CREATE TABLE "job_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"status" text DEFAULT 'running' NOT NULL,
	"rows_affected" integer,
	"error" text
);

--> statement-breakpoint
CREATE TABLE "locations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"type" "location_type" NOT NULL,
	"parent_id" uuid,
	"province" text
);

--> statement-breakpoint
CREATE TABLE "login_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"identifier" text,
	"ip" text,
	"success" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "markets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"location_id" uuid NOT NULL
);

--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"channel" "notification_channel" DEFAULT 'in_app' NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"read_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "password_reset_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "password_reset_tokens_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "profile_role" NOT NULL,
	"display_name" text NOT NULL,
	"district_id" uuid,
	"onboarding_status" "onboarding_status" DEFAULT 'incomplete' NOT NULL,
	"interest_category_ids" uuid[],
	"buyer_type" text,
	"business_name" text,
	"cooperative" text,
	"registered_by_id" uuid,
	"consent_recorded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"device_label" text,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"client" text DEFAULT 'web' NOT NULL,
	"device_label" text,
	"ip" text,
	"user_agent" text,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);

--> statement-breakpoint
CREATE TABLE "stores" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_profile_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"district_id" uuid NOT NULL,
	"logo_url" text,
	"banner_url" text,
	"status" "store_status" DEFAULT 'hidden' NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stores_vendor_profile_id_unique" UNIQUE("vendor_profile_id")
);

--> statement-breakpoint
CREATE TABLE "units" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"approx_kg" numeric(8, 2),
	"scale" integer DEFAULT 1 NOT NULL,
	"requires_pieces" boolean DEFAULT false NOT NULL,
	CONSTRAINT "units_code_unique" UNIQUE("code"),
	CONSTRAINT "units_scale_ok" CHECK ("units"."scale" IN (1, 100))
);

--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"phone" text,
	"email" text,
	"password_hash" text NOT NULL,
	"verification_level" "verification_level" DEFAULT 'unverified' NOT NULL,
	"status" "user_status" DEFAULT 'active' NOT NULL,
	"suspended_until" timestamp with time zone,
	"status_reason" text,
	"email_verified_at" timestamp with time zone,
	"must_change_password" boolean DEFAULT false NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"language" text DEFAULT 'en' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_phone_unique" UNIQUE("phone"),
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_login_id_ok" CHECK ("users"."email" IS NOT NULL OR "users"."phone" IS NOT NULL),
	CONSTRAINT "users_email_lower" CHECK ("users"."email" IS NULL OR "users"."email" = lower("users"."email")),
	CONSTRAINT "users_failed_logins_ok" CHECK ("users"."failed_logins" >= 0)
);

--> statement-breakpoint
CREATE TABLE "vendor_profiles" (
	"profile_id" uuid PRIMARY KEY NOT NULL,
	"nin_encrypted" text,
	"nin_hash" text,
	"nin_last3" text,
	"nin_consent_at" timestamp with time zone,
	"review_status" "vendor_review_status" DEFAULT 'incomplete' NOT NULL,
	"submitted_at" timestamp with time zone,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	CONSTRAINT "vendor_profiles_nin_hash_unique" UNIQUE("nin_hash")
);

--> statement-breakpoint
ALTER TABLE "admin_audit_log" ADD CONSTRAINT "admin_audit_log_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "admin_profiles" ADD CONSTRAINT "admin_profiles_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "admin_profiles" ADD CONSTRAINT "admin_profiles_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_price_ranges" ADD CONSTRAINT "crop_price_ranges_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_price_ranges" ADD CONSTRAINT "crop_price_ranges_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_requests" ADD CONSTRAINT "crop_requests_vendor_profile_id_vendor_profiles_profile_id_fk" FOREIGN KEY ("vendor_profile_id") REFERENCES "public"."vendor_profiles"("profile_id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_requests" ADD CONSTRAINT "crop_requests_category_guess_id_crop_categories_id_fk" FOREIGN KEY ("category_guess_id") REFERENCES "public"."crop_categories"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_requests" ADD CONSTRAINT "crop_requests_admin_user_id_users_id_fk" FOREIGN KEY ("admin_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_requests" ADD CONSTRAINT "crop_requests_created_crop_id_crops_id_fk" FOREIGN KEY ("created_crop_id") REFERENCES "public"."crops"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_requests" ADD CONSTRAINT "crop_requests_duplicate_of_crop_id_crops_id_fk" FOREIGN KEY ("duplicate_of_crop_id") REFERENCES "public"."crops"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_units" ADD CONSTRAINT "crop_units_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crop_units" ADD CONSTRAINT "crop_units_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crops" ADD CONSTRAINT "crops_category_id_crop_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."crop_categories"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "crops" ADD CONSTRAINT "crops_default_unit_id_units_id_fk" FOREIGN KEY ("default_unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "email_verification_tokens" ADD CONSTRAINT "email_verification_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "extra_field_defs" ADD CONSTRAINT "extra_field_defs_applies_to_category_id_crop_categories_id_fk" FOREIGN KEY ("applies_to_category_id") REFERENCES "public"."crop_categories"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "extra_field_defs" ADD CONSTRAINT "extra_field_defs_applies_to_crop_id_crops_id_fk" FOREIGN KEY ("applies_to_crop_id") REFERENCES "public"."crops"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "extra_field_options" ADD CONSTRAINT "extra_field_options_def_id_extra_field_defs_id_fk" FOREIGN KEY ("def_id") REFERENCES "public"."extra_field_defs"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "locations" ADD CONSTRAINT "locations_parent_id_locations_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "markets" ADD CONSTRAINT "markets_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_district_id_locations_id_fk" FOREIGN KEY ("district_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_registered_by_id_users_id_fk" FOREIGN KEY ("registered_by_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_vendor_profile_id_vendor_profiles_profile_id_fk" FOREIGN KEY ("vendor_profile_id") REFERENCES "public"."vendor_profiles"("profile_id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_district_id_locations_id_fk" FOREIGN KEY ("district_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_profile_id_profiles_id_fk" FOREIGN KEY ("profile_id") REFERENCES "public"."profiles"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "vendor_profiles" ADD CONSTRAINT "vendor_profiles_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "audit_admin_idx" ON "admin_audit_log" USING btree ("admin_user_id","created_at");
--> statement-breakpoint
CREATE INDEX "audit_target_idx" ON "admin_audit_log" USING btree ("target_type","target_id");
--> statement-breakpoint
CREATE INDEX "crop_requests_status_idx" ON "crop_requests" USING btree ("status","created_at");
--> statement-breakpoint
CREATE INDEX "crop_requests_vendor_idx" ON "crop_requests" USING btree ("vendor_profile_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "crops_name_en_lower_idx" ON "crops" USING btree (lower("name_en"));
--> statement-breakpoint
CREATE INDEX "crops_category_idx" ON "crops" USING btree ("category_id");
--> statement-breakpoint
CREATE INDEX "email_verification_user_idx" ON "email_verification_tokens" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "extra_field_options_value_idx" ON "extra_field_options" USING btree ("def_id","value");
--> statement-breakpoint
CREATE INDEX "job_runs_name_idx" ON "job_runs" USING btree ("name","started_at");
--> statement-breakpoint
CREATE INDEX "locations_parent_idx" ON "locations" USING btree ("parent_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "locations_district_name_idx" ON "locations" USING btree ("name") WHERE "locations"."type" = 'district';
--> statement-breakpoint
CREATE INDEX "login_attempts_ip_idx" ON "login_attempts" USING btree ("kind","ip","created_at");
--> statement-breakpoint
CREATE INDEX "login_attempts_ident_idx" ON "login_attempts" USING btree ("kind","identifier","created_at");
--> statement-breakpoint
CREATE INDEX "notif_user_idx" ON "notifications" USING btree ("user_id","read_at");
--> statement-breakpoint
CREATE INDEX "password_reset_user_idx" ON "password_reset_tokens" USING btree ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_user_role_idx" ON "profiles" USING btree ("user_id","role");
--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_idx" ON "refresh_tokens" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "refresh_tokens_family_idx" ON "refresh_tokens" USING btree ("family_id");
--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" USING btree ("user_id");
--> statement-breakpoint
CREATE INDEX "stores_district_idx" ON "stores" USING btree ("district_id");
--> statement-breakpoint
CREATE FUNCTION "admin_audit_log_immutable"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_log is append-only (RF-34)';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER "admin_audit_log_no_change" BEFORE UPDATE OR DELETE ON "admin_audit_log" FOR EACH ROW EXECUTE FUNCTION "admin_audit_log_immutable"();
