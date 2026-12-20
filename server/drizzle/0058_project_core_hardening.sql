CREATE TYPE "public"."dpr_stock_reservation_status" AS ENUM('active', 'consumed', 'released');--> statement-breakpoint
ALTER TYPE "public"."stock_location_type" ADD VALUE 'in_transit_return' BEFORE 'site';--> statement-breakpoint
CREATE TABLE "project_private_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"category" varchar(50) NOT NULL,
	"original_name" varchar(255) NOT NULL,
	"storage_name" varchar(255) NOT NULL,
	"mime_type" varchar(120) NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum_sha256" varchar(64) NOT NULL,
	"uploaded_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_private_files_category_valid" CHECK ("project_private_files"."category" in ('expense_receipt', 'inspection_photo', 'test_certificate', 'punch_photo', 'handover_clearance', 'handover_noc', 'handover_completion', 'pod_photo', 'general')),
	CONSTRAINT "project_private_files_size_positive" CHECK ("project_private_files"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "dpr_stock_reservations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"daily_report_id" uuid NOT NULL,
	"daily_report_revision_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"brand_offering_id" uuid,
	"quantity" numeric(14, 4) NOT NULL,
	"status" "dpr_stock_reservation_status" DEFAULT 'active' NOT NULL,
	"consumed_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "dpr_stock_reservations_qty_positive" CHECK ("dpr_stock_reservations"."quantity" > 0)
);
--> statement-breakpoint
ALTER TABLE "projects" DROP CONSTRAINT "projects_status_valid";--> statement-breakpoint
DROP INDEX "idempotency_actor_action_key_uidx";--> statement-breakpoint
DROP INDEX "daily_progress_reports_project_date_uidx";--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "row_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "manual_fulfillment_plan" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "dlp_remediation_snapshots_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "is_warranty_cost" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "pod_photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "material_issue_requests" ADD COLUMN "is_warranty_cost" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "site_returns" ADD COLUMN "rejected_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "site_returns" ADD COLUMN "rejected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "site_returns" ADD COLUMN "rejection_reason" varchar(1000);--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD COLUMN "work_area_or_shift" varchar(80) DEFAULT 'general' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "receipt_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "clearance_certificate_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "completion_document_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "is_dlp_item" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "rectification_photo_file_id" uuid;--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD COLUMN "is_dlp_item" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "is_dlp_item" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "certificate_file_id" uuid;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "project_start_backdate_limit_days" integer DEFAULT 30 NOT NULL;--> statement-breakpoint
ALTER TABLE "project_private_files" ADD CONSTRAINT "project_private_files_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_private_files" ADD CONSTRAINT "project_private_files_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_private_files" ADD CONSTRAINT "project_private_files_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_daily_report_id_daily_progress_reports_id_fk" FOREIGN KEY ("daily_report_id") REFERENCES "public"."daily_progress_reports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_daily_report_revision_id_daily_report_revisions_id_fk" FOREIGN KEY ("daily_report_revision_id") REFERENCES "public"."daily_report_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dpr_stock_reservations" ADD CONSTRAINT "dpr_stock_reservations_brand_offering_id_item_brand_offerings_id_fk" FOREIGN KEY ("brand_offering_id") REFERENCES "public"."item_brand_offerings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_private_files_storage_uidx" ON "project_private_files" USING btree ("company_id","storage_name");--> statement-breakpoint
CREATE INDEX "project_private_files_project_category_idx" ON "project_private_files" USING btree ("company_id","project_id","category");--> statement-breakpoint
CREATE INDEX "dpr_stock_reservations_lookup_idx" ON "dpr_stock_reservations" USING btree ("project_id","item_id","brand_offering_id","status");--> statement-breakpoint
CREATE INDEX "dpr_stock_reservations_report_status_idx" ON "dpr_stock_reservations" USING btree ("daily_report_id","status");--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_pod_photo_file_id_project_private_files_id_fk" FOREIGN KEY ("pod_photo_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_returns" ADD CONSTRAINT "site_returns_rejected_by_user_id_users_id_fk" FOREIGN KEY ("rejected_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD CONSTRAINT "project_expenses_receipt_file_id_project_private_files_id_fk" FOREIGN KEY ("receipt_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_clearance_certificate_file_id_project_private_files_id_fk" FOREIGN KEY ("clearance_certificate_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_noc_file_id_project_private_files_id_fk" FOREIGN KEY ("noc_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_completion_document_file_id_project_private_files_id_fk" FOREIGN KEY ("completion_document_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_photo_file_id_project_private_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_rectification_photo_file_id_project_private_files_id_fk" FOREIGN KEY ("rectification_photo_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD CONSTRAINT "quality_test_reports_certificate_file_id_project_private_files_id_fk" FOREIGN KEY ("certificate_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
DELETE FROM "idempotency_records" a
USING "idempotency_records" b
WHERE a.ctid < b.ctid
  AND a."company_id" = b."company_id"
  AND a."action" = b."action"
  AND a."idempotency_key" = b."idempotency_key";--> statement-breakpoint
WITH ranked_milestones AS (
  SELECT
    "id",
    ROW_NUMBER() OVER (
      PARTITION BY "project_id"
      ORDER BY "order_index" ASC, "created_at" ASC, "id" ASC
    ) AS seq
  FROM "project_milestones"
)
UPDATE "project_milestones" pm
SET "order_index" = ranked_milestones.seq
FROM ranked_milestones
WHERE pm."id" = ranked_milestones."id"
  AND pm."order_index" IS DISTINCT FROM ranked_milestones.seq;--> statement-breakpoint
UPDATE "project_commercial_baselines" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "projects" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "project_milestones" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "project_tasks" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "daily_progress_reports" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "project_variations" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "project_expenses" SET "row_version" = 1 WHERE "row_version" IS NULL OR "row_version" <= 0;--> statement-breakpoint
UPDATE "project_expenses" SET "receipt_file_url" = NULL WHERE "receipt_file_url" ~ '^https?://';--> statement-breakpoint
UPDATE "quality_test_reports" SET "certificate_url" = NULL WHERE "certificate_url" ~ '^https?://';--> statement-breakpoint
UPDATE "project_punch_items" SET "photo_url" = NULL WHERE "photo_url" ~ '^https?://';--> statement-breakpoint
UPDATE "project_punch_items" SET "rectification_photo_url" = NULL WHERE "rectification_photo_url" ~ '^https?://';--> statement-breakpoint
UPDATE "project_handover_records" SET "clearance_certificate_file_url" = NULL WHERE "clearance_certificate_file_url" ~ '^https?://';--> statement-breakpoint
UPDATE "project_handover_records" SET "noc_file_url" = NULL WHERE "noc_file_url" ~ '^https?://';--> statement-breakpoint
UPDATE "project_handover_records" SET "completion_document_file_url" = NULL WHERE "completion_document_file_url" ~ '^https?://';--> statement-breakpoint
CREATE UNIQUE INDEX "idempotency_company_action_key_uidx" ON "idempotency_records" USING btree ("company_id","action","idempotency_key");--> statement-breakpoint
CREATE INDEX "idempotency_actor_action_idx" ON "idempotency_records" USING btree ("company_id","actor_user_id","action");--> statement-breakpoint
CREATE UNIQUE INDEX "daily_progress_reports_project_date_area_uidx" ON "daily_progress_reports" USING btree ("company_id","project_id","report_date","work_area_or_shift");--> statement-breakpoint
CREATE UNIQUE INDEX "project_milestones_project_order_uidx" ON "project_milestones" USING btree ("project_id","order_index");--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD CONSTRAINT "project_commercial_baselines_row_version_positive" CHECK ("project_commercial_baselines"."row_version" > 0);--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_status_valid" CHECK ("projects"."status" in ('started', 'on_hold', 'completed', 'dlp_reopened', 'commercial_closed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD CONSTRAINT "daily_progress_reports_work_area_non_empty" CHECK (length(trim("daily_progress_reports"."work_area_or_shift")) > 0);--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD CONSTRAINT "company_commercial_settings_backdate_limit_nonneg" CHECK ("company_commercial_settings"."project_start_backdate_limit_days" >= 0);--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('project.status.manage', 'Put active projects on hold, resume, or cancel pre-execution projects.'),
  ('project.reopen', 'Reopen operationally completed projects under Defect Liability Period (DLP) and close remediation.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('management', 'system_admin')
  AND p."code" IN ('project.status.manage', 'project.reopen')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;