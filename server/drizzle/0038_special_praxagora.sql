ALTER TYPE "public"."purchase_order_dispatch_status" ADD VALUE 'delivered' BEFORE 'failed';--> statement-breakpoint
CREATE TABLE "approval_escalation_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"entity_type" varchar(60) NOT NULL,
	"entity_id" uuid NOT NULL,
	"pending_approver_user_id" uuid,
	"reminder_sent_at" timestamp with time zone,
	"escalated_at" timestamp with time zone,
	"escalated_to_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "company_commercial_settings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"legal_name" varchar(200),
	"trade_name" varchar(160),
	"tagline" varchar(240),
	"address_line" varchar(500),
	"gstin" varchar(15),
	"pan" varchar(10),
	"contact_phone" varchar(40),
	"contact_email" varchar(254),
	"bank_account_details_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"logo_storage_name" varchar(255),
	"is_production_commercial_enabled" boolean DEFAULT false NOT NULL,
	"document_number_prefix" varchar(12) DEFAULT 'FS' NOT NULL,
	"default_supervisor_user_id" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_commercial_settings_gstin_valid" CHECK ("company_commercial_settings"."gstin" is null or "company_commercial_settings"."gstin" ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$'),
	CONSTRAINT "company_commercial_settings_pan_valid" CHECK ("company_commercial_settings"."pan" is null or "company_commercial_settings"."pan" ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
	CONSTRAINT "company_commercial_settings_prefix_valid" CHECK (length(trim("company_commercial_settings"."document_number_prefix")) between 1 and 12),
	CONSTRAINT "company_commercial_settings_row_version_positive" CHECK ("company_commercial_settings"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "notification_deliveries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"outbox_job_id" uuid,
	"channel" varchar(30) NOT NULL,
	"recipient_name" varchar(160),
	"recipient_contact" varchar(320) NOT NULL,
	"status" varchar(30) DEFAULT 'queued' NOT NULL,
	"provider_message_id" varchar(200),
	"sent_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"error_message" varchar(1000),
	"provider_webhook_payload_json" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "merged_into_customer_id" uuid;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "merged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_order_dispatches" ADD COLUMN "delivered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "purchase_order_dispatches" ADD COLUMN "provider_webhook_payload_json" jsonb;--> statement-breakpoint
ALTER TABLE "approval_escalation_logs" ADD CONSTRAINT "approval_escalation_logs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_escalation_logs" ADD CONSTRAINT "approval_escalation_logs_pending_approver_user_id_users_id_fk" FOREIGN KEY ("pending_approver_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_escalation_logs" ADD CONSTRAINT "approval_escalation_logs_escalated_to_user_id_users_id_fk" FOREIGN KEY ("escalated_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD CONSTRAINT "company_commercial_settings_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD CONSTRAINT "company_commercial_settings_default_supervisor_user_id_users_id_fk" FOREIGN KEY ("default_supervisor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_outbox_job_id_outbox_jobs_id_fk" FOREIGN KEY ("outbox_job_id") REFERENCES "public"."outbox_jobs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approval_escalation_logs_entity_uidx" ON "approval_escalation_logs" USING btree ("company_id","entity_type","entity_id");--> statement-breakpoint
CREATE INDEX "approval_escalation_logs_company_idx" ON "approval_escalation_logs" USING btree ("company_id","entity_type");--> statement-breakpoint
CREATE UNIQUE INDEX "company_commercial_settings_company_uidx" ON "company_commercial_settings" USING btree ("company_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_provider_msg_idx" ON "notification_deliveries" USING btree ("company_id","provider_message_id");--> statement-breakpoint
CREATE INDEX "notification_deliveries_status_idx" ON "notification_deliveries" USING btree ("company_id","status","created_at");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_merged_into_customer_id_customers_id_fk" FOREIGN KEY ("merged_into_customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customers_merged_into_idx" ON "customers" USING btree ("company_id","merged_into_customer_id");--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('crm.customer.merge', 'Preview and merge duplicate customer records into a surviving customer record.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", 'crm.customer.merge'
FROM "roles" r
WHERE r."code" IN ('system_admin', 'management', 'sales_manager')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;