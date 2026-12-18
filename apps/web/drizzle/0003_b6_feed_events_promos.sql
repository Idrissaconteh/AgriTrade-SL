CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE TYPE "public"."promo_status" AS ENUM('draft', 'scheduled', 'active', 'paused', 'ended');--> statement-breakpoint
CREATE TYPE "public"."promo_type" AS ENUM('banner', 'sponsored_listing', 'store_spotlight');--> statement-breakpoint
CREATE TABLE "buyer_blocks" (
	"buyer_user_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_blocks_buyer_user_id_store_id_pk" PRIMARY KEY("buyer_user_id","store_id")
);
--> statement-breakpoint
CREATE TABLE "buyer_crop_affinity" (
	"buyer_user_id" uuid NOT NULL,
	"crop_id" uuid NOT NULL,
	"score" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "buyer_crop_affinity_buyer_user_id_crop_id_pk" PRIMARY KEY("buyer_user_id","crop_id"),
	CONSTRAINT "affinity_score_ok" CHECK ("buyer_crop_affinity"."score" BETWEEN 0 AND 1)
);
--> statement-breakpoint
CREATE TABLE "crop_popularity" (
	"crop_id" uuid PRIMARY KEY NOT NULL,
	"score" double precision DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "popularity_score_ok" CHECK ("crop_popularity"."score" BETWEEN 0 AND 1)
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "promo_type" NOT NULL,
	"target_store_id" uuid,
	"target_listing_id" uuid,
	"placement" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"status" "promo_status" DEFAULT 'scheduled' NOT NULL,
	"title" text NOT NULL,
	"image_url" text,
	"note" text,
	"created_by_admin_id" uuid,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "promotions_dates_ok" CHECK ("promotions"."ends_at" > "promotions"."starts_at"),
	CONSTRAINT "promotions_placement_ok" CHECK ("promotions"."placement" IN ('home_top', 'feed_slot_3', 'feed_slot_10')),
	CONSTRAINT "promotions_target_ok" CHECK (("promotions"."type" = 'sponsored_listing' AND "promotions"."target_listing_id" IS NOT NULL)
    OR ("promotions"."type" = 'store_spotlight' AND "promotions"."target_store_id" IS NOT NULL) OR ("promotions"."type" = 'banner'))
);
--> statement-breakpoint
CREATE TABLE "user_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"buyer_user_id" uuid NOT NULL,
	"listing_id" uuid,
	"crop_id" uuid,
	"store_id" uuid,
	"event_type" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vendor_stats" (
	"store_id" uuid PRIMARY KEY NOT NULL,
	"rating_count" integer DEFAULT 0 NOT NULL,
	"rating_sum" integer DEFAULT 0 NOT NULL,
	"avg_rating" double precision DEFAULT 0 NOT NULL,
	"distinct_raters" integer DEFAULT 0 NOT NULL,
	"bayes_score" double precision DEFAULT 0 NOT NULL,
	"completed_orders" integer DEFAULT 0 NOT NULL,
	"upheld_complaints_30d" integer DEFAULT 0 NOT NULL,
	"top_seller" boolean DEFAULT false NOT NULL,
	"burst_flag" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_stats_ok" CHECK ("vendor_stats"."rating_count" >= 0 AND "vendor_stats"."completed_orders" >= 0 AND "vendor_stats"."upheld_complaints_30d" >= 0)
);
--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "base_score_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "buyer_blocks" ADD CONSTRAINT "buyer_blocks_buyer_user_id_users_id_fk" FOREIGN KEY ("buyer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_blocks" ADD CONSTRAINT "buyer_blocks_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_crop_affinity" ADD CONSTRAINT "buyer_crop_affinity_buyer_user_id_users_id_fk" FOREIGN KEY ("buyer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "buyer_crop_affinity" ADD CONSTRAINT "buyer_crop_affinity_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "crop_popularity" ADD CONSTRAINT "crop_popularity_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_target_store_id_stores_id_fk" FOREIGN KEY ("target_store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_target_listing_id_listings_id_fk" FOREIGN KEY ("target_listing_id") REFERENCES "public"."listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_created_by_admin_id_users_id_fk" FOREIGN KEY ("created_by_admin_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_events" ADD CONSTRAINT "user_events_buyer_user_id_users_id_fk" FOREIGN KEY ("buyer_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_events" ADD CONSTRAINT "user_events_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_events" ADD CONSTRAINT "user_events_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_events" ADD CONSTRAINT "user_events_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_stats" ADD CONSTRAINT "vendor_stats_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotions_status_idx" ON "promotions" USING btree ("status","starts_at","ends_at");--> statement-breakpoint
CREATE INDEX "user_events_buyer_idx" ON "user_events" USING btree ("buyer_user_id","created_at");--> statement-breakpoint
CREATE INDEX "user_events_created_idx" ON "user_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "crops_name_trgm_idx" ON "crops" USING gin ("name_en" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "listings_custom_name_trgm_idx" ON "listings" USING gin ("custom_crop_name" gin_trgm_ops);--> statement-breakpoint
CREATE INDEX "stores_name_trgm_idx" ON "stores" USING gin ("name" gin_trgm_ops);