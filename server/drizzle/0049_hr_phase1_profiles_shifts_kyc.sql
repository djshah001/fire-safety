CREATE TABLE "hr_departments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_departments_row_version_positive" CHECK ("hr_departments"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_designations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(120) NOT NULL,
	"department_id" uuid,
	"is_active" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_designations_row_version_positive" CHECK ("hr_designations"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_employee_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"document_type" varchar(40) NOT NULL,
	"title" varchar(160) NOT NULL,
	"original_name" varchar(255) NOT NULL,
	"storage_name" varchar(255) NOT NULL,
	"mime_type" varchar(120) NOT NULL,
	"size_bytes" integer NOT NULL,
	"checksum_sha256" varchar(64) NOT NULL,
	"issued_date" date,
	"expiry_date" date,
	"is_archived" boolean DEFAULT false NOT NULL,
	"uploaded_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_employee_documents_type_valid" CHECK ("hr_employee_documents"."document_type" in ('offer_letter', 'appointment_letter', 'pan_card', 'aadhaar_card', 'cancelled_cheque', 'safety_certificate', 'police_verification', 'experience_letter', 'other')),
	CONSTRAINT "hr_employee_documents_size_positive" CHECK ("hr_employee_documents"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_employees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"user_id" uuid,
	"employee_code" varchar(50) NOT NULL,
	"biometric_user_id" varchar(64),
	"full_name" varchar(160) NOT NULL,
	"work_email" varchar(180),
	"personal_email" varchar(180),
	"phone" varchar(20),
	"alternate_phone" varchar(20),
	"emergency_contact_name" varchar(120),
	"emergency_contact_phone" varchar(20),
	"emergency_contact_relation" varchar(60),
	"date_of_birth" date,
	"gender" varchar(20),
	"current_address" text,
	"permanent_address" text,
	"branch_id" uuid,
	"department_id" uuid,
	"designation_id" uuid,
	"reporting_manager_employee_id" uuid,
	"default_shift_id" uuid,
	"employment_type" varchar(30) DEFAULT 'permanent' NOT NULL,
	"employment_status" varchar(30) DEFAULT 'active' NOT NULL,
	"joining_date" date NOT NULL,
	"probation_end_date" date,
	"confirmation_date" date,
	"resignation_date" date,
	"exit_date" date,
	"pan" varchar(10),
	"aadhaar_last4" varchar(4),
	"pf_uan" varchar(20),
	"esic_number" varchar(30),
	"bank_account_holder_name" varchar(160),
	"bank_name" varchar(120),
	"bank_branch" varchar(120),
	"bank_account_number" varchar(40),
	"bank_ifsc_code" varchar(11),
	"upi_id" varchar(100),
	"bank_verification_status" varchar(30) DEFAULT 'unprovided' NOT NULL,
	"bank_updated_by_user_id" uuid,
	"bank_verified_by_user_id" uuid,
	"bank_verified_at" timestamp with time zone,
	"notes" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_employees_gender_valid" CHECK ("hr_employees"."gender" is null or "hr_employees"."gender" in ('male', 'female', 'other', 'prefer_not_to_say')),
	CONSTRAINT "hr_employees_employment_type_valid" CHECK ("hr_employees"."employment_type" in ('permanent', 'contract', 'field_technician', 'intern', 'consultant')),
	CONSTRAINT "hr_employees_employment_status_valid" CHECK ("hr_employees"."employment_status" in ('active', 'probation', 'on_notice', 'exited', 'suspended')),
	CONSTRAINT "hr_employees_bank_status_valid" CHECK ("hr_employees"."bank_verification_status" in ('unprovided', 'pending_verification', 'verified')),
	CONSTRAINT "hr_employees_no_self_manager" CHECK ("hr_employees"."reporting_manager_employee_id" is null or "hr_employees"."reporting_manager_employee_id" <> "hr_employees"."id"),
	CONSTRAINT "hr_employees_confirmation_ge_joining" CHECK ("hr_employees"."confirmation_date" is null or "hr_employees"."confirmation_date" >= "hr_employees"."joining_date"),
	CONSTRAINT "hr_employees_resignation_ge_joining" CHECK ("hr_employees"."resignation_date" is null or "hr_employees"."resignation_date" >= "hr_employees"."joining_date"),
	CONSTRAINT "hr_employees_exit_ge_joining" CHECK ("hr_employees"."exit_date" is null or "hr_employees"."exit_date" >= "hr_employees"."joining_date"),
	CONSTRAINT "hr_employees_exited_requires_exit_date" CHECK ("hr_employees"."employment_status" <> 'exited' or "hr_employees"."exit_date" is not null),
	CONSTRAINT "hr_employees_aadhaar_last4_format" CHECK ("hr_employees"."aadhaar_last4" is null or "hr_employees"."aadhaar_last4" ~ '^[0-9]{4}$'),
	CONSTRAINT "hr_employees_row_version_positive" CHECK ("hr_employees"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_shifts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(120) NOT NULL,
	"start_time" varchar(5) NOT NULL,
	"end_time" varchar(5) NOT NULL,
	"is_overnight" boolean DEFAULT false NOT NULL,
	"break_minutes" integer DEFAULT 60 NOT NULL,
	"grace_minutes" integer DEFAULT 15 NOT NULL,
	"late_marks_per_half_day" integer DEFAULT 3 NOT NULL,
	"min_half_day_minutes" integer DEFAULT 240 NOT NULL,
	"min_full_day_minutes" integer DEFAULT 480 NOT NULL,
	"overtime_eligible" boolean DEFAULT false NOT NULL,
	"overtime_threshold_minutes" integer DEFAULT 540 NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_shifts_start_time_format" CHECK ("hr_shifts"."start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "hr_shifts_end_time_format" CHECK ("hr_shifts"."end_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
	CONSTRAINT "hr_shifts_non_overnight_order" CHECK ("hr_shifts"."is_overnight" = true or "hr_shifts"."end_time" > "hr_shifts"."start_time"),
	CONSTRAINT "hr_shifts_break_minutes_non_neg" CHECK ("hr_shifts"."break_minutes" >= 0),
	CONSTRAINT "hr_shifts_grace_minutes_non_neg" CHECK ("hr_shifts"."grace_minutes" >= 0),
	CONSTRAINT "hr_shifts_late_marks_non_neg" CHECK ("hr_shifts"."late_marks_per_half_day" >= 0),
	CONSTRAINT "hr_shifts_min_half_day_positive" CHECK ("hr_shifts"."min_half_day_minutes" > 0),
	CONSTRAINT "hr_shifts_min_full_day_ge_half" CHECK ("hr_shifts"."min_full_day_minutes" >= "hr_shifts"."min_half_day_minutes"),
	CONSTRAINT "hr_shifts_overtime_ge_full_day" CHECK ("hr_shifts"."overtime_threshold_minutes" >= "hr_shifts"."min_full_day_minutes"),
	CONSTRAINT "hr_shifts_row_version_positive" CHECK ("hr_shifts"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_departments" ADD CONSTRAINT "hr_departments_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designations" ADD CONSTRAINT "hr_designations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designations" ADD CONSTRAINT "hr_designations_department_id_hr_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."hr_departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designations" ADD CONSTRAINT "hr_designations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_designations" ADD CONSTRAINT "hr_designations_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_documents" ADD CONSTRAINT "hr_employee_documents_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_documents" ADD CONSTRAINT "hr_employee_documents_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_documents" ADD CONSTRAINT "hr_employee_documents_uploaded_by_user_id_users_id_fk" FOREIGN KEY ("uploaded_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_department_id_hr_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."hr_departments"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_designation_id_hr_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."hr_designations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_reporting_manager_employee_id_hr_employees_id_fk" FOREIGN KEY ("reporting_manager_employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_default_shift_id_hr_shifts_id_fk" FOREIGN KEY ("default_shift_id") REFERENCES "public"."hr_shifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_bank_updated_by_user_id_users_id_fk" FOREIGN KEY ("bank_updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_bank_verified_by_user_id_users_id_fk" FOREIGN KEY ("bank_verified_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_shifts" ADD CONSTRAINT "hr_shifts_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_shifts" ADD CONSTRAINT "hr_shifts_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_shifts" ADD CONSTRAINT "hr_shifts_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_departments_company_code_uidx" ON "hr_departments" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_departments_company_lower_name_uidx" ON "hr_departments" USING btree ("company_id",lower("name"));--> statement-breakpoint
CREATE UNIQUE INDEX "hr_designations_company_code_uidx" ON "hr_designations" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employee_documents_active_checksum_uidx" ON "hr_employee_documents" USING btree ("company_id","employee_id","checksum_sha256") WHERE "hr_employee_documents"."is_archived" = false;--> statement-breakpoint
CREATE INDEX "hr_employee_documents_employee_idx" ON "hr_employee_documents" USING btree ("company_id","employee_id","is_archived");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_company_code_uidx" ON "hr_employees" USING btree ("company_id","employee_code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_company_user_uidx" ON "hr_employees" USING btree ("company_id","user_id") WHERE "hr_employees"."user_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_company_biometric_uidx" ON "hr_employees" USING btree ("company_id","biometric_user_id") WHERE "hr_employees"."biometric_user_id" is not null;--> statement-breakpoint
CREATE INDEX "hr_employees_company_status_idx" ON "hr_employees" USING btree ("company_id","employment_status");--> statement-breakpoint
CREATE INDEX "hr_employees_company_department_idx" ON "hr_employees" USING btree ("company_id","department_id");--> statement-breakpoint
CREATE INDEX "hr_employees_company_branch_idx" ON "hr_employees" USING btree ("company_id","branch_id");--> statement-breakpoint
CREATE INDEX "hr_employees_company_manager_idx" ON "hr_employees" USING btree ("company_id","reporting_manager_employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_shifts_company_code_uidx" ON "hr_shifts" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_shifts_company_default_active_uidx" ON "hr_shifts" USING btree ("company_id") WHERE "hr_shifts"."is_default" = true and "hr_shifts"."is_active" = true;

--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('hr.employee.read', 'View HR employee directory and basic non-sensitive profile fields.'),
  ('hr.employee.manage', 'Create and update basic HR employee profiles, employment status, and ERP user links.'),
  ('hr.employee.sensitive.read', 'View and (with hr.employee.manage) edit employee statutory, personal, and salary bank details.'),
  ('hr.employee.bank.verify', 'Independently verify pending employee salary bank accounts.'),
  ('hr.document.read', 'List, preview, and download private employee KYC documents.'),
  ('hr.document.manage', 'Upload and archive private employee KYC documents.'),
  ('hr.master.manage', 'Create, update, and deactivate HR departments, designations, and shifts.'),
  ('hr.employee.export', 'Export HR employee records to Excel.'),
  ('hr.employee.import', 'Import and update HR employee profiles via Excel.')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "roles" ("company_id", "code", "name", "description", "is_system")
SELECT c."id", 'hr_manager', 'HR Manager', 'Employee profiles, HR masters, private KYC vault, and HR Data Exchange (excludes bank verification).', true
FROM "companies" c
ON CONFLICT ("company_id", "code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN (
    'hr.employee.read',
    'hr.employee.manage',
    'hr.employee.sensitive.read',
    'hr.employee.bank.verify',
    'hr.document.read',
    'hr.document.manage',
    'hr.master.manage',
    'hr.employee.export',
    'hr.employee.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'hr_manager'
  AND p."code" IN (
    'hr.employee.read',
    'hr.employee.manage',
    'hr.employee.sensitive.read',
    'hr.document.read',
    'hr.document.manage',
    'hr.master.manage',
    'hr.employee.export',
    'hr.employee.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'hr.employee.read',
    'hr.employee.sensitive.read',
    'hr.employee.bank.verify',
    'hr.document.read',
    'hr.employee.export'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN ('hr.employee.bank.verify')
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "hr_departments" ("company_id", "code", "name", "description", "is_active")
SELECT c."id", v."code", v."name", v."description", true
FROM "companies" c
CROSS JOIN (
  VALUES
    ('SALES', 'Sales', 'Business development, CRM, and client quotations'),
    ('DESIGN', 'Design', 'CAD design, technical surveys, and BOQ engineering'),
    ('PROCUREMENT', 'Procurement', 'Vendor sourcing, inquiries, and purchase orders'),
    ('STORE', 'Store', 'Warehouse inventory, material issues, and logistics'),
    ('EXECUTION', 'Execution', 'Site installation, commissioning, and quality handover'),
    ('AMC', 'AMC', 'Preventive maintenance visits and service contracts'),
    ('ACCOUNTS', 'Accounts', 'Invoicing, receipts, vendor billing, and Tally exports'),
    ('HR_ADMIN', 'HR & Admin', 'People operations, administration, and compliance')
) AS v("code", "name", "description")
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO "hr_shifts" (
  "company_id",
  "code",
  "name",
  "start_time",
  "end_time",
  "is_overnight",
  "break_minutes",
  "grace_minutes",
  "late_marks_per_half_day",
  "min_half_day_minutes",
  "min_full_day_minutes",
  "overtime_eligible",
  "overtime_threshold_minutes",
  "is_default",
  "is_active"
)
SELECT
  c."id",
  'GEN-DAY',
  'General Day Shift',
  '09:30',
  '18:30',
  false,
  60,
  15,
  3,
  240,
  480,
  false,
  540,
  true,
  true
FROM "companies" c
ON CONFLICT DO NOTHING;
