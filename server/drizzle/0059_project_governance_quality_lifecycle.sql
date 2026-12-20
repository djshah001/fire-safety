ALTER TYPE "public"."stock_location_type" ADD VALUE 'discrepancy_quarantine';--> statement-breakpoint
CREATE TABLE "project_review_delegates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"delegator_user_id" uuid NOT NULL,
	"delegate_user_id" uuid NOT NULL,
	"permission_code" varchar(120) NOT NULL,
	"valid_from" timestamp with time zone NOT NULL,
	"valid_to" timestamp with time zone NOT NULL,
	"reason" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"revoked_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_review_delegates_not_self" CHECK ("project_review_delegates"."delegator_user_id" <> "project_review_delegates"."delegate_user_id"),
	CONSTRAINT "project_review_delegates_valid_range" CHECK ("project_review_delegates"."valid_to" > "project_review_delegates"."valid_from"),
	CONSTRAINT "project_review_delegates_max_30_days" CHECK ("project_review_delegates"."valid_to" <= "project_review_delegates"."valid_from" + interval '30 days')
);
--> statement-breakpoint
CREATE TABLE "discrepancy_reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"dc_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"warehouse_id" uuid NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"status" varchar(30) DEFAULT 'open' NOT NULL,
	"resolution_type" varchar(30),
	"replacement_dc_id" uuid,
	"discrepant_items_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"resolution_notes" varchar(2000),
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discrepancy_reports_status_valid" CHECK ("discrepancy_reports"."status" in ('open', 'resolved')),
	CONSTRAINT "discrepancy_reports_resolution_type_valid" CHECK ("discrepancy_reports"."resolution_type" is null or "discrepancy_reports"."resolution_type" in ('vendor_claim_rtv', 'write_off', 'replacement_dc'))
);
--> statement-breakpoint
CREATE TABLE "project_handover_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"handover_record_id" uuid NOT NULL,
	"document_type" varchar(30) NOT NULL,
	"version_number" integer DEFAULT 1 NOT NULL,
	"is_current" boolean DEFAULT true NOT NULL,
	"document_number" varchar(100),
	"issuer_or_signatory" varchar(200),
	"document_date" date,
	"expiry_date" date,
	"file_id" uuid,
	"review_status" varchar(30) DEFAULT 'pending_review' NOT NULL,
	"review_notes" text,
	"uploaded_by_user_id" uuid,
	"accepted_by_user_id" uuid,
	"accepted_at" timestamp with time zone,
	"waiver_reason" text,
	"waiver_approved_by_user_id" uuid,
	"waiver_approved_at" timestamp with time zone,
	"is_locked" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_handover_documents_type_valid" CHECK ("project_handover_documents"."document_type" in ('clearance', 'noc', 'completion')),
	CONSTRAINT "project_handover_documents_review_status_valid" CHECK ("project_handover_documents"."review_status" in ('pending_review', 'accepted', 'rejected', 'waived')),
	CONSTRAINT "project_handover_documents_version_positive" CHECK ("project_handover_documents"."version_number" > 0)
);
--> statement-breakpoint
ALTER TABLE "project_private_files" DROP CONSTRAINT "project_private_files_category_valid";--> statement-breakpoint
ALTER TABLE "project_delays" DROP CONSTRAINT "project_delays_status_valid";--> statement-breakpoint
ALTER TABLE "project_expenses" DROP CONSTRAINT "project_expenses_status_valid";--> statement-breakpoint
ALTER TABLE "project_milestones" DROP CONSTRAINT "project_milestones_status_valid";--> statement-breakpoint
ALTER TABLE "project_tasks" DROP CONSTRAINT "project_tasks_status_valid";--> statement-breakpoint
ALTER TABLE "project_variations" DROP CONSTRAINT "project_variations_status_valid";--> statement-breakpoint
ALTER TABLE "project_handover_records" DROP CONSTRAINT "project_handover_clearance_status_valid";--> statement-breakpoint
ALTER TABLE "project_handover_records" DROP CONSTRAINT "project_handover_noc_status_valid";--> statement-breakpoint
ALTER TABLE "project_handover_records" DROP CONSTRAINT "project_handover_comp_doc_status_valid";--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "contractual_completion_date" date;--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "ld_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "ld_rate_percent_per_week" numeric(5, 2) DEFAULT '0.50' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "ld_cap_percent" numeric(5, 2) DEFAULT '5.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_commercial_baselines" ADD COLUMN "retention_percent" numeric(5, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "owner_user_id" uuid;--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "resolution_type" varchar(30);--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD COLUMN "replacement_dc_id" uuid;--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "applied_shifts_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "is_eot_request" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "eot_evidence_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "eot_approved_by" uuid;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "eot_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "is_reversed" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_delays" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "payment_mode" varchar(30) DEFAULT 'petty_cash_advance' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "linked_vendor_bill_id" uuid;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "approval_threshold_tier" varchar(30);--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "customer_evidence_file_id" uuid;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "material_plan_status_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_variations" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "clearance_uploaded_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "clearance_accepted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "clearance_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_uploaded_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_accepted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "noc_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "completion_uploaded_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "completion_accepted_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "completion_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "is_locked" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "required_test_types_jsonb" jsonb DEFAULT '["hydrostatic_pressure"]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "ld_decision" varchar(20) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "ld_amount" numeric(18, 2);--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "ld_notes" text;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "ld_decided_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD COLUMN "ld_decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD COLUMN "checklist_snapshot_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD COLUMN "executor_outcome" varchar(30);--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD COLUMN "reviewer_decision" varchar(30) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "acceptance_criteria_jsonb" jsonb;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "computed_result" varchar(20) DEFAULT 'pending' NOT NULL;--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD COLUMN "expense_receipt_threshold" numeric(18, 2) DEFAULT '500.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_delegator_user_id_users_id_fk" FOREIGN KEY ("delegator_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_delegate_user_id_users_id_fk" FOREIGN KEY ("delegate_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_review_delegates" ADD CONSTRAINT "project_review_delegates_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_dc_id_delivery_challans_id_fk" FOREIGN KEY ("dc_id") REFERENCES "public"."delivery_challans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_replacement_dc_id_delivery_challans_id_fk" FOREIGN KEY ("replacement_dc_id") REFERENCES "public"."delivery_challans"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discrepancy_reports" ADD CONSTRAINT "discrepancy_reports_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_handover_record_id_project_handover_records_id_fk" FOREIGN KEY ("handover_record_id") REFERENCES "public"."project_handover_records"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_file_id_project_private_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_accepted_by_user_id_users_id_fk" FOREIGN KEY ("accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_documents" ADD CONSTRAINT "project_handover_documents_waiver_approved_by_user_id_users_id_fk" FOREIGN KEY ("waiver_approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_review_delegates_lookup_idx" ON "project_review_delegates" USING btree ("company_id","delegate_user_id","permission_code","is_active");--> statement-breakpoint
CREATE INDEX "project_review_delegates_project_idx" ON "project_review_delegates" USING btree ("company_id","project_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "discrepancy_reports_dc_uidx" ON "discrepancy_reports" USING btree ("dc_id");--> statement-breakpoint
CREATE INDEX "discrepancy_reports_owner_status_idx" ON "discrepancy_reports" USING btree ("company_id","owner_user_id","status");--> statement-breakpoint
CREATE INDEX "discrepancy_reports_project_status_idx" ON "discrepancy_reports" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "project_handover_documents_version_uidx" ON "project_handover_documents" USING btree ("handover_record_id","document_type","version_number");--> statement-breakpoint
CREATE UNIQUE INDEX "project_handover_documents_current_type_uidx" ON "project_handover_documents" USING btree ("handover_record_id","document_type") WHERE "project_handover_documents"."is_current" = true;--> statement-breakpoint
CREATE UNIQUE INDEX "project_handover_documents_current_doc_uidx" ON "project_handover_documents" USING btree ("company_id","document_type","document_number") WHERE "project_handover_documents"."is_current" = true and "project_handover_documents"."document_number" is not null;--> statement-breakpoint
CREATE INDEX "project_handover_documents_project_idx" ON "project_handover_documents" USING btree ("company_id","project_id","document_type");--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_progress_reports" ADD CONSTRAINT "daily_progress_reports_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_delays" ADD CONSTRAINT "project_delays_eot_evidence_file_id_project_private_files_id_fk" FOREIGN KEY ("eot_evidence_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_delays" ADD CONSTRAINT "project_delays_eot_approved_by_users_id_fk" FOREIGN KEY ("eot_approved_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_delays" ADD CONSTRAINT "project_delays_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_expenses" ADD CONSTRAINT "project_expenses_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_variations" ADD CONSTRAINT "project_variations_customer_evidence_file_id_project_private_files_id_fk" FOREIGN KEY ("customer_evidence_file_id") REFERENCES "public"."project_private_files"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_variations" ADD CONSTRAINT "project_variations_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_clearance_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("clearance_uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_clearance_accepted_by_user_id_users_id_fk" FOREIGN KEY ("clearance_accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_noc_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("noc_uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_noc_accepted_by_user_id_users_id_fk" FOREIGN KEY ("noc_accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_completion_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("completion_uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_completion_accepted_by_user_id_users_id_fk" FOREIGN KEY ("completion_accepted_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_records_ld_decided_by_user_id_users_id_fk" FOREIGN KEY ("ld_decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_punch_items" ADD CONSTRAINT "project_punch_items_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "project_expenses_linked_bill_idx" ON "project_expenses" USING btree ("company_id","linked_vendor_bill_id");--> statement-breakpoint
ALTER TABLE "project_private_files" ADD CONSTRAINT "project_private_files_category_valid" CHECK ("project_private_files"."category" in ('expense_receipt', 'inspection_photo', 'test_certificate', 'punch_photo', 'handover_clearance', 'handover_noc', 'handover_completion', 'pod_photo', 'eot_evidence', 'variation_evidence', 'general'));--> statement-breakpoint
ALTER TABLE "delivery_challans" ADD CONSTRAINT "delivery_challans_resolution_type_valid" CHECK ("delivery_challans"."resolution_type" is null or "delivery_challans"."resolution_type" in ('vendor_claim_rtv', 'write_off', 'replacement_dc'));--> statement-breakpoint
ALTER TABLE "project_delays" ADD CONSTRAINT "project_delays_status_valid" CHECK ("project_delays"."status" in ('reported', 'under_review', 'approved', 'rejected', 'cancelled'));--> statement-breakpoint
ALTER TABLE "project_expenses" ADD CONSTRAINT "project_expenses_payment_mode_valid" CHECK ("project_expenses"."payment_mode" in ('petty_cash_advance', 'employee_reimbursement', 'direct_vendor'));--> statement-breakpoint
ALTER TABLE "project_expenses" ADD CONSTRAINT "project_expenses_threshold_tier_valid" CHECK ("project_expenses"."approval_threshold_tier" is null or "project_expenses"."approval_threshold_tier" in ('pm_level', 'senior_level'));--> statement-breakpoint
ALTER TABLE "project_expenses" ADD CONSTRAINT "project_expenses_status_valid" CHECK ("project_expenses"."status" in ('submitted', 'approved', 'rejected', 'reimbursed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_status_valid" CHECK ("project_milestones"."status" in ('pending', 'in_progress', 'completed', 'delayed', 'cancelled'));--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_status_valid" CHECK ("project_tasks"."status" in ('not_started', 'in_progress', 'completed', 'blocked', 'cancelled'));--> statement-breakpoint
ALTER TABLE "project_variations" ADD CONSTRAINT "project_variations_status_valid" CHECK ("project_variations"."status" in ('draft', 'under_review', 'approved_internal', 'submitted_to_customer', 'customer_approved', 'rejected', 'superseded', 'withdrawn', 'revoked', 'cancelled'));--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_ld_decision_valid" CHECK ("project_handover_records"."ld_decision" in ('pending', 'confirmed', 'waived'));--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_clearance_status_valid" CHECK ("project_handover_records"."clearance_certificate_status" in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived'));--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_noc_status_valid" CHECK ("project_handover_records"."noc_status" in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived'));--> statement-breakpoint
ALTER TABLE "project_handover_records" ADD CONSTRAINT "project_handover_comp_doc_status_valid" CHECK ("project_handover_records"."completion_document_status" in ('pending', 'uploaded', 'pending_review', 'accepted', 'rejected', 'waived'));--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_executor_outcome_valid" CHECK ("quality_inspections"."executor_outcome" is null or "quality_inspections"."executor_outcome" in ('passed', 'failed_with_punch_items', 'rejected'));--> statement-breakpoint
ALTER TABLE "quality_inspections" ADD CONSTRAINT "quality_inspections_reviewer_decision_valid" CHECK ("quality_inspections"."reviewer_decision" in ('pending', 'approved', 'returned'));--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD CONSTRAINT "quality_test_reports_computed_result_valid" CHECK ("quality_test_reports"."computed_result" in ('pass', 'fail', 'pending'));--> statement-breakpoint
ALTER TABLE "company_commercial_settings" ADD CONSTRAINT "company_commercial_settings_expense_receipt_nonneg" CHECK ("company_commercial_settings"."expense_receipt_threshold" >= 0);--> statement-breakpoint
UPDATE "quality_inspections" qi
SET "checklist_snapshot_jsonb" = COALESCE(qct."items", '[]'::jsonb),
    "executor_outcome" = CASE
      WHEN qi."status" IN ('passed', 'failed_with_punch_items', 'rejected') THEN qi."status"
      ELSE qi."executor_outcome"
    END,
    "reviewer_decision" = CASE
      WHEN qi."reviewed_by_user_id" IS NOT NULL THEN 'approved'
      ELSE 'pending'
    END
FROM "quality_checklist_templates" qct
WHERE qi."template_id" = qct."id"
  AND jsonb_array_length(qi."checklist_snapshot_jsonb") = 0;--> statement-breakpoint
UPDATE "quality_inspections"
SET "executor_outcome" = "status"
WHERE "status" IN ('passed', 'failed_with_punch_items', 'rejected')
  AND "executor_outcome" IS NULL;--> statement-breakpoint
UPDATE "project_handover_records"
SET "is_locked" = true
WHERE "status" IN ('operationally_complete', 'closed')
  AND "is_locked" = false;--> statement-breakpoint
UPDATE "project_commercial_baselines" pcb
SET "contractual_completion_date" = p."target_completion_date"
FROM "projects" p
WHERE pcb."project_id" = p."id"
  AND pcb."contractual_completion_date" IS NULL
  AND p."target_completion_date" IS NOT NULL;--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('project.closure.exception', 'Approve commercial closure exceptions when minor non-blocking items remain.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('management', 'system_admin')
  AND p."code" IN ('project.closure.exception')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;