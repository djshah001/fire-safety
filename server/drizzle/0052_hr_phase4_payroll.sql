CREATE TABLE "hr_advance_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"advance_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"entry_type" varchar(30) NOT NULL,
	"amount_delta" numeric(18, 2) NOT NULL,
	"balance_after" numeric(18, 2) NOT NULL,
	"payroll_run_id" uuid,
	"reason" text NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_advance_ledger_entry_type_valid" CHECK ("hr_advance_ledger"."entry_type" in ('disbursement', 'payroll_recovery', 'manual_repayment', 'waiver')),
	CONSTRAINT "hr_advance_ledger_delta_non_zero" CHECK ("hr_advance_ledger"."amount_delta" <> 0),
	CONSTRAINT "hr_advance_ledger_balance_non_neg" CHECK ("hr_advance_ledger"."balance_after" >= 0),
	CONSTRAINT "hr_advance_ledger_reason_len" CHECK (length(trim("hr_advance_ledger"."reason")) >= 3)
);
--> statement-breakpoint
CREATE TABLE "hr_employee_advances" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"advance_number" varchar(40) NOT NULL,
	"employee_id" uuid NOT NULL,
	"principal_amount" numeric(18, 2) NOT NULL,
	"monthly_emi_amount" numeric(18, 2) NOT NULL,
	"remaining_balance" numeric(18, 2) NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"disbursed_at" date,
	"recovery_start_month" varchar(7) NOT NULL,
	"reason" text NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"decision_reason" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_employee_advances_principal_pos" CHECK ("hr_employee_advances"."principal_amount" > 0),
	CONSTRAINT "hr_employee_advances_emi_valid" CHECK ("hr_employee_advances"."monthly_emi_amount" > 0 and "hr_employee_advances"."monthly_emi_amount" <= "hr_employee_advances"."principal_amount"),
	CONSTRAINT "hr_employee_advances_balance_valid" CHECK ("hr_employee_advances"."remaining_balance" >= 0 and "hr_employee_advances"."remaining_balance" <= "hr_employee_advances"."principal_amount"),
	CONSTRAINT "hr_employee_advances_status_valid" CHECK ("hr_employee_advances"."status" in ('pending', 'active', 'settled', 'rejected', 'cancelled')),
	CONSTRAINT "hr_employee_advances_recovery_month_fmt" CHECK ("hr_employee_advances"."recovery_start_month" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
	CONSTRAINT "hr_employee_advances_reason_len" CHECK (length(trim("hr_employee_advances"."reason")) >= 5),
	CONSTRAINT "hr_employee_advances_row_version_pos" CHECK ("hr_employee_advances"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_payroll_line_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payroll_line_id" uuid NOT NULL,
	"adjustment_type" varchar(30) NOT NULL,
	"direction" varchar(10) NOT NULL,
	"is_esic_taxable" boolean DEFAULT true NOT NULL,
	"amount" numeric(18, 2) NOT NULL,
	"description" varchar(200) NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_payroll_line_adj_type_valid" CHECK ("hr_payroll_line_adjustments"."adjustment_type" in ('arrears', 'bonus', 'site_allowance', 'reimbursement', 'other_earning', 'penalty', 'other_deduction')),
	CONSTRAINT "hr_payroll_line_adj_direction_valid" CHECK ("hr_payroll_line_adjustments"."direction" in ('earning', 'deduction')),
	CONSTRAINT "hr_payroll_line_adj_amount_pos" CHECK ("hr_payroll_line_adjustments"."amount" > 0),
	CONSTRAINT "hr_payroll_line_adj_desc_req" CHECK (length(trim("hr_payroll_line_adjustments"."description")) >= 1)
);
--> statement-breakpoint
CREATE TABLE "hr_payroll_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"payroll_run_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"salary_structure_id" uuid,
	"days_in_month" integer NOT NULL,
	"employed_days" integer NOT NULL,
	"non_employed_days" integer NOT NULL,
	"payable_days" numeric(5, 1) NOT NULL,
	"lop_days" numeric(5, 1) NOT NULL,
	"paid_leave_days" numeric(5, 1) DEFAULT '0.0' NOT NULL,
	"unpaid_leave_days" numeric(5, 1) DEFAULT '0.0' NOT NULL,
	"late_penalty_days" numeric(5, 1) DEFAULT '0.0' NOT NULL,
	"unresolved_missed_punch_days" integer DEFAULT 0 NOT NULL,
	"overtime_minutes" integer DEFAULT 0 NOT NULL,
	"worked_on_holiday_days" integer DEFAULT 0 NOT NULL,
	"worked_on_week_off_days" integer DEFAULT 0 NOT NULL,
	"earned_basic" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"earned_da" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"earned_hra" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"earned_conveyance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"earned_special" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"earned_other_fixed" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"overtime_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"holiday_work_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"week_off_work_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"positive_adjustments_total" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"gross_earnings" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"pf_wages" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"emp_epf" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"esic_wages" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"emp_esic" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"pt_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"tds_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"negative_adjustments_total" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"advance_recovery_amount" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_deductions" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"net_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"empr_epf" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"empr_eps" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"empr_edli" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"epf_admin_charges" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"empr_esic" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_employer_contributions" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"planned_advance_recoveries_jsonb" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"payout_mode" varchar(20) DEFAULT 'bank_transfer' NOT NULL,
	"hold_reason" text,
	"bank_verification_status_snapshot" varchar(30) NOT NULL,
	"bank_masked_snapshot" varchar(60),
	"payslip_storage_name" varchar(255),
	"payslip_checksum_sha256" varchar(64),
	"payslip_generated_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_payroll_lines_days_valid" CHECK ("hr_payroll_lines"."days_in_month" in (28, 29, 30, 31) and "hr_payroll_lines"."employed_days" >= 0 and "hr_payroll_lines"."non_employed_days" >= 0 and "hr_payroll_lines"."employed_days" + "hr_payroll_lines"."non_employed_days" = "hr_payroll_lines"."days_in_month"),
	CONSTRAINT "hr_payroll_lines_payable_non_neg" CHECK ("hr_payroll_lines"."payable_days" >= 0 and "hr_payroll_lines"."lop_days" >= 0 and "hr_payroll_lines"."paid_leave_days" >= 0 and "hr_payroll_lines"."unpaid_leave_days" >= 0 and "hr_payroll_lines"."late_penalty_days" >= 0 and "hr_payroll_lines"."unresolved_missed_punch_days" >= 0 and "hr_payroll_lines"."overtime_minutes" >= 0 and "hr_payroll_lines"."worked_on_holiday_days" >= 0 and "hr_payroll_lines"."worked_on_week_off_days" >= 0),
	CONSTRAINT "hr_payroll_lines_earnings_non_neg" CHECK ("hr_payroll_lines"."earned_basic" >= 0 and "hr_payroll_lines"."earned_da" >= 0 and "hr_payroll_lines"."earned_hra" >= 0 and "hr_payroll_lines"."earned_conveyance" >= 0 and "hr_payroll_lines"."earned_special" >= 0 and "hr_payroll_lines"."earned_other_fixed" >= 0 and "hr_payroll_lines"."overtime_pay" >= 0 and "hr_payroll_lines"."holiday_work_pay" >= 0 and "hr_payroll_lines"."week_off_work_pay" >= 0 and "hr_payroll_lines"."positive_adjustments_total" >= 0 and "hr_payroll_lines"."gross_earnings" >= 0),
	CONSTRAINT "hr_payroll_lines_deductions_non_neg" CHECK ("hr_payroll_lines"."pf_wages" >= 0 and "hr_payroll_lines"."emp_epf" >= 0 and "hr_payroll_lines"."esic_wages" >= 0 and "hr_payroll_lines"."emp_esic" >= 0 and "hr_payroll_lines"."pt_amount" >= 0 and "hr_payroll_lines"."tds_amount" >= 0 and "hr_payroll_lines"."negative_adjustments_total" >= 0 and "hr_payroll_lines"."advance_recovery_amount" >= 0 and "hr_payroll_lines"."total_deductions" >= 0 and "hr_payroll_lines"."net_pay" >= 0),
	CONSTRAINT "hr_payroll_lines_employer_non_neg" CHECK ("hr_payroll_lines"."empr_epf" >= 0 and "hr_payroll_lines"."empr_eps" >= 0 and "hr_payroll_lines"."empr_edli" >= 0 and "hr_payroll_lines"."epf_admin_charges" >= 0 and "hr_payroll_lines"."empr_esic" >= 0 and "hr_payroll_lines"."total_employer_contributions" >= 0),
	CONSTRAINT "hr_payroll_lines_payout_mode_valid" CHECK ("hr_payroll_lines"."payout_mode" in ('bank_transfer', 'cheque_cash', 'hold')),
	CONSTRAINT "hr_payroll_lines_hold_reason_req" CHECK ("hr_payroll_lines"."payout_mode" <> 'hold' or ("hr_payroll_lines"."hold_reason" is not null and length(trim("hr_payroll_lines"."hold_reason")) >= 3)),
	CONSTRAINT "hr_payroll_lines_row_version_pos" CHECK ("hr_payroll_lines"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_payroll_runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"run_number" varchar(40) NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"run_type" varchar(20) DEFAULT 'regular' NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"employee_count" integer DEFAULT 0 NOT NULL,
	"total_gross_earnings" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_employee_deductions" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_advance_recoveries" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_net_pay" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"total_employer_contributions" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"statutory_config_snapshot_jsonb" jsonb NOT NULL,
	"prepared_by_user_id" uuid NOT NULL,
	"submitted_by_user_id" uuid,
	"submitted_at" timestamp with time zone,
	"approved_by_user_id" uuid,
	"approved_at" timestamp with time zone,
	"approval_notes" text,
	"paid_by_user_id" uuid,
	"paid_at" timestamp with time zone,
	"payment_date" date,
	"payment_reference" varchar(120),
	"cancelled_by_user_id" uuid,
	"cancelled_at" timestamp with time zone,
	"cancel_reason" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_payroll_runs_year_range" CHECK ("hr_payroll_runs"."year" >= 2020 and "hr_payroll_runs"."year" <= 2100),
	CONSTRAINT "hr_payroll_runs_month_range" CHECK ("hr_payroll_runs"."month" >= 1 and "hr_payroll_runs"."month" <= 12),
	CONSTRAINT "hr_payroll_runs_type_valid" CHECK ("hr_payroll_runs"."run_type" in ('regular', 'off_cycle')),
	CONSTRAINT "hr_payroll_runs_status_valid" CHECK ("hr_payroll_runs"."status" in ('draft', 'submitted', 'approved', 'paid', 'cancelled')),
	CONSTRAINT "hr_payroll_runs_emp_count_non_neg" CHECK ("hr_payroll_runs"."employee_count" >= 0),
	CONSTRAINT "hr_payroll_runs_totals_non_neg" CHECK ("hr_payroll_runs"."total_gross_earnings" >= 0 and "hr_payroll_runs"."total_employee_deductions" >= 0 and "hr_payroll_runs"."total_advance_recoveries" >= 0 and "hr_payroll_runs"."total_net_pay" >= 0 and "hr_payroll_runs"."total_employer_contributions" >= 0),
	CONSTRAINT "hr_payroll_runs_paid_fields_req" CHECK ("hr_payroll_runs"."status" <> 'paid' or ("hr_payroll_runs"."payment_date" is not null and "hr_payroll_runs"."paid_by_user_id" is not null and "hr_payroll_runs"."paid_at" is not null)),
	CONSTRAINT "hr_payroll_runs_row_version_pos" CHECK ("hr_payroll_runs"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_pt_slabs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"min_gross" numeric(18, 2) NOT NULL,
	"max_gross" numeric(18, 2),
	"monthly_tax" numeric(18, 2) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "hr_pt_slabs_min_gross_non_neg" CHECK ("hr_pt_slabs"."min_gross" >= 0),
	CONSTRAINT "hr_pt_slabs_max_gross_valid" CHECK ("hr_pt_slabs"."max_gross" is null or "hr_pt_slabs"."max_gross" >= "hr_pt_slabs"."min_gross"),
	CONSTRAINT "hr_pt_slabs_monthly_tax_non_neg" CHECK ("hr_pt_slabs"."monthly_tax" >= 0)
);
--> statement-breakpoint
CREATE TABLE "hr_salary_structures" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"effective_from" date NOT NULL,
	"basic_salary" numeric(18, 2) NOT NULL,
	"dearness_allowance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"hra" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"conveyance_allowance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"special_allowance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"other_fixed_allowance" numeric(18, 2) DEFAULT '0.00' NOT NULL,
	"monthly_gross" numeric(18, 2) NOT NULL,
	"pf_applicable" boolean DEFAULT false NOT NULL,
	"pf_capped_at_ceiling" boolean DEFAULT true NOT NULL,
	"eps_eligible" boolean DEFAULT true NOT NULL,
	"esic_applicable" boolean DEFAULT false NOT NULL,
	"is_disabled_employee" boolean DEFAULT false NOT NULL,
	"esic_covered_until_period_end" date,
	"pt_applicable" boolean DEFAULT false NOT NULL,
	"default_payout_mode" varchar(20) DEFAULT 'bank_transfer' NOT NULL,
	"notes" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_by_user_id" uuid,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_salary_structures_effective_first_of_month" CHECK (extract(day from "hr_salary_structures"."effective_from") = 1),
	CONSTRAINT "hr_salary_structures_components_non_neg" CHECK ("hr_salary_structures"."basic_salary" >= 0 and "hr_salary_structures"."dearness_allowance" >= 0 and "hr_salary_structures"."hra" >= 0 and "hr_salary_structures"."conveyance_allowance" >= 0 and "hr_salary_structures"."special_allowance" >= 0 and "hr_salary_structures"."other_fixed_allowance" >= 0),
	CONSTRAINT "hr_salary_structures_monthly_gross_match" CHECK ("hr_salary_structures"."monthly_gross" > 0 and "hr_salary_structures"."monthly_gross" = "hr_salary_structures"."basic_salary" + "hr_salary_structures"."dearness_allowance" + "hr_salary_structures"."hra" + "hr_salary_structures"."conveyance_allowance" + "hr_salary_structures"."special_allowance" + "hr_salary_structures"."other_fixed_allowance"),
	CONSTRAINT "hr_salary_structures_payout_mode_valid" CHECK ("hr_salary_structures"."default_payout_mode" in ('bank_transfer', 'cheque_cash')),
	CONSTRAINT "hr_salary_structures_row_version_pos" CHECK ("hr_salary_structures"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_statutory_configs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"epf_enabled" boolean DEFAULT false NOT NULL,
	"epf_wage_ceiling" numeric(18, 2) DEFAULT '25000.00' NOT NULL,
	"eps_wage_ceiling" numeric(18, 2) DEFAULT '25000.00' NOT NULL,
	"epf_employee_rate" numeric(6, 4) DEFAULT '0.1200' NOT NULL,
	"epf_employer_rate" numeric(6, 4) DEFAULT '0.1200' NOT NULL,
	"eps_employer_rate" numeric(6, 4) DEFAULT '0.0833' NOT NULL,
	"edli_rate" numeric(6, 4) DEFAULT '0.0050' NOT NULL,
	"epf_admin_rate" numeric(6, 4) DEFAULT '0.0050' NOT NULL,
	"esic_enabled" boolean DEFAULT false NOT NULL,
	"esic_wage_ceiling" numeric(18, 2) DEFAULT '21000.00' NOT NULL,
	"esic_disabled_wage_ceiling" numeric(18, 2) DEFAULT '25000.00' NOT NULL,
	"esic_employee_rate" numeric(6, 4) DEFAULT '0.0075' NOT NULL,
	"esic_employer_rate" numeric(6, 4) DEFAULT '0.0325' NOT NULL,
	"pt_enabled" boolean DEFAULT false NOT NULL,
	"pt_state_code" varchar(10) DEFAULT 'GJ' NOT NULL,
	"apply_late_mark_penalty" boolean DEFAULT false NOT NULL,
	"overtime_wage_basis" varchar(10) DEFAULT 'gross' NOT NULL,
	"overtime_rate_multiplier" numeric(5, 2) DEFAULT '1.00' NOT NULL,
	"holiday_work_multiplier" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"week_off_work_multiplier" numeric(5, 2) DEFAULT '0.00' NOT NULL,
	"row_version" integer DEFAULT 1 NOT NULL,
	"updated_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_statutory_configs_epf_ceiling_non_neg" CHECK ("hr_statutory_configs"."epf_wage_ceiling" >= 0),
	CONSTRAINT "hr_statutory_configs_eps_ceiling_non_neg" CHECK ("hr_statutory_configs"."eps_wage_ceiling" >= 0),
	CONSTRAINT "hr_statutory_configs_esic_ceiling_non_neg" CHECK ("hr_statutory_configs"."esic_wage_ceiling" >= 0),
	CONSTRAINT "hr_statutory_configs_esic_dis_ceiling_non_neg" CHECK ("hr_statutory_configs"."esic_disabled_wage_ceiling" >= 0),
	CONSTRAINT "hr_statutory_configs_rates_range" CHECK ("hr_statutory_configs"."epf_employee_rate" >= 0 and "hr_statutory_configs"."epf_employee_rate" <= 1 and "hr_statutory_configs"."epf_employer_rate" >= 0 and "hr_statutory_configs"."epf_employer_rate" <= 1 and "hr_statutory_configs"."eps_employer_rate" >= 0 and "hr_statutory_configs"."eps_employer_rate" <= 1 and "hr_statutory_configs"."edli_rate" >= 0 and "hr_statutory_configs"."edli_rate" <= 1 and "hr_statutory_configs"."epf_admin_rate" >= 0 and "hr_statutory_configs"."epf_admin_rate" <= 1 and "hr_statutory_configs"."esic_employee_rate" >= 0 and "hr_statutory_configs"."esic_employee_rate" <= 1 and "hr_statutory_configs"."esic_employer_rate" >= 0 and "hr_statutory_configs"."esic_employer_rate" <= 1),
	CONSTRAINT "hr_statutory_configs_ot_basis_valid" CHECK ("hr_statutory_configs"."overtime_wage_basis" in ('basic', 'gross')),
	CONSTRAINT "hr_statutory_configs_multipliers_non_neg" CHECK ("hr_statutory_configs"."overtime_rate_multiplier" >= 0 and "hr_statutory_configs"."holiday_work_multiplier" >= 0 and "hr_statutory_configs"."week_off_work_multiplier" >= 0),
	CONSTRAINT "hr_statutory_configs_row_version_pos" CHECK ("hr_statutory_configs"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_advance_ledger" ADD CONSTRAINT "hr_advance_ledger_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_advance_ledger" ADD CONSTRAINT "hr_advance_ledger_advance_id_hr_employee_advances_id_fk" FOREIGN KEY ("advance_id") REFERENCES "public"."hr_employee_advances"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_advance_ledger" ADD CONSTRAINT "hr_advance_ledger_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_advance_ledger" ADD CONSTRAINT "hr_advance_ledger_payroll_run_id_hr_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."hr_payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_advance_ledger" ADD CONSTRAINT "hr_advance_ledger_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_advances" ADD CONSTRAINT "hr_employee_advances_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_advances" ADD CONSTRAINT "hr_employee_advances_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_advances" ADD CONSTRAINT "hr_employee_advances_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employee_advances" ADD CONSTRAINT "hr_employee_advances_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_line_adjustments" ADD CONSTRAINT "hr_payroll_line_adjustments_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_line_adjustments" ADD CONSTRAINT "hr_payroll_line_adjustments_payroll_line_id_hr_payroll_lines_id_fk" FOREIGN KEY ("payroll_line_id") REFERENCES "public"."hr_payroll_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_line_adjustments" ADD CONSTRAINT "hr_payroll_line_adjustments_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD CONSTRAINT "hr_payroll_lines_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD CONSTRAINT "hr_payroll_lines_payroll_run_id_hr_payroll_runs_id_fk" FOREIGN KEY ("payroll_run_id") REFERENCES "public"."hr_payroll_runs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD CONSTRAINT "hr_payroll_lines_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD CONSTRAINT "hr_payroll_lines_salary_structure_id_hr_salary_structures_id_fk" FOREIGN KEY ("salary_structure_id") REFERENCES "public"."hr_salary_structures"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_prepared_by_user_id_users_id_fk" FOREIGN KEY ("prepared_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_submitted_by_user_id_users_id_fk" FOREIGN KEY ("submitted_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_approved_by_user_id_users_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_paid_by_user_id_users_id_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_cancelled_by_user_id_users_id_fk" FOREIGN KEY ("cancelled_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_pt_slabs" ADD CONSTRAINT "hr_pt_slabs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_structures" ADD CONSTRAINT "hr_salary_structures_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_structures" ADD CONSTRAINT "hr_salary_structures_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_structures" ADD CONSTRAINT "hr_salary_structures_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_salary_structures" ADD CONSTRAINT "hr_salary_structures_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_statutory_configs" ADD CONSTRAINT "hr_statutory_configs_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_statutory_configs" ADD CONSTRAINT "hr_statutory_configs_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_advance_ledger_payroll_recovery_uidx" ON "hr_advance_ledger" USING btree ("company_id","advance_id","payroll_run_id") WHERE "hr_advance_ledger"."entry_type" = 'payroll_recovery' and "hr_advance_ledger"."payroll_run_id" is not null;--> statement-breakpoint
CREATE INDEX "hr_advance_ledger_adv_created_idx" ON "hr_advance_ledger" USING btree ("company_id","advance_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employee_advances_number_uidx" ON "hr_employee_advances" USING btree ("company_id","advance_number");--> statement-breakpoint
CREATE INDEX "hr_employee_advances_emp_status_idx" ON "hr_employee_advances" USING btree ("company_id","employee_id","status");--> statement-breakpoint
CREATE INDEX "hr_payroll_line_adjustments_line_idx" ON "hr_payroll_line_adjustments" USING btree ("company_id","payroll_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payroll_lines_run_emp_uidx" ON "hr_payroll_lines" USING btree ("company_id","payroll_run_id","employee_id");--> statement-breakpoint
CREATE INDEX "hr_payroll_lines_emp_idx" ON "hr_payroll_lines" USING btree ("company_id","employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payroll_runs_number_uidx" ON "hr_payroll_runs" USING btree ("company_id","run_number");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_payroll_runs_regular_month_uidx" ON "hr_payroll_runs" USING btree ("company_id","year","month") WHERE "hr_payroll_runs"."run_type" = 'regular' and "hr_payroll_runs"."status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "hr_payroll_runs_company_period_idx" ON "hr_payroll_runs" USING btree ("company_id","year","month");--> statement-breakpoint
CREATE INDEX "hr_payroll_runs_company_status_idx" ON "hr_payroll_runs" USING btree ("company_id","status");--> statement-breakpoint
CREATE INDEX "hr_pt_slabs_company_active_sort_idx" ON "hr_pt_slabs" USING btree ("company_id","is_active","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_salary_structures_emp_eff_active_uidx" ON "hr_salary_structures" USING btree ("company_id","employee_id","effective_from") WHERE "hr_salary_structures"."is_active" = true;--> statement-breakpoint
CREATE INDEX "hr_salary_structures_company_emp_eff_idx" ON "hr_salary_structures" USING btree ("company_id","employee_id","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_statutory_configs_company_uidx" ON "hr_statutory_configs" USING btree ("company_id");
--> statement-breakpoint
INSERT INTO "permissions" ("code", "description")
VALUES
  ('hr.payslip.self.read', 'View and download own payslips for paid payroll runs and view own advances.'),
  ('hr.payroll.read', 'View salary structures, employee advances, and payroll runs with masked bank accounts.'),
  ('hr.payroll.prepare', 'Configure statutory/PT rules, manage salary structures, prepare/recalculate draft payroll runs, and submit runs.'),
  ('hr.payroll.approve', 'Approve or reject submitted payroll runs.'),
  ('hr.payroll.mark_paid', 'Mark approved payroll runs as paid with payment date and reference.'),
  ('hr.payroll.payout.export', 'Export bank NEFT/RTGS payout files containing verified employee bank accounts.'),
  ('hr.payroll.tally.export', 'Generate balanced Tally salary vouchers logged in accounting export runs.'),
  ('hr.payroll.export', 'Export salary structures and payroll registers to Excel.'),
  ('hr.payroll.import', 'Import salary structures via Excel (requires hr.payroll.prepare and hr.employee.sensitive.read).'),
  ('hr.advance.manage', 'Request employee advances and record manual repayments or waiver proposals.'),
  ('hr.advance.approve', 'Approve, disburse, reject, or waive employee advances.')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN (
    'hr.payslip.self.read',
    'hr.payroll.read',
    'hr.payroll.prepare',
    'hr.payroll.approve',
    'hr.payroll.mark_paid',
    'hr.payroll.payout.export',
    'hr.payroll.tally.export',
    'hr.payroll.export',
    'hr.payroll.import',
    'hr.advance.manage',
    'hr.advance.approve'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'hr_manager'
  AND p."code" IN (
    'hr.payslip.self.read',
    'hr.payroll.read',
    'hr.payroll.prepare',
    'hr.payroll.export',
    'hr.payroll.import',
    'hr.advance.manage'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'hr.payslip.self.read',
    'hr.payroll.read',
    'hr.payroll.approve',
    'hr.payroll.mark_paid',
    'hr.payroll.payout.export',
    'hr.payroll.export',
    'hr.advance.approve'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN (
    'hr.payslip.self.read',
    'hr.payroll.read',
    'hr.payroll.mark_paid',
    'hr.payroll.payout.export',
    'hr.payroll.tally.export',
    'hr.payroll.export',
    'hr.advance.approve'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN (
    'sales_executive',
    'sales_manager',
    'design_engineer',
    'design_head',
    'purchase_executive',
    'purchase_manager',
    'project_manager',
    'storekeeper',
    'site_engineer'
  )
  AND p."code" = 'hr.payslip.self.read'
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "hr_statutory_configs" ("company_id")
SELECT c."id"
FROM "companies" c
ON CONFLICT ("company_id") DO NOTHING;
--> statement-breakpoint
INSERT INTO "hr_pt_slabs" ("company_id", "min_gross", "max_gross", "monthly_tax", "is_active", "sort_order")
SELECT c."id", v."min_gross", v."max_gross", v."monthly_tax", true, v."sort_order"
FROM "companies" c
CROSS JOIN (
  VALUES
    (0.00::numeric(18,2), 12000.00::numeric(18,2), 0.00::numeric(18,2), 1),
    (12000.01::numeric(18,2), NULL::numeric(18,2), 200.00::numeric(18,2), 2)
) AS v("min_gross", "max_gross", "monthly_tax", "sort_order")
WHERE NOT EXISTS (
  SELECT 1 FROM "hr_pt_slabs" s WHERE s."company_id" = c."id"
);
