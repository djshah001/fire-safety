ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'amc_spare_return';--> statement-breakpoint
ALTER TABLE "quality_checklist_templates" ADD COLUMN "module_scope" varchar(30) DEFAULT 'quality_inspection' NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_checklist_templates" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "source_visit_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "responded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "sla_response_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "sla_resolution_due_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "resolved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD COLUMN "return_ledger_entry_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD COLUMN "returned_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD COLUMN "returned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD COLUMN "return_reason" text;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "client_signature_data_url" text;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "health_score_pct" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "started_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "rejection_remarks" text;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_source_visit_id_amc_visits_id_fk" FOREIGN KEY ("source_visit_id") REFERENCES "public"."amc_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_return_ledger_entry_id_stock_ledger_entries_id_fk" FOREIGN KEY ("return_ledger_entry_id") REFERENCES "public"."stock_ledger_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_returned_by_user_id_users_id_fk" FOREIGN KEY ("returned_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_checklist_templates" ADD CONSTRAINT "quality_checklist_templates_module_scope_valid" CHECK ("quality_checklist_templates"."module_scope" in ('quality_inspection', 'amc_pm', 'both'));--> statement-breakpoint
ALTER TABLE "quality_checklist_templates" ADD CONSTRAINT "quality_checklist_templates_version_positive" CHECK ("quality_checklist_templates"."version" > 0);