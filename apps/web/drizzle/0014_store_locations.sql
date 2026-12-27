ALTER TABLE "stores" ADD COLUMN "address" text;
ALTER TABLE "stores" ADD COLUMN "latitude" double precision;
ALTER TABLE "stores" ADD COLUMN "longitude" double precision;
ALTER TABLE "stores" ADD COLUMN "location_label" text;
ALTER TABLE "stores" ADD COLUMN "location_confidence" integer;
ALTER TABLE "stores" ADD COLUMN "location_precision" text;
ALTER TABLE "stores" ADD COLUMN "location_source" text;
ALTER TABLE "stores" ADD COLUMN "location_updated_at" timestamp with time zone;
ALTER TABLE "stores" ADD COLUMN "location_approved_at" timestamp with time zone;
ALTER TABLE "stores" ADD COLUMN "location_approved_by" uuid;
--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_location_approved_by_users_id_fk" FOREIGN KEY ("location_approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_latitude_ok" CHECK ("stores"."latitude" IS NULL OR "stores"."latitude" BETWEEN -90 AND 90);
ALTER TABLE "stores" ADD CONSTRAINT "stores_longitude_ok" CHECK ("stores"."longitude" IS NULL OR "stores"."longitude" BETWEEN -180 AND 180);
ALTER TABLE "stores" ADD CONSTRAINT "stores_location_confidence_ok" CHECK ("stores"."location_confidence" IS NULL OR "stores"."location_confidence" BETWEEN 0 AND 100);
--> statement-breakpoint
CREATE INDEX "stores_location_idx" ON "stores" USING btree ("latitude", "longitude");
