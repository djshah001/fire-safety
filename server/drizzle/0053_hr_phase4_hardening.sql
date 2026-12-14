ALTER TABLE "hr_payroll_lines" DROP CONSTRAINT "hr_payroll_lines_deductions_non_neg";--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" DROP CONSTRAINT "hr_payroll_runs_type_valid";--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "esic_covered_until_period_end" date;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "eps_wages" numeric(18, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "edli_wages" numeric(18, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "net_before_advance" numeric(18, 2) DEFAULT '0.00' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "employee_code_snapshot" varchar(50) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "employee_name_snapshot" varchar(160) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "department_name_snapshot" varchar(120);--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "designation_name_snapshot" varchar(120);--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "pan_snapshot" varchar(10);--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "pf_uan_snapshot" varchar(20);--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD COLUMN "esic_number_snapshot" varchar(30);--> statement-breakpoint
ALTER TABLE "hr_statutory_configs" ADD COLUMN "tally_ledger_mapping_jsonb" jsonb DEFAULT '{"salaryExpenseLedger":"Salary Expense","employerEpfExpenseLedger":"Employer EPF & EDLI Expense","employerEsicExpenseLedger":"Employer ESIC Expense","netSalaryPayableLedger":"Salary Payable","epfPayableLedger":"EPF & EPS Payable","esicPayableLedger":"ESIC Payable","ptPayableLedger":"Professional Tax Payable","tdsPayableLedger":"TDS Payable - Salary","employeeAdvanceLedger":"Staff Advances"}'::jsonb NOT NULL;--> statement-breakpoint
UPDATE "hr_employees" e
SET "esic_covered_until_period_end" = sub."max_end"
FROM (
  SELECT "company_id", "employee_id", MAX("esic_covered_until_period_end") AS "max_end"
  FROM "hr_salary_structures"
  WHERE "esic_covered_until_period_end" IS NOT NULL
  GROUP BY "company_id", "employee_id"
) sub
WHERE e."company_id" = sub."company_id"
  AND e."id" = sub."employee_id"
  AND (e."esic_covered_until_period_end" IS NULL OR e."esic_covered_until_period_end" < sub."max_end");--> statement-breakpoint
UPDATE "hr_payroll_lines" l
SET
  "employee_code_snapshot" = e."employee_code",
  "employee_name_snapshot" = e."full_name",
  "department_name_snapshot" = d."name",
  "designation_name_snapshot" = g."name",
  "pan_snapshot" = e."pan",
  "pf_uan_snapshot" = e."pf_uan",
  "esic_number_snapshot" = e."esic_number",
  "net_before_advance" = l."gross_earnings" - l."emp_epf" - l."emp_esic" - l."pt_amount" - l."tds_amount" - l."negative_adjustments_total",
  "eps_wages" = CASE WHEN l."empr_eps" > 0 THEN LEAST(l."pf_wages", 25000.00) ELSE 0.00 END,
  "edli_wages" = CASE WHEN l."empr_edli" > 0 THEN LEAST(l."pf_wages", 25000.00) ELSE 0.00 END
FROM "hr_employees" e
LEFT JOIN "hr_departments" d ON d."id" = e."department_id"
LEFT JOIN "hr_designations" g ON g."id" = e."designation_id"
WHERE l."employee_id" = e."id"
  AND l."company_id" = e."company_id";--> statement-breakpoint
ALTER TABLE "hr_salary_structures" DROP COLUMN "esic_covered_until_period_end";--> statement-breakpoint
ALTER TABLE "hr_payroll_lines" ADD CONSTRAINT "hr_payroll_lines_deductions_non_neg" CHECK ("hr_payroll_lines"."pf_wages" >= 0 and "hr_payroll_lines"."eps_wages" >= 0 and "hr_payroll_lines"."edli_wages" >= 0 and "hr_payroll_lines"."emp_epf" >= 0 and "hr_payroll_lines"."esic_wages" >= 0 and "hr_payroll_lines"."emp_esic" >= 0 and "hr_payroll_lines"."pt_amount" >= 0 and "hr_payroll_lines"."tds_amount" >= 0 and "hr_payroll_lines"."negative_adjustments_total" >= 0 and "hr_payroll_lines"."advance_recovery_amount" >= 0 and "hr_payroll_lines"."total_deductions" >= 0 and "hr_payroll_lines"."net_pay" >= 0);--> statement-breakpoint
ALTER TABLE "hr_payroll_runs" ADD CONSTRAINT "hr_payroll_runs_type_valid" CHECK ("hr_payroll_runs"."run_type" = 'regular');