CREATE TABLE "platform_withdrawals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"requested_by_admin_id" uuid NOT NULL,
	"amount_minor" integer NOT NULL,
	"fee_minor" integer,
	"reason" text NOT NULL,
	"status" text DEFAULT 'requested' NOT NULL,
	"provider_id" text NOT NULL,
	"phone_number" text NOT NULL,
	"provider_payout_id" text,
	"failure_code" text,
	"failure_message" text,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	CONSTRAINT "platform_withdrawals_amount_ok" CHECK ("platform_withdrawals"."amount_minor" > 0),
	CONSTRAINT "platform_withdrawals_status_ok" CHECK ("platform_withdrawals"."status" IN ('requested', 'processing', 'completed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "ledger_accounts" DROP CONSTRAINT "ledger_accounts_kind_ok";--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "platform_withdrawals" ADD CONSTRAINT "platform_withdrawals_requested_by_admin_id_users_id_fk" FOREIGN KEY ("requested_by_admin_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "platform_withdrawals_key_idx" ON "platform_withdrawals" USING btree ("requested_by_admin_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "platform_withdrawals_status_idx" ON "platform_withdrawals" USING btree ("status","created_at");--> statement-breakpoint
ALTER TABLE "app_settings" ADD CONSTRAINT "app_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_kind_ok" CHECK ("ledger_accounts"."kind" IN ('monime_cash', 'vendor_pending', 'vendor_available', 'payouts_in_transit', 'refunds_payable', 'unallocated_funds', 'platform_revenue', 'platform_discount_cost', 'monime_fees', 'refund_loss', 'platform_withdrawn'));