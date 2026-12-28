CREATE TABLE "communication_evidence" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communication_evidence_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "communication_messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"thread_id" uuid NOT NULL,
	"author_user_id" uuid NOT NULL,
	"author_role" text NOT NULL,
	"kind" text DEFAULT 'message' NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communication_message_role_ok" CHECK ("communication_messages"."author_role" IN ('admin', 'vendor')),
	CONSTRAINT "communication_message_kind_ok" CHECK ("communication_messages"."kind" IN ('message', 'appeal', 'appeal_review')),
	CONSTRAINT "communication_message_body_ok" CHECK (length(trim("communication_messages"."body")) BETWEEN 1 AND 4000)
);
--> statement-breakpoint
CREATE TABLE "communication_threads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vendor_user_id" uuid,
	"created_by" uuid NOT NULL,
	"kind" text NOT NULL,
	"subject" text NOT NULL,
	"reason" text,
	"corrective_actions" text,
	"policy_text" text,
	"deadline" timestamp with time zone,
	"appeal_status" text DEFAULT 'none' NOT NULL,
	"created_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp (3) with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communication_kind_ok" CHECK ("communication_threads"."kind" IN ('message', 'warning', 'announcement')),
	CONSTRAINT "communication_recipient_ok" CHECK (("communication_threads"."kind" = 'announcement') = ("communication_threads"."vendor_user_id" IS NULL)),
	CONSTRAINT "communication_warning_ok" CHECK ("communication_threads"."kind" <> 'warning' OR (length(trim("communication_threads"."reason")) > 0 AND length(trim("communication_threads"."corrective_actions")) > 0 AND length(trim("communication_threads"."policy_text")) > 0 AND "communication_threads"."reason" IS NOT NULL AND "communication_threads"."corrective_actions" IS NOT NULL AND "communication_threads"."policy_text" IS NOT NULL AND "communication_threads"."deadline" IS NOT NULL)),
	CONSTRAINT "communication_appeal_ok" CHECK ("communication_threads"."appeal_status" IN ('none', 'pending', 'accepted', 'rejected') AND ("communication_threads"."kind" = 'warning' OR "communication_threads"."appeal_status" = 'none'))
);
--> statement-breakpoint
ALTER TABLE "communication_evidence" ADD CONSTRAINT "communication_evidence_thread_id_communication_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."communication_threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_messages" ADD CONSTRAINT "communication_messages_thread_id_communication_threads_id_fk" FOREIGN KEY ("thread_id") REFERENCES "public"."communication_threads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_messages" ADD CONSTRAINT "communication_messages_author_user_id_users_id_fk" FOREIGN KEY ("author_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_threads" ADD CONSTRAINT "communication_threads_vendor_user_id_users_id_fk" FOREIGN KEY ("vendor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communication_threads" ADD CONSTRAINT "communication_threads_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "communication_evidence_thread_idx" ON "communication_evidence" USING btree ("thread_id");--> statement-breakpoint
CREATE INDEX "communication_messages_thread_idx" ON "communication_messages" USING btree ("thread_id","created_at","id");--> statement-breakpoint
CREATE INDEX "communication_threads_vendor_idx" ON "communication_threads" USING btree ("vendor_user_id","created_at","id");--> statement-breakpoint
CREATE INDEX "communication_threads_created_idx" ON "communication_threads" USING btree ("created_at","id");
