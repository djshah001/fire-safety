CREATE TYPE "public"."project_billing_mode" AS ENUM('legacy_milestone', 'payment_schedule');--> statement-breakpoint
CREATE TYPE "public"."project_pack_task_type" AS ENUM('execution', 'procurement', 'quality_gate', 'statutory', 'closeout');--> statement-breakpoint
CREATE TYPE "public"."project_task_progress_source" AS ENUM('manual_dpr', 'system_hook');--> statement-breakpoint
CREATE TYPE "public"."project_payment_schedule_billing_status" AS ENUM('pending', 'ready_for_invoicing', 'invoiced', 'credited');--> statement-breakpoint
CREATE TYPE "public"."project_payment_schedule_row_type" AS ENUM('base_contract', 'variation_addition', 'variation_credit');--> statement-breakpoint
CREATE TYPE "public"."project_payment_schedule_trigger_type" AS ENUM('on_project_start', 'on_milestone_complete', 'on_gate_verified', 'variation');--> statement-breakpoint
CREATE TABLE "project_applied_packs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"pack_id" uuid NOT NULL,
	"pack_version" integer NOT NULL,
	"applied_by" uuid NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "project_system_pack_tasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"pack_id" uuid NOT NULL,
	"code" varchar(50) NOT NULL,
	"title" varchar(200) NOT NULL,
	"task_type" "project_pack_task_type" NOT NULL,
	"default_role" text,
	"duration_days" integer NOT NULL,
	"order_index" integer NOT NULL,
	"depends_on_task_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"requires_pack_codes" text[] DEFAULT '{}'::text[] NOT NULL,
	"default_weightage" numeric(5, 2) NOT NULL,
	"required_test_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"auto_hook_type" text,
	"is_external_wait" boolean DEFAULT false NOT NULL,
	"external_wait_party" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_system_pack_tasks_duration_positive" CHECK ("project_system_pack_tasks"."duration_days" > 0),
	CONSTRAINT "project_system_pack_tasks_weightage_positive" CHECK ("project_system_pack_tasks"."default_weightage" > 0)
);
--> statement-breakpoint
CREATE TABLE "project_system_packs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid,
	"cloned_from_pack_id" uuid,
	"code" varchar(50) NOT NULL,
	"name" varchar(150) NOT NULL,
	"description" text,
	"is_core" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"order_index" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_system_packs_version_positive" CHECK ("project_system_packs"."version" > 0)
);
--> statement-breakpoint
CREATE TABLE "project_payment_milestones" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"row_type" "project_payment_schedule_row_type" DEFAULT 'base_contract' NOT NULL,
	"title" text NOT NULL,
	"order_index" integer NOT NULL,
	"billing_percentage" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"non_cash_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"cash_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"trigger_type" "project_payment_schedule_trigger_type" NOT NULL,
	"linked_milestone_id" uuid,
	"needs_trigger_relink" boolean DEFAULT false NOT NULL,
	"required_gate_type" text,
	"variation_id" uuid,
	"billing_status" "project_payment_schedule_billing_status" DEFAULT 'pending' NOT NULL,
	"invoice_id" uuid,
	"superseded_invoice_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"credit_note_id" uuid,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "project_payment_milestones_trigger_milestone" CHECK ("project_payment_milestones"."trigger_type" <> 'on_milestone_complete' or "project_payment_milestones"."linked_milestone_id" is not null or "project_payment_milestones"."needs_trigger_relink" = true),
	CONSTRAINT "project_payment_milestones_trigger_gate" CHECK ("project_payment_milestones"."trigger_type" <> 'on_gate_verified' or "project_payment_milestones"."required_gate_type" is not null),
	CONSTRAINT "project_payment_milestones_amount_valid" CHECK ("project_payment_milestones"."row_type" = 'variation_credit' or "project_payment_milestones"."amount" >= 0),
	CONSTRAINT "project_payment_milestones_split_sum" CHECK ("project_payment_milestones"."non_cash_amount" + "project_payment_milestones"."cash_amount" = "project_payment_milestones"."amount"),
	CONSTRAINT "project_payment_milestones_row_version_positive" CHECK ("project_payment_milestones"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "billing_mode" "project_billing_mode" DEFAULT 'legacy_milestone' NOT NULL;--> statement-breakpoint
ALTER TABLE "delivery_challan_lines" ADD COLUMN "system_pack_code" text;--> statement-breakpoint
ALTER TABLE "material_issue_request_lines" ADD COLUMN "system_pack_code" text;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "source_pack_id" uuid;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD COLUMN "progress_weight" numeric(5, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "source_pack_id" uuid;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "source_pack_task_id" uuid;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "task_type" text DEFAULT 'execution' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "progress_source" "project_task_progress_source" DEFAULT 'manual_dpr' NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "required_test_types" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "auto_hook_type" text;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "is_external_wait" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "external_wait_party" text;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD COLUMN "linked_delay_id" uuid;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "linked_task_id" uuid;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD COLUMN "system_pack_code" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "payment_schedule_row_id" uuid;--> statement-breakpoint
ALTER TABLE "project_applied_packs" ADD CONSTRAINT "project_applied_packs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_applied_packs" ADD CONSTRAINT "project_applied_packs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_applied_packs" ADD CONSTRAINT "project_applied_packs_pack_id_project_system_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."project_system_packs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_applied_packs" ADD CONSTRAINT "project_applied_packs_applied_by_users_id_fk" FOREIGN KEY ("applied_by") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_system_pack_tasks" ADD CONSTRAINT "project_system_pack_tasks_pack_id_project_system_packs_id_fk" FOREIGN KEY ("pack_id") REFERENCES "public"."project_system_packs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_system_packs" ADD CONSTRAINT "project_system_packs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_system_packs" ADD CONSTRAINT "project_system_packs_cloned_from_pack_id_project_system_packs_id_fk" FOREIGN KEY ("cloned_from_pack_id") REFERENCES "public"."project_system_packs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_linked_milestone_id_project_milestones_id_fk" FOREIGN KEY ("linked_milestone_id") REFERENCES "public"."project_milestones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_variation_id_project_variations_id_fk" FOREIGN KEY ("variation_id") REFERENCES "public"."project_variations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_payment_milestones" ADD CONSTRAINT "project_payment_milestones_credit_note_id_credit_notes_id_fk" FOREIGN KEY ("credit_note_id") REFERENCES "public"."credit_notes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "project_applied_packs_project_pack_uidx" ON "project_applied_packs" USING btree ("project_id","pack_id");--> statement-breakpoint
CREATE INDEX "project_applied_packs_company_project_idx" ON "project_applied_packs" USING btree ("company_id","project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_system_pack_tasks_pack_code_uidx" ON "project_system_pack_tasks" USING btree ("pack_id","code");--> statement-breakpoint
CREATE INDEX "project_system_pack_tasks_pack_active_idx" ON "project_system_pack_tasks" USING btree ("pack_id","is_active","order_index");--> statement-breakpoint
CREATE UNIQUE INDEX "project_system_packs_global_code_uidx" ON "project_system_packs" USING btree ("code") WHERE "project_system_packs"."company_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "project_system_packs_company_code_uidx" ON "project_system_packs" USING btree ("company_id","code") WHERE "project_system_packs"."company_id" is not null;--> statement-breakpoint
CREATE INDEX "project_system_packs_company_active_idx" ON "project_system_packs" USING btree ("company_id","is_active","order_index");--> statement-breakpoint
CREATE INDEX "project_payment_milestones_project_order_idx" ON "project_payment_milestones" USING btree ("company_id","project_id","order_index");--> statement-breakpoint
CREATE INDEX "project_payment_milestones_linked_milestone_idx" ON "project_payment_milestones" USING btree ("company_id","linked_milestone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "project_payment_milestones_invoice_uidx" ON "project_payment_milestones" USING btree ("invoice_id") WHERE "project_payment_milestones"."invoice_id" is not null;--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_source_pack_id_project_system_packs_id_fk" FOREIGN KEY ("source_pack_id") REFERENCES "public"."project_system_packs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_source_pack_id_project_system_packs_id_fk" FOREIGN KEY ("source_pack_id") REFERENCES "public"."project_system_packs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_source_pack_task_id_project_system_pack_tasks_id_fk" FOREIGN KEY ("source_pack_task_id") REFERENCES "public"."project_system_pack_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_linked_delay_id_project_delays_id_fk" FOREIGN KEY ("linked_delay_id") REFERENCES "public"."project_delays"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "quality_test_reports" ADD CONSTRAINT "quality_test_reports_linked_task_id_project_tasks_id_fk" FOREIGN KEY ("linked_task_id") REFERENCES "public"."project_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_schedule_row_id_project_payment_milestones_id_fk" FOREIGN KEY ("payment_schedule_row_id") REFERENCES "public"."project_payment_milestones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_payment_schedule_active_uidx" ON "invoices" USING btree ("payment_schedule_row_id") WHERE "invoices"."payment_schedule_row_id" is not null and "invoices"."status" <> 'cancelled' and "invoices"."credit_note_total" < "invoices"."grand_total";--> statement-breakpoint
ALTER TABLE "project_milestones" ADD CONSTRAINT "project_milestones_progress_weight_valid" CHECK ("project_milestones"."progress_weight" >= 0 and "project_milestones"."progress_weight" <= 100);--> statement-breakpoint
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_task_type_valid" CHECK ("project_tasks"."task_type" in ('execution', 'procurement', 'quality_gate', 'statutory', 'closeout'));--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_single_milestone_source" CHECK (not ("invoices"."milestone_id" is not null and "invoices"."payment_schedule_row_id" is not null));--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('project.template.manage', 'Clone, edit, and manage company project system packs and execution templates.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('management', 'system_admin')
  AND p."code" IN ('project.template.manage')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
