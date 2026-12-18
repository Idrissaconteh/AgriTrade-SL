CREATE TYPE "public"."listing_status" AS ENUM('draft', 'active', 'paused', 'sold_out', 'expired', 'removed', 'hidden_by_admin');--> statement-breakpoint
CREATE TYPE "public"."listing_option_status" AS ENUM('active', 'sold_out', 'hidden');--> statement-breakpoint
CREATE TABLE "listing_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"type" text NOT NULL,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listing_extra_values" (
	"listing_id" uuid NOT NULL,
	"def_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	CONSTRAINT "listing_extra_values_listing_id_def_id_pk" PRIMARY KEY("listing_id","def_id")
);
--> statement-breakpoint
CREATE TABLE "listing_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"unit_id" uuid NOT NULL,
	"price_minor" integer NOT NULL,
	"quantity_available" integer DEFAULT 0 NOT NULL,
	"min_order_qty" integer NOT NULL,
	"pieces_per_set" integer,
	"note" text,
	"status" "listing_option_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_options_price_ok" CHECK ("listing_options"."price_minor" > 0),
	CONSTRAINT "listing_options_qty_ok" CHECK ("listing_options"."quantity_available" >= 0),
	CONSTRAINT "listing_options_min_ok" CHECK ("listing_options"."min_order_qty" >= 1),
	CONSTRAINT "listing_options_pieces_ok" CHECK ("listing_options"."pieces_per_set" IS NULL OR "listing_options"."pieces_per_set" > 0)
);
--> statement-breakpoint
CREATE TABLE "listing_photos" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"thumb_key" text NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"bytes" integer NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listing_photos_order_ok" CHECK ("listing_photos"."sort_order" BETWEEN 0 AND 4)
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"store_id" uuid NOT NULL,
	"crop_id" uuid,
	"custom_crop_name" text,
	"district_id" uuid NOT NULL,
	"shelf_life_days" integer NOT NULL,
	"harvested_on" date NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"description" text,
	"status" "listing_status" DEFAULT 'draft' NOT NULL,
	"base_score" double precision DEFAULT 0 NOT NULL,
	"price_flag" boolean DEFAULT false NOT NULL,
	"published_at" timestamp with time zone,
	"last_confirmed_at" timestamp with time zone,
	"prompt_count" integer DEFAULT 0 NOT NULL,
	"last_prompt_at" timestamp with time zone,
	"sell_soon_notice_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listings_crop_or_custom" CHECK (("listings"."crop_id" IS NOT NULL) <> ("listings"."custom_crop_name" IS NOT NULL)),
	CONSTRAINT "listings_shelf_life_ok" CHECK ("listings"."shelf_life_days" BETWEEN 1 AND 365),
	CONSTRAINT "listings_description_len" CHECK ("listings"."description" IS NULL OR char_length("listings"."description") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "stock_holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"option_id" uuid NOT NULL,
	"quantity" integer NOT NULL,
	"order_id" uuid,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_holds_qty_ok" CHECK ("stock_holds"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"option_id" uuid NOT NULL,
	"change" integer NOT NULL,
	"reason" text NOT NULL,
	"reference_id" uuid,
	"actor_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_events" ADD CONSTRAINT "listing_events_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_extra_values" ADD CONSTRAINT "listing_extra_values_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_extra_values" ADD CONSTRAINT "listing_extra_values_def_id_extra_field_defs_id_fk" FOREIGN KEY ("def_id") REFERENCES "public"."extra_field_defs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_extra_values" ADD CONSTRAINT "listing_extra_values_option_id_extra_field_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."extra_field_options"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_options" ADD CONSTRAINT "listing_options_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_options" ADD CONSTRAINT "listing_options_unit_id_units_id_fk" FOREIGN KEY ("unit_id") REFERENCES "public"."units"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listing_photos" ADD CONSTRAINT "listing_photos_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_crop_id_crops_id_fk" FOREIGN KEY ("crop_id") REFERENCES "public"."crops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_district_id_locations_id_fk" FOREIGN KEY ("district_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_holds" ADD CONSTRAINT "stock_holds_option_id_listing_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."listing_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_option_id_listing_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."listing_options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "listing_events_listing_idx" ON "listing_events" USING btree ("listing_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "listing_options_unit_idx" ON "listing_options" USING btree ("listing_id","unit_id");--> statement-breakpoint
CREATE INDEX "listing_photos_listing_idx" ON "listing_photos" USING btree ("listing_id","sort_order");--> statement-breakpoint
CREATE INDEX "listings_status_expires_idx" ON "listings" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "listings_store_idx" ON "listings" USING btree ("store_id");--> statement-breakpoint
CREATE INDEX "listings_crop_idx" ON "listings" USING btree ("crop_id");--> statement-breakpoint
CREATE INDEX "listings_feed_idx" ON "listings" USING btree ("base_score","id") WHERE "listings"."status" = 'active';--> statement-breakpoint
CREATE INDEX "stock_holds_open_idx" ON "stock_holds" USING btree ("expires_at") WHERE "stock_holds"."released_at" IS NULL AND "stock_holds"."consumed_at" IS NULL;--> statement-breakpoint
CREATE INDEX "stock_holds_option_idx" ON "stock_holds" USING btree ("option_id");--> statement-breakpoint
CREATE INDEX "stock_movements_option_idx" ON "stock_movements" USING btree ("option_id","created_at");