ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'site_consumption';--> statement-breakpoint
ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'site_consumption_reversal';--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "original_contract_value" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "variation_cost_delta" numeric(18, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "revised_contract_value" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "daily_report_material_consumption" ADD COLUMN "brand_offering_id" uuid;--> statement-breakpoint
ALTER TABLE "daily_report_material_consumption" ADD COLUMN "is_reversed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "affected_milestone_id" uuid;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "cascade_applied" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "billing_status" varchar(30) DEFAULT 'not_applicable' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "billing_ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "depends_on_task_id" uuid;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "baseline_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "extra_material_items" jsonb DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "material_plan_triggered_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "linked_requisition_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_expiry_alert_60d_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_expiry_alert_30d_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "closure_exception_reason" text;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "closure_exception_approved_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "closure_reconciliation_snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "source_inspection_id" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "source_test_report_id" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "retest_inspection_id" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "retest_test_report_id" uuid;--> statement-breakpoint
ALTER TABLE "daily_report_material_consumption" ADD CONSTRAINT "daily_report_material_consumption_brand_offering_id_item_brand_offerings_id_fk" FOREIGN KEY ("brand_offering_id") REFERENCES "public"."item_brand_offerings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_delays" ADD CONSTRAINT "project_delays_affected_milestone_id_project_milestones_id_fk" FOREIGN KEY ("affected_milestone_id") REFERENCES "public"."project_milestones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_depends_on_task_id_project_tasks_id_fk" FOREIGN KEY ("depends_on_task_id") REFERENCES "public"."project_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_closure_exception_approved_by_user_id_users_id_fk" FOREIGN KEY ("closure_exception_approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_source_inspection_id_quality_inspections_id_fk" FOREIGN KEY ("source_inspection_id") REFERENCES "public"."quality_inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_source_test_report_id_quality_test_reports_id_fk" FOREIGN KEY ("source_test_report_id") REFERENCES "public"."quality_test_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_retest_inspection_id_quality_inspections_id_fk" FOREIGN KEY ("retest_inspection_id") REFERENCES "public"."quality_inspections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_retest_test_report_id_quality_test_reports_id_fk" FOREIGN KEY ("retest_test_report_id") REFERENCES "public"."quality_test_reports"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_billing_status_valid" CHECK ("project_milestones"."billing_status" in ('not_applicable', 'pending', 'ready_for_invoicing', 'invoiced'));