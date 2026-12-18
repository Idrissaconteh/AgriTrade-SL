ALTER TABLE "stores" ADD COLUMN "delivery_fee_minor" integer;--> statement-breakpoint
-- A store that delivered under the old admin fee table has no flat fee of its own yet. Delivery is switched off for it
-- (pickup stays) until the vendor sets a fee; no price is invented. Orders already placed keep the fee they were placed with.
UPDATE "stores" SET "offers_delivery" = false WHERE "offers_delivery" = true;--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_delivery_fee_ok" CHECK ("stores"."delivery_fee_minor" IS NULL OR "stores"."delivery_fee_minor" >= 0);--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_delivery_needs_fee" CHECK ("stores"."offers_delivery" = false OR "stores"."delivery_fee_minor" IS NOT NULL);