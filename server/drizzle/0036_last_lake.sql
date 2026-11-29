CREATE TYPE "public"."credit_note_status" AS ENUM('draft', 'issued');--> statement-breakpoint
CREATE TYPE "public"."finance_payment_bucket" AS ENUM('cash', 'non_cash');--> statement-breakpoint
CREATE TYPE "public"."finance_payment_method" AS ENUM('cash', 'bank_transfer', 'cheque', 'upi', 'other');--> statement-breakpoint
CREATE TYPE "public"."invoice_status" AS ENUM('draft', 'pending_approval', 'issued', 'partially_paid', 'paid', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."receipt_status" AS ENUM('recorded', 'verified', 'reversed');--> statement-breakpoint
CREATE TYPE "public"."tally_export_format" AS ENUM('xlsx', 'csv', 'tally_xml');--> statement-breakpoint
CREATE TYPE "public"."vendor_bill_match_status" AS ENUM('matched', 'variance_flagged');--> statement-breakpoint
CREATE TYPE "public"."vendor_bill_status" AS ENUM('draft', 'pending_approval', 'approved', 'partially_paid', 'paid', 'cancelled');--> statement-breakpoint
CREATE TABLE "accounting_export_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"export_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"date_from" date NOT NULL,
	"date_to" date NOT NULL,
	"export_format" "tally_export_format" NOT NULL,
	"record_counts_json" jsonb NOT NULL,
	"file_storage_name" varchar(255) NOT NULL,
	"file_checksum_sha256" varchar(64) NOT NULL,
	"generated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "accounting_export_runs_dates_valid" CHECK ("accounting_export_runs"."date_to" >= "accounting_export_runs"."date_from")
);
--> statement-breakpoint
CREATE TABLE "credit_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"credit_note_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"status" "credit_note_status" DEFAULT 'draft' NOT NULL,
	"credit_date" date NOT NULL,
	"reason" text NOT NULL,
	"subtotal" numeric(18, 2) NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_amount" numeric(18, 2) NOT NULL,
	"pdf_storage_name" varchar(255),
	"pdf_checksum_sha256" varchar(64),
	"created_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"issued_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "credit_notes_reason_required" CHECK (length(trim("credit_notes"."reason")) > 0),
	CONSTRAINT "credit_notes_amounts_valid" CHECK ("credit_notes"."subtotal" >= 0 and "credit_notes"."tax_amount" >= 0 and "credit_notes"."total_amount" > 0 and "credit_notes"."total_amount" = "credit_notes"."subtotal" + "credit_notes"."tax_amount"),
	CONSTRAINT "credit_notes_row_version_positive" CHECK ("credit_notes"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "invoice_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"line_number" integer NOT NULL,
	"description" varchar(500) NOT NULL,
	"hsn_sac_code" varchar(30),
	"quantity" numeric(18, 4) NOT NULL,
	"unit_symbol" varchar(20) DEFAULT 'LS' NOT NULL,
	"unit_rate" numeric(18, 2) NOT NULL,
	"tax_percent" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"line_total" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_lines_number_positive" CHECK ("invoice_lines"."line_number" > 0),
	CONSTRAINT "invoice_lines_description_required" CHECK (length(trim("invoice_lines"."description")) > 0),
	CONSTRAINT "invoice_lines_quantity_positive" CHECK ("invoice_lines"."quantity" > 0),
	CONSTRAINT "invoice_lines_rate_nonnegative" CHECK ("invoice_lines"."unit_rate" >= 0),
	CONSTRAINT "invoice_lines_tax_percent_range" CHECK ("invoice_lines"."tax_percent" >= 0 and "invoice_lines"."tax_percent" <= 100),
	CONSTRAINT "invoice_lines_total_nonnegative" CHECK ("invoice_lines"."line_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "invoices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"invoice_number" varchar(40) NOT NULL,
	"project_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"quotation_revision_id" uuid,
	"milestone_id" uuid,
	"status" "invoice_status" DEFAULT 'draft' NOT NULL,
	"invoice_date" date NOT NULL,
	"due_date" date NOT NULL,
	"currency" varchar(3) DEFAULT 'INR' NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"discount_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"retention_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"rounding_adjustment" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"grand_total" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"credit_note_total" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"amount_paid" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"balance_due" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_breakdown_json" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"notes" text,
	"pdf_storage_name" varchar(255),
	"pdf_checksum_sha256" varchar(64),
	"created_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"issued_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoices_currency_format" CHECK ("invoices"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "invoices_dates_valid" CHECK ("invoices"."due_date" >= "invoices"."invoice_date"),
	CONSTRAINT "invoices_amounts_valid" CHECK ("invoices"."subtotal" >= 0 and "invoices"."discount_amount" >= 0 and "invoices"."tax_amount" >= 0 and "invoices"."retention_amount" >= 0 and "invoices"."grand_total" >= 0 and "invoices"."credit_note_total" >= 0 and "invoices"."amount_paid" >= 0 and "invoices"."balance_due" >= 0),
	CONSTRAINT "invoices_row_version_positive" CHECK ("invoices"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "receipt_allocations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"receipt_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"allocated_amount" numeric(18, 2) NOT NULL,
	"allocated_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipt_allocations_amount_positive" CHECK ("receipt_allocations"."allocated_amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "receipts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"receipt_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"payment_method" "finance_payment_method" NOT NULL,
	"payment_bucket" "finance_payment_bucket" NOT NULL,
	"receipt_date" date NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"allocated_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"unallocated_amount" numeric(18, 2) NOT NULL,
	"reference_number" varchar(160),
	"evidence_storage_name" varchar(255),
	"evidence_checksum_sha256" varchar(64),
	"evidence_mime_type" varchar(100),
	"evidence_original_name" varchar(255),
	"status" "receipt_status" DEFAULT 'recorded' NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"verified_by_user_id" uuid,
	"verified_at" timestamp with time zone,
	"reversal_reason" text,
	"reversed_at" timestamp with time zone,
	"notes" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "receipts_amount_positive" CHECK ("receipts"."amount" > 0),
	CONSTRAINT "receipts_allocations_consistent" CHECK ("receipts"."allocated_amount" >= 0 and "receipts"."unallocated_amount" >= 0 and "receipts"."allocated_amount" + "receipts"."unallocated_amount" = "receipts"."amount"),
	CONSTRAINT "receipts_bucket_consistent" CHECK (("receipts"."payment_method" = 'cash' and "receipts"."payment_bucket" = 'cash') or ("receipts"."payment_method" <> 'cash' and "receipts"."payment_bucket" = 'non_cash')),
	CONSTRAINT "receipts_row_version_positive" CHECK ("receipts"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_bill_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"vendor_bill_id" uuid NOT NULL,
	"purchase_order_line_id" uuid NOT NULL,
	"goods_receipt_line_id" uuid,
	"item_id" uuid NOT NULL,
	"description_snapshot" varchar(500) NOT NULL,
	"billed_quantity" numeric(18, 4) NOT NULL,
	"billed_unit_rate" numeric(18, 2) NOT NULL,
	"po_unit_rate" numeric(18, 2) NOT NULL,
	"accepted_grn_quantity" numeric(18, 4) DEFAULT '0.0000' NOT NULL,
	"tax_percent" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"line_total" numeric(18, 2) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bill_lines_qty_positive" CHECK ("vendor_bill_lines"."billed_quantity" > 0),
	CONSTRAINT "vendor_bill_lines_rates_nonnegative" CHECK ("vendor_bill_lines"."billed_unit_rate" >= 0 and "vendor_bill_lines"."po_unit_rate" >= 0 and "vendor_bill_lines"."accepted_grn_quantity" >= 0),
	CONSTRAINT "vendor_bill_lines_tax_percent_range" CHECK ("vendor_bill_lines"."tax_percent" >= 0 and "vendor_bill_lines"."tax_percent" <= 100),
	CONSTRAINT "vendor_bill_lines_total_nonnegative" CHECK ("vendor_bill_lines"."line_total" >= 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_bills" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"bill_entry_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"project_id" uuid,
	"vendor_id" uuid NOT NULL,
	"purchase_order_id" uuid NOT NULL,
	"vendor_invoice_number" varchar(100) NOT NULL,
	"bill_date" date NOT NULL,
	"due_date" date NOT NULL,
	"status" "vendor_bill_status" DEFAULT 'draft' NOT NULL,
	"subtotal" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tax_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"deduction_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"grand_total" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"amount_paid" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"balance_due" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"match_status" "vendor_bill_match_status" DEFAULT 'matched' NOT NULL,
	"variance_notes" text,
	"attachment_storage_name" varchar(255),
	"attachment_checksum_sha256" varchar(64),
	"attachment_mime_type" varchar(100),
	"attachment_original_name" varchar(255),
	"created_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_bills_vendor_invoice_required" CHECK (length(trim("vendor_bills"."vendor_invoice_number")) > 0),
	CONSTRAINT "vendor_bills_dates_valid" CHECK ("vendor_bills"."due_date" >= "vendor_bills"."bill_date"),
	CONSTRAINT "vendor_bills_amounts_valid" CHECK ("vendor_bills"."subtotal" >= 0 and "vendor_bills"."tax_amount" >= 0 and "vendor_bills"."deduction_amount" >= 0 and "vendor_bills"."grand_total" >= 0 and "vendor_bills"."amount_paid" >= 0 and "vendor_bills"."balance_due" >= 0),
	CONSTRAINT "vendor_bills_row_version_positive" CHECK ("vendor_bills"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "vendor_payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"payment_number" varchar(40) NOT NULL,
	"company_id" uuid NOT NULL,
	"vendor_id" uuid NOT NULL,
	"vendor_bill_id" uuid NOT NULL,
	"payment_date" date NOT NULL,
	"payment_method" "finance_payment_method" NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"reference_number" varchar(160),
	"status" "receipt_status" DEFAULT 'recorded' NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"verified_by_user_id" uuid,
	"verified_at" timestamp with time zone,
	"notes" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "vendor_payments_amount_positive" CHECK ("vendor_payments"."amount" > 0),
	CONSTRAINT "vendor_payments_row_version_positive" CHECK ("vendor_payments"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "accounting_export_runs" ADD CONSTRAINT "accounting_export_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounting_export_runs" ADD CONSTRAINT "accounting_export_runs_generated_by_user_id_users_id_fk" FOREIGN KEY ("generated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "credit_notes" ADD CONSTRAINT "credit_notes_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_lines" ADD CONSTRAINT "invoice_lines_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_quotation_revision_id_quotation_revisions_id_fk" FOREIGN KEY ("quotation_revision_id") REFERENCES "public"."quotation_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_milestone_id_project_milestones_id_fk" FOREIGN KEY ("milestone_id") REFERENCES "public"."project_milestones"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_receipt_id_receipts_id_fk" FOREIGN KEY ("receipt_id") REFERENCES "public"."receipts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipt_allocations" ADD CONSTRAINT "receipt_allocations_allocated_by_user_id_users_id_fk" FOREIGN KEY ("allocated_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "receipts" ADD CONSTRAINT "receipts_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_vendor_bill_id_vendor_bills_id_fk" FOREIGN KEY ("vendor_bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_purchase_order_line_id_purchase_order_lines_id_fk" FOREIGN KEY ("purchase_order_line_id") REFERENCES "public"."purchase_order_lines"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_goods_receipt_line_id_goods_receipt_lines_id_fk" FOREIGN KEY ("goods_receipt_line_id") REFERENCES "public"."goods_receipt_lines"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bill_lines" ADD CONSTRAINT "vendor_bill_lines_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_purchase_order_id_purchase_orders_id_fk" FOREIGN KEY ("purchase_order_id") REFERENCES "public"."purchase_orders"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_bills" ADD CONSTRAINT "vendor_bills_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_vendor_id_vendors_id_fk" FOREIGN KEY ("vendor_id") REFERENCES "public"."vendors"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_vendor_bill_id_vendor_bills_id_fk" FOREIGN KEY ("vendor_bill_id") REFERENCES "public"."vendor_bills"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_verified_by_user_id_users_id_fk" FOREIGN KEY ("verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "accounting_export_runs_company_number_uidx" ON "accounting_export_runs" USING btree ("company_id","export_number");--> statement-breakpoint
CREATE INDEX "accounting_export_runs_company_created_idx" ON "accounting_export_runs" USING btree ("company_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "credit_notes_company_number_uidx" ON "credit_notes" USING btree ("company_id","credit_note_number");--> statement-breakpoint
CREATE INDEX "credit_notes_company_invoice_idx" ON "credit_notes" USING btree ("company_id","invoice_id","status");--> statement-breakpoint
CREATE INDEX "credit_notes_company_project_idx" ON "credit_notes" USING btree ("company_id","project_id","credit_date");--> statement-breakpoint
CREATE UNIQUE INDEX "invoice_lines_invoice_line_uidx" ON "invoice_lines" USING btree ("invoice_id","line_number");--> statement-breakpoint
CREATE INDEX "invoice_lines_company_invoice_idx" ON "invoice_lines" USING btree ("company_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_company_number_uidx" ON "invoices" USING btree ("company_id","invoice_number");--> statement-breakpoint
CREATE INDEX "invoices_company_project_idx" ON "invoices" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE INDEX "invoices_company_customer_idx" ON "invoices" USING btree ("company_id","customer_id","invoice_date");--> statement-breakpoint
CREATE INDEX "invoices_milestone_idx" ON "invoices" USING btree ("company_id","milestone_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipt_allocations_receipt_invoice_uidx" ON "receipt_allocations" USING btree ("receipt_id","invoice_id");--> statement-breakpoint
CREATE INDEX "receipt_allocations_company_invoice_idx" ON "receipt_allocations" USING btree ("company_id","invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "receipts_company_number_uidx" ON "receipts" USING btree ("company_id","receipt_number");--> statement-breakpoint
CREATE INDEX "receipts_company_project_idx" ON "receipts" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE INDEX "receipts_company_bucket_idx" ON "receipts" USING btree ("company_id","project_id","payment_bucket");--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_bill_idx" ON "vendor_bill_lines" USING btree ("company_id","vendor_bill_id");--> statement-breakpoint
CREATE INDEX "vendor_bill_lines_po_line_idx" ON "vendor_bill_lines" USING btree ("company_id","purchase_order_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_bills_company_entry_number_uidx" ON "vendor_bills" USING btree ("company_id","bill_entry_number");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_bills_company_vendor_invoice_uidx" ON "vendor_bills" USING btree ("company_id","vendor_id","vendor_invoice_number");--> statement-breakpoint
CREATE INDEX "vendor_bills_company_po_idx" ON "vendor_bills" USING btree ("company_id","purchase_order_id","status");--> statement-breakpoint
CREATE INDEX "vendor_bills_company_project_idx" ON "vendor_bills" USING btree ("company_id","project_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "vendor_payments_company_number_uidx" ON "vendor_payments" USING btree ("company_id","payment_number");--> statement-breakpoint
CREATE INDEX "vendor_payments_company_bill_idx" ON "vendor_payments" USING btree ("company_id","vendor_bill_id","status");--> statement-breakpoint
CREATE INDEX "vendor_payments_company_vendor_idx" ON "vendor_payments" USING btree ("company_id","vendor_id","payment_date");--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('finance.invoice.read', 'View customer invoices and credit notes in finance or assigned project scope.'),
  ('finance.invoice.manage', 'Create, edit, and submit draft customer invoices and credit notes.'),
  ('finance.invoice.approve', 'Approve and issue customer invoices and credit notes.'),
  ('finance.receipt.read', 'View customer cash and non-cash receipts and allocations.'),
  ('finance.receipt.manage', 'Record customer cash/non-cash receipts and allocate them to issued invoices.'),
  ('finance.receipt.verify', 'Independently verify or reverse recorded customer receipts.'),
  ('finance.vendor_bill.read', 'View vendor bills, 3-way match results, and vendor payments.'),
  ('finance.vendor_bill.manage', 'Create vendor bills from purchase orders/GRNs and record vendor payments.'),
  ('finance.vendor_bill.approve', 'Approve vendor bills (including 3-way match variances) and verify vendor payments.'),
  ('finance.pnl.read', 'View project profitability, margin, contract baseline, and cost rollups.'),
  ('finance.export.execute', 'Generate and download accounting exports for Tally.')
ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" LIKE 'finance.%'
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN (
    'crm.customer.read',
    'procurement.vendor.read',
    'procurement.purchase_order.read',
    'procurement.goods_receipt.read',
    'project.read',
    'project.execution.read',
    'finance.invoice.read',
    'finance.invoice.manage',
    'finance.invoice.approve',
    'finance.receipt.read',
    'finance.receipt.manage',
    'finance.receipt.verify',
    'finance.vendor_bill.read',
    'finance.vendor_bill.manage',
    'finance.vendor_bill.approve',
    'finance.pnl.read',
    'finance.export.execute'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'finance.invoice.read',
    'finance.invoice.approve',
    'finance.receipt.read',
    'finance.receipt.verify',
    'finance.vendor_bill.read',
    'finance.vendor_bill.approve',
    'finance.pnl.read',
    'finance.export.execute'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'project_manager'
  AND p."code" IN (
    'finance.invoice.read',
    'finance.receipt.read',
    'finance.vendor_bill.read',
    'finance.pnl.read'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;