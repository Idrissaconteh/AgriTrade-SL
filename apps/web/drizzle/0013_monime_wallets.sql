CREATE TABLE "wallet_transfers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"order_id" uuid NOT NULL,
	"store_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"amount_minor" integer NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"provider_transfer_id" text,
	"failure_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "wallet_transfers_order_id_unique" UNIQUE("order_id"),
	CONSTRAINT "wallet_transfers_amount_ok" CHECK ("wallet_transfers"."amount_minor" > 0),
	CONSTRAINT "wallet_transfers_direction_ok" CHECK ("wallet_transfers"."direction" IN ('to_platform', 'to_vendor')),
	CONSTRAINT "wallet_transfers_status_ok" CHECK ("wallet_transfers"."status" IN ('requested', 'processing', 'completed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "financial_account_id" text;--> statement-breakpoint
ALTER TABLE "payout_requests" ADD COLUMN "source_account_id" text;--> statement-breakpoint
ALTER TABLE "payout_requests" ADD COLUMN "source_chosen_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stores" ADD COLUMN "monime_account_id" text;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wallet_transfers" ADD CONSTRAINT "wallet_transfers_store_id_stores_id_fk" FOREIGN KEY ("store_id") REFERENCES "public"."stores"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "wallet_transfers_status_idx" ON "wallet_transfers" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "stores" ADD CONSTRAINT "stores_monime_account_id_unique" UNIQUE("monime_account_id");