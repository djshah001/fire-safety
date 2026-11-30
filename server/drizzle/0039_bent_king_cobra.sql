ALTER TYPE "public"."boq_revision_status" ADD VALUE 'design_head_review' BEFORE 'costing';--> statement-breakpoint
ALTER TABLE "boq_review_actions" DROP CONSTRAINT "boq_review_stage_valid";--> statement-breakpoint
ALTER TABLE "boq_revisions" DROP CONSTRAINT "boq_revisions_template_assignment_consistent";--> statement-breakpoint
ALTER TABLE "boq_templates" DROP CONSTRAINT "boq_templates_assignees_distinct";--> statement-breakpoint
ALTER TABLE "crm_import_batches" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "lead_attachments" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "opportunity_attachments" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "master_import_batches" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "boq_templates" ALTER COLUMN "costing_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_templates" ALTER COLUMN "purchase_head_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "boq_templates" ALTER COLUMN "admin_approver_user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "design_revision_files" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "quotation_issue_documents" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "survey_revision_files" ALTER COLUMN "storage_name" SET DATA TYPE varchar(255);--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "default_rate_version_id" uuid;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "default_supply_rate" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "default_labour_rate" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "default_misc_rate" numeric(18, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD COLUMN "is_rate_overridden" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_default_rate_version_id_item_rate_versions_id_fk" FOREIGN KEY ("default_rate_version_id") REFERENCES "public"."item_rate_versions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "boq_review_actions" ADD CONSTRAINT "boq_review_stage_valid" CHECK ("boq_review_actions"."review_stage" in ('legacy', 'design_head', 'purchase', 'admin'));--> statement-breakpoint
ALTER TABLE "boq_revisions" ADD CONSTRAINT "boq_revisions_template_assignment_consistent" CHECK ("boq_revisions"."template_id" is null or "boq_revisions"."template_name_snapshot" is not null);--> statement-breakpoint
ALTER TABLE "quotation_lines" ADD CONSTRAINT "quotation_lines_default_rates_valid" CHECK ("quotation_lines"."default_supply_rate" >= 0 and "quotation_lines"."default_labour_rate" >= 0 and "quotation_lines"."default_misc_rate" >= 0);--> statement-breakpoint
UPDATE "quotation_lines" AS ql
SET
  "default_rate_version_id" = COALESCE(ql."default_rate_version_id", ecl."rate_version_id"),
  "default_supply_rate" = ql."supply_rate",
  "default_labour_rate" = ql."labour_rate",
  "default_misc_rate" = ql."miscellaneous_rate"
FROM "estimate_cost_lines" AS ecl
WHERE ql."boq_cost_option_id" = ecl."id"
  AND ql."default_rate_version_id" IS NULL;--> statement-breakpoint
UPDATE "quotation_lines"
SET
  "default_supply_rate" = "supply_rate",
  "default_labour_rate" = "labour_rate",
  "default_misc_rate" = "miscellaneous_rate"
WHERE "default_rate_version_id" IS NULL;