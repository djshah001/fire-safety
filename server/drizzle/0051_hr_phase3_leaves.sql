CREATE TABLE "hr_employee_leave_balances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"leave_year" integer NOT NULL,
	"opening_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"accrued_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"carry_forward_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"adjusted_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"used_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"pending_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_emp_leave_balances_year_range" CHECK ("hr_employee_leave_balances"."leave_year" >= 2020 and "hr_employee_leave_balances"."leave_year" <= 2100),
	CONSTRAINT "hr_emp_leave_balances_opening_valid" CHECK ("hr_employee_leave_balances"."opening_days" >= 0 and mod(("hr_employee_leave_balances"."opening_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_accrued_valid" CHECK ("hr_employee_leave_balances"."accrued_days" >= 0 and mod(("hr_employee_leave_balances"."accrued_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_cf_valid" CHECK ("hr_employee_leave_balances"."carry_forward_days" >= 0 and mod(("hr_employee_leave_balances"."carry_forward_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_adjusted_valid" CHECK (mod(("hr_employee_leave_balances"."adjusted_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_used_valid" CHECK ("hr_employee_leave_balances"."used_days" >= 0 and mod(("hr_employee_leave_balances"."used_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_pending_valid" CHECK ("hr_employee_leave_balances"."pending_days" >= 0 and mod(("hr_employee_leave_balances"."pending_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_emp_leave_balances_row_version_positive" CHECK ("hr_employee_leave_balances"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_leave_balance_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"balance_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"leave_year" integer NOT NULL,
	"entry_type" varchar(30) NOT NULL,
	"days_delta" numeric(6, 1) NOT NULL,
	"balance_after" numeric(6, 1) NOT NULL,
	"leave_request_id" uuid,
	"dedup_key" varchar(160),
	"reason" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_leave_balance_ledger_entry_type_valid" CHECK ("hr_leave_balance_ledger"."entry_type" in ('opening', 'annual_grant', 'carry_forward', 'request_deduct', 'request_refund', 'manual_adjustment')),
	CONSTRAINT "hr_leave_balance_ledger_delta_valid" CHECK ("hr_leave_balance_ledger"."days_delta" <> 0 and mod(("hr_leave_balance_ledger"."days_delta" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_balance_ledger_balance_after_half_step" CHECK (mod(("hr_leave_balance_ledger"."balance_after" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_balance_ledger_reason_len" CHECK (length(trim("hr_leave_balance_ledger"."reason")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "hr_leave_request_days" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"leave_request_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"leave_date" date NOT NULL,
	"session" varchar(20) NOT NULL,
	"day_fraction" numeric(3, 1) NOT NULL,
	"is_paid" boolean NOT NULL,
	"is_sandwiched" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "hr_leave_request_days_session_valid" CHECK ("hr_leave_request_days"."session" in ('full', 'first_half', 'second_half')),
	CONSTRAINT "hr_leave_request_days_fraction_match" CHECK (("hr_leave_request_days"."session" = 'full' and "hr_leave_request_days"."day_fraction" = 1.0) or ("hr_leave_request_days"."session" in ('first_half', 'second_half') and "hr_leave_request_days"."day_fraction" = 0.5)),
	CONSTRAINT "hr_leave_request_days_sandwich_full_only" CHECK ("hr_leave_request_days"."is_sandwiched" = false or "hr_leave_request_days"."session" = 'full')
);
--> statement-breakpoint
CREATE TABLE "hr_leave_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"request_number" varchar(40) NOT NULL,
	"employee_id" uuid NOT NULL,
	"leave_type_id" uuid NOT NULL,
	"leave_year" integer NOT NULL,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_session" varchar(20) DEFAULT 'full' NOT NULL,
	"end_session" varchar(20) DEFAULT 'full' NOT NULL,
	"total_days" numeric(6, 1) NOT NULL,
	"sandwiched_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"reason" text NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"covering_user_id" uuid,
	"attachment_storage_name" varchar(255),
	"attachment_original_name" varchar(255),
	"attachment_mime_type" varchar(120),
	"attachment_size_bytes" integer,
	"attachment_checksum_sha256" varchar(64),
	"requested_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"revoked_by_user_id" uuid,
	"revoke_reason" text,
	"revoked_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_leave_requests_year_range" CHECK ("hr_leave_requests"."leave_year" >= 2020 and "hr_leave_requests"."leave_year" <= 2100),
	CONSTRAINT "hr_leave_requests_date_order" CHECK ("hr_leave_requests"."end_date" >= "hr_leave_requests"."start_date"),
	CONSTRAINT "hr_leave_requests_same_calendar_year" CHECK (extract(year from "hr_leave_requests"."start_date") = "hr_leave_requests"."leave_year" and extract(year from "hr_leave_requests"."end_date") = "hr_leave_requests"."leave_year"),
	CONSTRAINT "hr_leave_requests_sessions_valid" CHECK ("hr_leave_requests"."start_session" in ('full', 'first_half', 'second_half') and "hr_leave_requests"."end_session" in ('full', 'first_half', 'second_half')),
	CONSTRAINT "hr_leave_requests_single_day_session_match" CHECK ("hr_leave_requests"."start_date" <> "hr_leave_requests"."end_date" or "hr_leave_requests"."start_session" = "hr_leave_requests"."end_session"),
	CONSTRAINT "hr_leave_requests_multi_day_session_boundaries" CHECK ("hr_leave_requests"."start_date" = "hr_leave_requests"."end_date" or ("hr_leave_requests"."start_session" in ('full', 'second_half') and "hr_leave_requests"."end_session" in ('full', 'first_half'))),
	CONSTRAINT "hr_leave_requests_total_days_valid" CHECK ("hr_leave_requests"."total_days" > 0 and mod(("hr_leave_requests"."total_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_requests_sandwiched_days_valid" CHECK ("hr_leave_requests"."sandwiched_days" >= 0 and mod(("hr_leave_requests"."sandwiched_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_requests_reason_len" CHECK (length(trim("hr_leave_requests"."reason")) >= 5),
	CONSTRAINT "hr_leave_requests_status_valid" CHECK ("hr_leave_requests"."status" in ('pending', 'approved', 'rejected', 'cancelled', 'revoked')),
	CONSTRAINT "hr_leave_requests_reject_reason_req" CHECK ("hr_leave_requests"."status" <> 'rejected' or ("hr_leave_requests"."decision_reason" is not null and length(trim("hr_leave_requests"."decision_reason")) >= 3)),
	CONSTRAINT "hr_leave_requests_revoke_fields_req" CHECK ("hr_leave_requests"."status" <> 'revoked' or ("hr_leave_requests"."revoke_reason" is not null and length(trim("hr_leave_requests"."revoke_reason")) >= 5 and "hr_leave_requests"."revoked_by_user_id" is not null and "hr_leave_requests"."revoked_at" is not null)),
	CONSTRAINT "hr_leave_requests_att_size_pos" CHECK ("hr_leave_requests"."attachment_size_bytes" is null or "hr_leave_requests"."attachment_size_bytes" > 0),
	CONSTRAINT "hr_leave_requests_row_version_positive" CHECK ("hr_leave_requests"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_leave_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"code" varchar(30) NOT NULL,
	"name" varchar(120) NOT NULL,
	"description" text,
	"is_paid" boolean DEFAULT true NOT NULL,
	"annual_quota_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"allow_half_day" boolean DEFAULT true NOT NULL,
	"allow_negative_balance" boolean DEFAULT false NOT NULL,
	"include_sandwiched_off_days" boolean DEFAULT false NOT NULL,
	"max_carry_forward_days" numeric(6, 1) DEFAULT '0.0' NOT NULL,
	"max_consecutive_days" integer,
	"requires_document_after_days" numeric(6, 1),
	"is_active" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_leave_types_annual_quota_valid" CHECK ("hr_leave_types"."annual_quota_days" >= 0 and mod(("hr_leave_types"."annual_quota_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_types_max_cf_valid" CHECK ("hr_leave_types"."max_carry_forward_days" >= 0 and mod(("hr_leave_types"."max_carry_forward_days" * 10)::numeric, 5) = 0),
	CONSTRAINT "hr_leave_types_max_consec_valid" CHECK ("hr_leave_types"."max_consecutive_days" is null or "hr_leave_types"."max_consecutive_days" >= 1),
	CONSTRAINT "hr_leave_types_req_doc_days_valid" CHECK ("hr_leave_types"."requires_document_after_days" is null or ("hr_leave_types"."requires_document_after_days" >= 0.5 and mod(("hr_leave_types"."requires_document_after_days" * 10)::numeric, 5) = 0)),
	CONSTRAINT "hr_leave_types_row_version_positive" CHECK ("hr_leave_types"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD COLUMN "leave_day_fraction" numeric(3, 1) DEFAULT '0.0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD COLUMN "paid_leave_fraction" numeric(3, 1) DEFAULT '0.0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD COLUMN "unpaid_leave_fraction" numeric(3, 1) DEFAULT '0.0' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_employee_leave_balances" ADD CONSTRAINT "hr_employee_leave_balances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_leave_balances" ADD CONSTRAINT "hr_employee_leave_balances_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_leave_balances" ADD CONSTRAINT "hr_employee_leave_balances_leave_type_id_hr_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."hr_leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_balance_id_hr_employee_leave_balances_id_fk" FOREIGN KEY ("balance_id") REFERENCES "public"."hr_employee_leave_balances"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_leave_type_id_hr_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."hr_leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_leave_request_id_hr_leave_requests_id_fk" FOREIGN KEY ("leave_request_id") REFERENCES "public"."hr_leave_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_balance_ledger" ADD CONSTRAINT "hr_leave_balance_ledger_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_request_days" ADD CONSTRAINT "hr_leave_request_days_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_request_days" ADD CONSTRAINT "hr_leave_request_days_leave_request_id_hr_leave_requests_id_fk" FOREIGN KEY ("leave_request_id") REFERENCES "public"."hr_leave_requests"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_request_days" ADD CONSTRAINT "hr_leave_request_days_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_request_days" ADD CONSTRAINT "hr_leave_request_days_leave_type_id_hr_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."hr_leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_leave_type_id_hr_leave_types_id_fk" FOREIGN KEY ("leave_type_id") REFERENCES "public"."hr_leave_types"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_covering_user_id_users_id_fk" FOREIGN KEY ("covering_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_requests" ADD CONSTRAINT "hr_leave_requests_revoked_by_user_id_users_id_fk" FOREIGN KEY ("revoked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_types" ADD CONSTRAINT "hr_leave_types_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_types" ADD CONSTRAINT "hr_leave_types_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_leave_types" ADD CONSTRAINT "hr_leave_types_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_emp_leave_balances_emp_type_year_uidx" ON "hr_employee_leave_balances" USING btree ("company_id","employee_id","leave_type_id","leave_year");--> statement-breakpoint
CREATE INDEX "hr_emp_leave_balances_year_idx" ON "hr_employee_leave_balances" USING btree ("company_id","leave_year");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_balance_ledger_dedup_uidx" ON "hr_leave_balance_ledger" USING btree ("company_id","dedup_key") WHERE "hr_leave_balance_ledger"."dedup_key" is not null;--> statement-breakpoint
CREATE INDEX "hr_leave_balance_ledger_bal_created_idx" ON "hr_leave_balance_ledger" USING btree ("company_id","balance_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_request_days_first_half_uidx" ON "hr_leave_request_days" USING btree ("company_id","employee_id","leave_date") WHERE "hr_leave_request_days"."is_active" = true and "hr_leave_request_days"."session" in ('full', 'first_half');--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_request_days_second_half_uidx" ON "hr_leave_request_days" USING btree ("company_id","employee_id","leave_date") WHERE "hr_leave_request_days"."is_active" = true and "hr_leave_request_days"."session" in ('full', 'second_half');--> statement-breakpoint
CREATE INDEX "hr_leave_request_days_date_active_idx" ON "hr_leave_request_days" USING btree ("company_id","leave_date","is_active");--> statement-breakpoint
CREATE INDEX "hr_leave_request_days_request_idx" ON "hr_leave_request_days" USING btree ("company_id","leave_request_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_requests_number_uidx" ON "hr_leave_requests" USING btree ("company_id","request_number");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_requests_attachment_dedup_uidx" ON "hr_leave_requests" USING btree ("company_id","employee_id","attachment_checksum_sha256") WHERE "hr_leave_requests"."attachment_checksum_sha256" is not null and "hr_leave_requests"."status" in ('pending', 'approved');--> statement-breakpoint
CREATE INDEX "hr_leave_requests_status_dates_idx" ON "hr_leave_requests" USING btree ("company_id","status","start_date","end_date");--> statement-breakpoint
CREATE INDEX "hr_leave_requests_emp_year_idx" ON "hr_leave_requests" USING btree ("company_id","employee_id","leave_year");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_types_company_code_uidx" ON "hr_leave_types" USING btree ("company_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_leave_types_company_name_lower_uidx" ON "hr_leave_types" USING btree ("company_id",lower("name"));--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_leave_fraction_valid" CHECK ("hr_daily_attendance"."leave_day_fraction" in (0.0, 0.5, 1.0));--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_paid_leave_fraction_valid" CHECK ("hr_daily_attendance"."paid_leave_fraction" in (0.0, 0.5, 1.0));--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_unpaid_leave_fraction_valid" CHECK ("hr_daily_attendance"."unpaid_leave_fraction" in (0.0, 0.5, 1.0));--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_leave_fraction_sum" CHECK ("hr_daily_attendance"."paid_leave_fraction" + "hr_daily_attendance"."unpaid_leave_fraction" = "hr_daily_attendance"."leave_day_fraction");
--> statement-breakpoint
-- Note: hr_daily_attendance.status CHECK already includes 'in_progress' from migration 0050_hr_phase2_attendance.
INSERT INTO "permissions" ("code", "description")
VALUES
  ('hr.leave.self.read', 'View own leave balances, ledger history, leave requests, and active leave policies.'),
  ('hr.leave.self.apply', 'Preview, submit, and cancel own leave requests and manage supporting attachments.'),
  ('hr.leave.team.read', 'View direct reports'' leave requests, balances, and team leave calendar.'),
  ('hr.leave.approve', 'Approve, reject, or revoke leave requests for direct reports (or company-wide with hr.leave.manage).'),
  ('hr.leave.read', 'View company-wide employee leave balances, requests, and calendar.'),
  ('hr.leave.manage', 'Manage leave policies, year initialization, carry-forward, balance adjustments, medical attachments, and company-wide leaves.'),
  ('hr.leave.export', 'Export leave balances and leave register workbooks to Excel.'),
  ('hr.leave.import', 'Import opening and carry-forward leave balances via Excel (requires hr.leave.manage).')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('system_admin', 'hr_manager')
  AND p."code" IN (
    'hr.leave.self.read',
    'hr.leave.self.apply',
    'hr.leave.team.read',
    'hr.leave.approve',
    'hr.leave.read',
    'hr.leave.manage',
    'hr.leave.export',
    'hr.leave.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'hr.leave.self.read',
    'hr.leave.self.apply',
    'hr.leave.team.read',
    'hr.leave.approve',
    'hr.leave.read',
    'hr.leave.export'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN (
    'hr.leave.self.read',
    'hr.leave.self.apply',
    'hr.leave.read',
    'hr.leave.export'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('sales_manager', 'design_head', 'purchase_manager', 'project_manager')
  AND p."code" IN (
    'hr.leave.self.read',
    'hr.leave.self.apply',
    'hr.leave.team.read',
    'hr.leave.approve'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('sales_executive', 'design_engineer', 'purchase_executive', 'storekeeper', 'site_engineer')
  AND p."code" IN (
    'hr.leave.self.read',
    'hr.leave.self.apply'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "hr_leave_types" (
  "company_id",
  "code",
  "name",
  "description",
  "is_paid",
  "annual_quota_days",
  "allow_half_day",
  "allow_negative_balance",
  "include_sandwiched_off_days",
  "max_carry_forward_days",
  "max_consecutive_days",
  "requires_document_after_days",
  "is_active"
)
SELECT
  c."id",
  v."code",
  v."name",
  v."description",
  v."is_paid",
  v."annual_quota_days",
  v."allow_half_day",
  v."allow_negative_balance",
  v."include_sandwiched_off_days",
  v."max_carry_forward_days",
  v."max_consecutive_days",
  v."requires_document_after_days",
  true
FROM "companies" c
CROSS JOIN (
  VALUES
    ('CL', 'Casual Leave', 'Editable delegated default casual leave policy.', true, 12.0::numeric(6,1), true, false, false, 0.0::numeric(6,1), 5, NULL::numeric(6,1)),
    ('SL', 'Sick Leave', 'Editable delegated default sick/medical leave policy.', true, 6.0::numeric(6,1), true, false, false, 0.0::numeric(6,1), NULL::integer, 2.0::numeric(6,1)),
    ('EL', 'Earned Leave', 'Editable delegated default privilege/earned leave policy.', true, 15.0::numeric(6,1), false, false, true, 15.0::numeric(6,1), NULL::integer, NULL::numeric(6,1)),
    ('COMP_OFF', 'Compensatory Off', 'Compensatory off credits granted via audited HR adjustment.', true, 0.0::numeric(6,1), true, false, false, 0.0::numeric(6,1), NULL::integer, NULL::numeric(6,1)),
    ('LOP', 'Loss of Pay', 'Unpaid leave when paid leave balances are exhausted.', false, 0.0::numeric(6,1), true, true, false, 0.0::numeric(6,1), NULL::integer, NULL::numeric(6,1))
) AS v("code", "name", "description", "is_paid", "annual_quota_days", "allow_half_day", "allow_negative_balance", "include_sandwiched_off_days", "max_carry_forward_days", "max_consecutive_days", "requires_document_after_days")
ON CONFLICT ("company_id", "code") DO NOTHING;