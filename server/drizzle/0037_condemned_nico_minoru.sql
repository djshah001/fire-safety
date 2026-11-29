CREATE TYPE "public"."amc_asset_category" AS ENUM('hydrant_piping', 'fire_alarm', 'sprinkler_system', 'fire_pump', 'extinguishers', 'general');--> statement-breakpoint
CREATE TYPE "public"."amc_asset_status" AS ENUM('active', 'decommissioned');--> statement-breakpoint
CREATE TYPE "public"."amc_billing_frequency" AS ENUM('upfront', 'quarterly', 'half_yearly');--> statement-breakpoint
CREATE TYPE "public"."amc_billing_status" AS ENUM('pending', 'ready_for_invoicing', 'invoiced');--> statement-breakpoint
CREATE TYPE "public"."amc_contract_status" AS ENUM('draft', 'active', 'expired', 'renewed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."amc_contract_type" AS ENUM('comprehensive', 'non_comprehensive');--> statement-breakpoint
CREATE TYPE "public"."amc_spare_billing_status" AS ENUM('not_billable', 'ready_for_invoicing', 'invoiced');--> statement-breakpoint
CREATE TYPE "public"."amc_ticket_priority" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."amc_ticket_status" AS ENUM('open', 'assigned', 'in_progress', 'resolved', 'closed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."amc_visit_frequency" AS ENUM('monthly', 'quarterly', 'half_yearly');--> statement-breakpoint
CREATE TYPE "public"."amc_visit_status" AS ENUM('scheduled', 'in_progress', 'completed', 'verified', 'missed', 'cancelled');--> statement-breakpoint
ALTER TYPE "public"."stock_ledger_source_type" ADD VALUE 'amc_spare_issue';--> statement-breakpoint
CREATE TABLE "amc_billing_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"amc_contract_id" uuid NOT NULL,
	"installment_number" integer NOT NULL,
	"due_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"billing_status" "amc_billing_status" DEFAULT 'pending' NOT NULL,
	"linked_invoice_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_billing_schedules_installment_positive" CHECK ("amc_billing_schedules"."installment_number" > 0),
	CONSTRAINT "amc_billing_schedules_amount_nonnegative" CHECK ("amc_billing_schedules"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "amc_contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"amc_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"source_project_id" uuid,
	"renewed_from_amc_id" uuid,
	"contract_type" "amc_contract_type" NOT NULL,
	"status" "amc_contract_status" DEFAULT 'draft' NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"visit_frequency" "amc_visit_frequency" NOT NULL,
	"billing_frequency" "amc_billing_frequency" NOT NULL,
	"contract_value" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"assigned_manager_user_id" uuid NOT NULL,
	"default_technician_user_id" uuid,
	"terms_notes" text,
	"expiry_alert_60d_sent_at" timestamp with time zone,
	"expiry_alert_30d_sent_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_contracts_dates_valid" CHECK ("amc_contracts"."end_date" >= "amc_contracts"."start_date"),
	CONSTRAINT "amc_contracts_value_nonnegative" CHECK ("amc_contracts"."contract_value" >= 0),
	CONSTRAINT "amc_contracts_currency_format" CHECK ("amc_contracts"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "amc_contracts_row_version_positive" CHECK ("amc_contracts"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "amc_installed_assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"amc_contract_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"item_id" uuid,
	"asset_name" varchar(240) NOT NULL,
	"asset_category" "amc_asset_category" DEFAULT 'general' NOT NULL,
	"brand_make" varchar(120),
	"model_serial_no" varchar(160),
	"location_tag" varchar(200),
	"quantity" numeric(18, 4) DEFAULT '1.0000' NOT NULL,
	"warranty_end_date" date,
	"next_refill_or_hydrotest_date" date,
	"refill_alert_sent_at" timestamp with time zone,
	"status" "amc_asset_status" DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_installed_assets_name_required" CHECK (length(trim("amc_installed_assets"."asset_name")) > 0),
	CONSTRAINT "amc_installed_assets_quantity_positive" CHECK ("amc_installed_assets"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "amc_service_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"ticket_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"amc_contract_id" uuid NOT NULL,
	"asset_id" uuid,
	"priority" "amc_ticket_priority" DEFAULT 'medium' NOT NULL,
	"reported_by_name" varchar(160) NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"issue_description" text NOT NULL,
	"assigned_technician_user_id" uuid,
	"root_cause" text,
	"resolution_notes" text,
	"client_signatory_name" varchar(160),
	"status" "amc_ticket_status" DEFAULT 'open' NOT NULL,
	"resolved_at" timestamp with time zone,
	"closed_by_user_id" uuid,
	"closed_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_service_tickets_reported_by_required" CHECK (length(trim("amc_service_tickets"."reported_by_name")) > 0),
	CONSTRAINT "amc_service_tickets_issue_required" CHECK (length(trim("amc_service_tickets"."issue_description")) > 0),
	CONSTRAINT "amc_service_tickets_row_version_positive" CHECK ("amc_service_tickets"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "amc_spare_consumptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"amc_contract_id" uuid NOT NULL,
	"visit_id" uuid,
	"ticket_id" uuid,
	"warehouse_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"brand_offering_id" uuid,
	"quantity" numeric(18, 4) NOT NULL,
	"unit_rate" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"is_billable" boolean DEFAULT false NOT NULL,
	"billing_status" "amc_spare_billing_status" DEFAULT 'not_billable' NOT NULL,
	"linked_invoice_id" uuid,
	"stock_ledger_entry_id" uuid,
	"consumed_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_spare_consumptions_source_target_required" CHECK ("amc_spare_consumptions"."visit_id" is not null or "amc_spare_consumptions"."ticket_id" is not null),
	CONSTRAINT "amc_spare_consumptions_qty_positive" CHECK ("amc_spare_consumptions"."quantity" > 0),
	CONSTRAINT "amc_spare_consumptions_rate_nonnegative" CHECK ("amc_spare_consumptions"."unit_rate" >= 0)
);
--> statement-breakpoint
CREATE TABLE "amc_visits" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"visit_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"amc_contract_id" uuid NOT NULL,
	"scheduled_date" date NOT NULL,
	"actual_visit_date" date,
	"assigned_technician_user_id" uuid,
	"checklist_template_id" uuid,
	"checklist_results_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"findings_summary" text,
	"client_signatory_name" varchar(160),
	"client_remarks" text,
	"photo_storage_names_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"report_pdf_storage_name" varchar(255),
	"report_pdf_checksum_sha256" varchar(64),
	"status" "amc_visit_status" DEFAULT 'scheduled' NOT NULL,
	"completed_by_user_id" uuid,
	"completed_at" timestamp with time zone,
	"verified_by_user_id" uuid,
	"verified_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "amc_visits_row_version_positive" CHECK ("amc_visits"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "credit_notes" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "invoices" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "receipts" ALTER COLUMN "project_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD COLUMN "amc_contract_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "amc_contract_id" uuid;--> statement-breakpoint
ALTER TABLE "receipts" ADD COLUMN "amc_contract_id" uuid;--> statement-breakpoint
ALTER TABLE "amc_billing_schedules" ADD CONSTRAINT "amc_billing_schedules_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_billing_schedules" ADD CONSTRAINT "amc_billing_schedules_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_billing_schedules" ADD CONSTRAINT "amc_billing_schedules_linked_invoice_id_invoices_id_fk" FOREIGN KEY ("linked_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_source_project_id_projects_id_fk" FOREIGN KEY ("source_project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_renewed_from_amc_id_amc_contracts_id_fk" FOREIGN KEY ("renewed_from_amc_id") REFERENCES "public"."amc_contracts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_assigned_manager_user_id_users_id_fk" FOREIGN KEY ("assigned_manager_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_default_technician_user_id_users_id_fk" FOREIGN KEY ("default_technician_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_contracts" ADD CONSTRAINT "amc_contracts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_installed_assets" ADD CONSTRAINT "amc_installed_assets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_installed_assets" ADD CONSTRAINT "amc_installed_assets_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_installed_assets" ADD CONSTRAINT "amc_installed_assets_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_installed_assets" ADD CONSTRAINT "amc_installed_assets_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_asset_id_amc_installed_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."amc_installed_assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_assigned_technician_user_id_users_id_fk" FOREIGN KEY ("assigned_technician_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_service_tickets" ADD CONSTRAINT "amc_service_tickets_closed_by_user_id_users_id_fk" FOREIGN KEY ("closed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_visit_id_amc_visits_id_fk" FOREIGN KEY ("visit_id") REFERENCES "public"."amc_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_ticket_id_amc_service_tickets_id_fk" FOREIGN KEY ("ticket_id") REFERENCES "public"."amc_service_tickets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_warehouse_id_warehouses_id_fk" FOREIGN KEY ("warehouse_id") REFERENCES "public"."warehouses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_brand_offering_id_item_brand_offerings_id_fk" FOREIGN KEY ("brand_offering_id") REFERENCES "public"."item_brand_offerings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_linked_invoice_id_invoices_id_fk" FOREIGN KEY ("linked_invoice_id") REFERENCES "public"."invoices"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_stock_ledger_entry_id_stock_ledger_entries_id_fk" FOREIGN KEY ("stock_ledger_entry_id") REFERENCES "public"."stock_ledger_entries"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_spare_consumptions" ADD CONSTRAINT "amc_spare_consumptions_consumed_by_user_id_users_id_fk" FOREIGN KEY ("consumed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_amc_contract_id_amc_contracts_id_fk" FOREIGN KEY ("amc_contract_id") REFERENCES "public"."amc_contracts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_assigned_technician_user_id_users_id_fk" FOREIGN KEY ("assigned_technician_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_checklist_template_id_quality_checklist_templates_id_fk" FOREIGN KEY ("checklist_template_id") REFERENCES "public"."quality_checklist_templates"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_completed_by_user_id_users_id_fk" FOREIGN KEY ("completed_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "amc_visits" ADD CONSTRAINT "amc_visits_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "amc_billing_schedules_contract_installment_uidx" ON "amc_billing_schedules" USING btree ("amc_contract_id","installment_number");--> statement-breakpoint
CREATE INDEX "amc_billing_schedules_company_status_due_idx" ON "amc_billing_schedules" USING btree ("company_id","billing_status","due_date");--> statement-breakpoint
CREATE UNIQUE INDEX "amc_contracts_company_number_uidx" ON "amc_contracts" USING btree ("company_id","amc_number");--> statement-breakpoint
CREATE INDEX "amc_contracts_company_status_idx" ON "amc_contracts" USING btree ("company_id","status","end_date");--> statement-breakpoint
CREATE INDEX "amc_contracts_company_customer_idx" ON "amc_contracts" USING btree ("company_id","customer_id");--> statement-breakpoint
CREATE INDEX "amc_contracts_source_project_idx" ON "amc_contracts" USING btree ("company_id","source_project_id");--> statement-breakpoint
CREATE INDEX "amc_installed_assets_contract_idx" ON "amc_installed_assets" USING btree ("company_id","amc_contract_id","status");--> statement-breakpoint
CREATE INDEX "amc_installed_assets_refill_idx" ON "amc_installed_assets" USING btree ("company_id","next_refill_or_hydrotest_date","status");--> statement-breakpoint
CREATE UNIQUE INDEX "amc_service_tickets_company_number_uidx" ON "amc_service_tickets" USING btree ("company_id","ticket_number");--> statement-breakpoint
CREATE INDEX "amc_service_tickets_contract_status_idx" ON "amc_service_tickets" USING btree ("company_id","amc_contract_id","status","priority");--> statement-breakpoint
CREATE INDEX "amc_service_tickets_technician_idx" ON "amc_service_tickets" USING btree ("company_id","assigned_technician_user_id","status");--> statement-breakpoint
CREATE INDEX "amc_spare_consumptions_contract_idx" ON "amc_spare_consumptions" USING btree ("company_id","amc_contract_id","billing_status");--> statement-breakpoint
CREATE INDEX "amc_spare_consumptions_visit_idx" ON "amc_spare_consumptions" USING btree ("visit_id");--> statement-breakpoint
CREATE INDEX "amc_spare_consumptions_ticket_idx" ON "amc_spare_consumptions" USING btree ("ticket_id");--> statement-breakpoint
CREATE UNIQUE INDEX "amc_visits_company_number_uidx" ON "amc_visits" USING btree ("company_id","visit_number");--> statement-breakpoint
CREATE INDEX "amc_visits_contract_status_idx" ON "amc_visits" USING btree ("company_id","amc_contract_id","status","scheduled_date");--> statement-breakpoint
CREATE INDEX "amc_visits_technician_idx" ON "amc_visits" USING btree ("company_id","assigned_technician_user_id","status");--> statement-breakpoint
CREATE INDEX "invoices_company_amc_idx" ON "invoices" USING btree ("company_id","amc_contract_id","status");--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_project_or_amc_required" CHECK ("invoices"."project_id" is not null or "invoices"."amc_contract_id" is not null);--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('amc.contract.read', 'View AMC contracts, installed site assets, and billing schedules.'),
  ('amc.contract.manage', 'Create, edit, activate, and renew AMC contracts and installed site assets.'),
  ('amc.visit.read', 'View scheduled and completed preventive maintenance (PM) visits.'),
  ('amc.visit.execute', 'Assign, execute, and complete preventive maintenance (PM) visits with checklists and photos.'),
  ('amc.visit.verify', 'Independently verify completed PM visits and generate signed AMC service report PDFs.'),
  ('amc.ticket.read', 'View AMC breakdown and reactive service tickets.'),
  ('amc.ticket.manage', 'Log, assign, resolve, and close AMC breakdown service tickets.'),
  ('amc.spares.consume', 'Consume warehouse spare parts on AMC PM visits or breakdown tickets.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('system_admin', 'management', 'project_manager')
  AND p."code" LIKE 'amc.%'
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'site_engineer'
  AND p."code" IN (
    'amc.contract.read',
    'amc.visit.read',
    'amc.visit.execute',
    'amc.ticket.read',
    'amc.ticket.manage',
    'amc.spares.consume'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN ('amc.contract.read', 'amc.visit.read', 'amc.ticket.read')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;