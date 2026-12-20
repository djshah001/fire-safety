ALTER TABLE "quotation_revisions" ADD COLUMN "pdf_columns_snapshot_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "signature_storage_name" varchar(255);--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "stamp_storage_name" varchar(255);--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "quotation_settings_jsonb" jsonb DEFAULT '{}'::jsonb NOT NULL;