CREATE TABLE "hr_attendance_month_locks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"status" varchar(20) DEFAULT 'locked' NOT NULL,
	"locked_by_user_id" uuid,
	"locked_at" timestamp with time zone,
	"unlocked_by_user_id" uuid,
	"unlocked_at" timestamp with time zone,
	"unlock_reason" text,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_attendance_month_locks_year_range" CHECK ("hr_attendance_month_locks"."year" >= 2020 and "hr_attendance_month_locks"."year" <= 2100),
	CONSTRAINT "hr_attendance_month_locks_month_range" CHECK ("hr_attendance_month_locks"."month" >= 1 and "hr_attendance_month_locks"."month" <= 12),
	CONSTRAINT "hr_attendance_month_locks_status_valid" CHECK ("hr_attendance_month_locks"."status" in ('open', 'locked')),
	CONSTRAINT "hr_attendance_month_locks_locked_fields" CHECK ("hr_attendance_month_locks"."status" <> 'locked' or ("hr_attendance_month_locks"."locked_by_user_id" is not null and "hr_attendance_month_locks"."locked_at" is not null)),
	CONSTRAINT "hr_attendance_month_locks_open_fields" CHECK ("hr_attendance_month_locks"."status" <> 'open' or ("hr_attendance_month_locks"."unlock_reason" is not null and length(trim("hr_attendance_month_locks"."unlock_reason")) >= 5 and "hr_attendance_month_locks"."unlocked_by_user_id" is not null and "hr_attendance_month_locks"."unlocked_at" is not null)),
	CONSTRAINT "hr_attendance_month_locks_row_version_positive" CHECK ("hr_attendance_month_locks"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_attendance_punches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"punched_at" timestamp with time zone NOT NULL,
	"attendance_date" date NOT NULL,
	"is_debounced" boolean DEFAULT false NOT NULL,
	"direction" varchar(10) DEFAULT 'auto' NOT NULL,
	"source" varchar(30) NOT NULL,
	"device_label" varchar(80),
	"project_id" uuid,
	"amc_visit_id" uuid,
	"latitude" numeric(9, 6),
	"longitude" numeric(9, 6),
	"location_accuracy_meters" integer,
	"photo_storage_name" varchar(255),
	"photo_original_name" varchar(255),
	"photo_mime_type" varchar(120),
	"photo_size_bytes" integer,
	"photo_checksum_sha256" varchar(64),
	"regularization_id" uuid,
	"notes" text,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_attendance_punches_direction_valid" CHECK ("hr_attendance_punches"."direction" in ('auto', 'in', 'out')),
	CONSTRAINT "hr_attendance_punches_source_valid" CHECK ("hr_attendance_punches"."source" in ('biometric_import', 'mobile_field', 'manual_hr', 'regularization')),
	CONSTRAINT "hr_attendance_punches_single_context" CHECK (not ("hr_attendance_punches"."project_id" is not null and "hr_attendance_punches"."amc_visit_id" is not null)),
	CONSTRAINT "hr_attendance_punches_latitude_range" CHECK ("hr_attendance_punches"."latitude" is null or ("hr_attendance_punches"."latitude" >= -90 and "hr_attendance_punches"."latitude" <= 90)),
	CONSTRAINT "hr_attendance_punches_longitude_range" CHECK ("hr_attendance_punches"."longitude" is null or ("hr_attendance_punches"."longitude" >= -180 and "hr_attendance_punches"."longitude" <= 180)),
	CONSTRAINT "hr_attendance_punches_accuracy_non_neg" CHECK ("hr_attendance_punches"."location_accuracy_meters" is null or "hr_attendance_punches"."location_accuracy_meters" >= 0),
	CONSTRAINT "hr_attendance_punches_photo_size_positive" CHECK ("hr_attendance_punches"."photo_size_bytes" is null or "hr_attendance_punches"."photo_size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_attendance_regularizations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"request_number" varchar(40) NOT NULL,
	"employee_id" uuid NOT NULL,
	"attendance_date" date NOT NULL,
	"request_type" varchar(30) NOT NULL,
	"requested_in_at" timestamp with time zone,
	"requested_out_at" timestamp with time zone,
	"requested_status" varchar(20),
	"reason" text NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"decided_by_user_id" uuid,
	"decision_reason" text,
	"decided_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_attendance_regularizations_type_valid" CHECK ("hr_attendance_regularizations"."request_type" in ('missed_punch', 'on_duty', 'status_correction')),
	CONSTRAINT "hr_attendance_regularizations_requested_status_valid" CHECK ("hr_attendance_regularizations"."requested_status" is null or "hr_attendance_regularizations"."requested_status" in ('present', 'half_day', 'on_duty')),
	CONSTRAINT "hr_attendance_regularizations_reason_len" CHECK (length(trim("hr_attendance_regularizations"."reason")) >= 5),
	CONSTRAINT "hr_attendance_regularizations_status_valid" CHECK ("hr_attendance_regularizations"."status" in ('pending', 'approved', 'rejected', 'cancelled')),
	CONSTRAINT "hr_attendance_regularizations_window_order" CHECK ("hr_attendance_regularizations"."requested_in_at" is null or "hr_attendance_regularizations"."requested_out_at" is null or "hr_attendance_regularizations"."requested_out_at" > "hr_attendance_regularizations"."requested_in_at"),
	CONSTRAINT "hr_attendance_regularizations_missed_punch_times" CHECK ("hr_attendance_regularizations"."request_type" <> 'missed_punch' or ("hr_attendance_regularizations"."requested_in_at" is not null and "hr_attendance_regularizations"."requested_out_at" is not null)),
	CONSTRAINT "hr_attendance_regularizations_status_required" CHECK ("hr_attendance_regularizations"."request_type" not in ('on_duty', 'status_correction') or "hr_attendance_regularizations"."requested_status" is not null),
	CONSTRAINT "hr_attendance_regularizations_rejected_reason" CHECK ("hr_attendance_regularizations"."status" <> 'rejected' or ("hr_attendance_regularizations"."decision_reason" is not null and length(trim("hr_attendance_regularizations"."decision_reason")) >= 3)),
	CONSTRAINT "hr_attendance_regularizations_row_version_positive" CHECK ("hr_attendance_regularizations"."row_version" > 0)
);
--> statement-breakpoint
CREATE TABLE "hr_daily_attendance" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"employee_id" uuid NOT NULL,
	"attendance_date" date NOT NULL,
	"shift_id" uuid,
	"status" varchar(20) NOT NULL,
	"first_in_at" timestamp with time zone,
	"last_out_at" timestamp with time zone,
	"gross_minutes" integer DEFAULT 0 NOT NULL,
	"worked_minutes" integer DEFAULT 0 NOT NULL,
	"late_minutes" integer DEFAULT 0 NOT NULL,
	"early_exit_minutes" integer DEFAULT 0 NOT NULL,
	"overtime_minutes" integer DEFAULT 0 NOT NULL,
	"punch_count" integer DEFAULT 0 NOT NULL,
	"is_late" boolean DEFAULT false NOT NULL,
	"worked_on_holiday" boolean DEFAULT false NOT NULL,
	"worked_on_week_off" boolean DEFAULT false NOT NULL,
	"approved_regularization_id" uuid,
	"is_manual_override" boolean DEFAULT false NOT NULL,
	"override_reason" text,
	"overridden_by_user_id" uuid,
	"overridden_at" timestamp with time zone,
	"row_version" integer DEFAULT 1 NOT NULL,
	"computed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_daily_attendance_status_valid" CHECK ("hr_daily_attendance"."status" in ('present', 'half_day', 'absent', 'in_progress', 'on_leave', 'holiday', 'week_off', 'on_duty', 'missed_punch')),
	CONSTRAINT "hr_daily_attendance_gross_non_neg" CHECK ("hr_daily_attendance"."gross_minutes" >= 0),
	CONSTRAINT "hr_daily_attendance_worked_non_neg" CHECK ("hr_daily_attendance"."worked_minutes" >= 0),
	CONSTRAINT "hr_daily_attendance_late_non_neg" CHECK ("hr_daily_attendance"."late_minutes" >= 0),
	CONSTRAINT "hr_daily_attendance_early_exit_non_neg" CHECK ("hr_daily_attendance"."early_exit_minutes" >= 0),
	CONSTRAINT "hr_daily_attendance_overtime_non_neg" CHECK ("hr_daily_attendance"."overtime_minutes" >= 0),
	CONSTRAINT "hr_daily_attendance_punch_count_non_neg" CHECK ("hr_daily_attendance"."punch_count" >= 0),
	CONSTRAINT "hr_daily_attendance_override_reason_req" CHECK ("hr_daily_attendance"."is_manual_override" = false or ("hr_daily_attendance"."override_reason" is not null and length(trim("hr_daily_attendance"."override_reason")) >= 3)),
	CONSTRAINT "hr_daily_attendance_row_version_positive" CHECK ("hr_daily_attendance"."row_version" > 0)
);
--> statement-breakpoint
ALTER TABLE "hr_attendance_month_locks" ADD CONSTRAINT "hr_attendance_month_locks_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_month_locks" ADD CONSTRAINT "hr_attendance_month_locks_locked_by_user_id_users_id_fk" FOREIGN KEY ("locked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_month_locks" ADD CONSTRAINT "hr_attendance_month_locks_unlocked_by_user_id_users_id_fk" FOREIGN KEY ("unlocked_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_amc_visit_id_amc_visits_id_fk" FOREIGN KEY ("amc_visit_id") REFERENCES "public"."amc_visits"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_regularization_id_hr_attendance_regularizations_id_fk" FOREIGN KEY ("regularization_id") REFERENCES "public"."hr_attendance_regularizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_punches" ADD CONSTRAINT "hr_attendance_punches_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_regularizations" ADD CONSTRAINT "hr_attendance_regularizations_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_regularizations" ADD CONSTRAINT "hr_attendance_regularizations_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_regularizations" ADD CONSTRAINT "hr_attendance_regularizations_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_attendance_regularizations" ADD CONSTRAINT "hr_attendance_regularizations_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_shift_id_hr_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hr_shifts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_approved_regularization_id_hr_attendance_regularizations_id_fk" FOREIGN KEY ("approved_regularization_id") REFERENCES "public"."hr_attendance_regularizations"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_daily_attendance" ADD CONSTRAINT "hr_daily_attendance_overridden_by_user_id_users_id_fk" FOREIGN KEY ("overridden_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_month_locks_period_uidx" ON "hr_attendance_month_locks" USING btree ("company_id","year","month");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_punches_dedup_uidx" ON "hr_attendance_punches" USING btree ("company_id","employee_id","punched_at");--> statement-breakpoint
CREATE INDEX "hr_attendance_punches_date_idx" ON "hr_attendance_punches" USING btree ("company_id","attendance_date");--> statement-breakpoint
CREATE INDEX "hr_attendance_punches_emp_date_idx" ON "hr_attendance_punches" USING btree ("company_id","employee_id","attendance_date");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_regularizations_number_uidx" ON "hr_attendance_regularizations" USING btree ("company_id","request_number");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_attendance_regularizations_pending_day_uidx" ON "hr_attendance_regularizations" USING btree ("company_id","employee_id","attendance_date") WHERE "hr_attendance_regularizations"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "hr_attendance_regularizations_status_date_idx" ON "hr_attendance_regularizations" USING btree ("company_id","status","attendance_date");--> statement-breakpoint
CREATE INDEX "hr_attendance_regularizations_status_created_idx" ON "hr_attendance_regularizations" USING btree ("company_id","status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "hr_daily_attendance_emp_date_uidx" ON "hr_daily_attendance" USING btree ("company_id","employee_id","attendance_date");--> statement-breakpoint
CREATE INDEX "hr_daily_attendance_date_status_idx" ON "hr_daily_attendance" USING btree ("company_id","attendance_date","status");
--> statement-breakpoint
INSERT INTO "permissions" ("code", "description") VALUES
  ('hr.attendance.self.read', 'View own attendance punches, daily status, monthly muster summary, and regularization requests.'),
  ('hr.attendance.self.punch', 'Submit own mobile or web field attendance check-in/check-out punch.'),
  ('hr.attendance.self.regularize', 'Submit own attendance regularization and on-duty requests.'),
  ('hr.attendance.team.read', 'View direct reports'' attendance, punches, field photos, and team muster.'),
  ('hr.attendance.approve', 'Approve or reject attendance regularization requests for direct reports (or company-wide with hr.attendance.manage).'),
  ('hr.attendance.read', 'View company-wide employee attendance records, punches, field photos, and muster.'),
  ('hr.attendance.manage', 'Record manual HR punches, apply muster overrides, run recalculations, and manage company-wide regularizations.'),
  ('hr.attendance.lock', 'Lock completed monthly attendance periods.'),
  ('hr.attendance.unlock', 'Unlock a locked monthly attendance period with mandatory reason.'),
  ('hr.attendance.export', 'Export raw biometric punches and monthly attendance muster workbooks to Excel.'),
  ('hr.attendance.import', 'Import biometric attendance punch batches via Excel.')
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'system_admin'
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.team.read',
    'hr.attendance.approve',
    'hr.attendance.read',
    'hr.attendance.manage',
    'hr.attendance.lock',
    'hr.attendance.unlock',
    'hr.attendance.export',
    'hr.attendance.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'hr_manager'
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.team.read',
    'hr.attendance.approve',
    'hr.attendance.read',
    'hr.attendance.manage',
    'hr.attendance.lock',
    'hr.attendance.export',
    'hr.attendance.import'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'management'
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.team.read',
    'hr.attendance.approve',
    'hr.attendance.read',
    'hr.attendance.lock',
    'hr.attendance.unlock',
    'hr.attendance.export'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" = 'accountant'
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.read',
    'hr.attendance.export'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('sales_manager', 'design_head', 'purchase_manager', 'project_manager')
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize',
    'hr.attendance.team.read',
    'hr.attendance.approve'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;
--> statement-breakpoint
INSERT INTO "role_permissions" ("role_id", "permission_code")
SELECT r."id", p."code"
FROM "roles" r
CROSS JOIN "permissions" p
WHERE r."code" IN ('sales_executive', 'design_engineer', 'purchase_executive', 'storekeeper', 'site_engineer')
  AND p."code" IN (
    'hr.attendance.self.read',
    'hr.attendance.self.punch',
    'hr.attendance.self.regularize'
  )
ON CONFLICT ("role_id", "permission_code") DO NOTHING;