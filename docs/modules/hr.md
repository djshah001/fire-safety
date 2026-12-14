# HR Module Phases 1–4 (HR-1, HR-2, HR-3 & HR-4) — Profiles, Shifts, KYC Vault, Attendance, Leave Management & Payroll

Authoritative module specification for HR Phases 1–4 (`server/src/modules/hr/`, `server/src/infrastructure/database/schema/hr.ts`, `client/src/features/hr/`).

> **Scope Boundary:** HR-1 establishes hardware-agnostic employee profiles, shift masters, salary bank verification, Excel Data Exchange (`hr-employees`), and the private KYC vault. HR-2 adds hardware-agnostic daily attendance punches (`hr_attendance_punches`), foreground field check-in with EXIF-preserved photos, pure IST attendance calculation (`hr_daily_attendance`), missed-punch / on-duty / status-correction regularizations (`ATREG-YYYY-XXXXX`), completed-month lock/unlock (`hr_attendance_month_locks`), unified `/approvals/pending` & escalation integration, and Excel Data Exchange (`hr-attendance-punches`, export-only `hr-attendance-muster`). HR-3 adds leave policies (`hr_leave_types`), leave balances & append-only ledger (`hr_employee_leave_balances`, `hr_leave_balance_ledger`), overlap-free requests (`hr_leave_requests`, `hr_leave_request_days`), privacy-hardened attachments (`hr_leave`), canonical effective-leave routing (`effectiveLeave.ts`), atomic workload handover on near-term approval, HR-2 recalculation integration, employee-exit gates, and `hr-leave-balances` / `hr-leave-register` Data Exchange. HR-4 adds configurable statutory rules & Gujarat PT slabs (`hr_statutory_configs`, `hr_pt_slabs`), 1st-of-month salary structures (`hr_salary_structures`), employee advances & append-only `hr_advance_ledger` (`hr_employee_advances`), monthly payroll runs (`hr_payroll_runs`, `hr_payroll_lines`, `hr_payroll_line_adjustments`), verified-bank NEFT payout exports, balanced Tally salary vouchers (`accounting_export_runs`), cached Puppeteer payslips (`hr_payslips` + `hr.payslip.generate_batch`), self-service `/hr/my-payslips`, unified approvals/escalations, and `hr-salary-structures` / `hr-payroll-register` Data Exchange.

## 1. Core Architectural Decisions

1. **Nullable `user_id` (`hr_employees.user_id`):** `users` remains lean for authentication/RBAC. Non-login field technicians, fitters, helpers, and drivers have `user_id IS NULL`, while ERP users link 1:1 via a partial unique index `(company_id, user_id) WHERE user_id IS NOT NULL`.
2. **Independent Identity Fields:** `hr_employees.employee_code` and `full_name` are independent of `users.employeeCode` and `users.name`. Linked code discrepancies surface as a non-blocking warning banner in the detail drawer (`linkedUserCodeMismatch`).
3. **Decoupled Lifecycle & Active-Login Warning:** Setting `employment_status = 'exited'` does not auto-disable `users`; instead the directory and detail view surface **"Exited — ERP active"** / **"Exited but ERP account active"** whenever `employment_status === 'exited'` and the linked ERP account remains active.
4. **Hardware-Agnostic `biometric_user_id`:** Stored as `varchar(64)` (formatted as Text `@` in Excel to preserve leading zeros) with a company-wide partial unique index covering **all** rows including exited employees—biometric IDs are never reused (`409 BIOMETRIC_ID_IN_USE`).

## 2. Database Tables (`0049_hr_phase1_profiles_shifts_kyc`)

- **`hr_departments`:** Company-scoped departments (`code`, `name`, `is_active`, `row_version`) with `(company_id, code)` and `(company_id, lower(name))` unique indexes; seeded with `SALES`, `DESIGN`, `PROCUREMENT`, `STORE`, `EXECUTION`, `AMC`, `ACCOUNTS`, `HR_ADMIN`.
- **`hr_designations`:** Company-scoped designations (`code`, `name`, optional `department_id` FK `ON DELETE RESTRICT`).
- **`hr_shifts`:** Company-scoped shift masters (`start_time`, `end_time`, `is_overnight`, break/grace/late-mark/half-day/full-day/OT rules, `is_default`) with `HH:MM` regex checks, `is_overnight = true OR end_time > start_time`, and partial unique default-shift index; seeded with `GEN-DAY` (`09:30`–`18:30`, `is_default: true`).
- **`hr_employees`:** Employee directory, reporting manager self-FK (guarded by `pg_advisory_xact_lock(hashtext('hr-manager-graph:' || companyId))` + cycle detection), timeline CHECK constraints (`exited` requires `exit_date`, dates `>= joining_date`), statutory fields (`pan`, `aadhaar_last4`, `pf_uan`, `esic_number`), and salary bank verification fields (`unprovided | pending_verification | verified`).
- **`hr_employee_documents`:** Private KYC document metadata (`employee_id` FK **`ON DELETE RESTRICT`**), SHA-256 active deduplication (`409 DUPLICATE_UPLOAD`), and `storage_name` registered in `fileStorageRegistry.ts` (`<employee_slug>/hr_kyc/<uuid>.<ext>`).

## 3. RBAC, Segregation of Duties & Audit Rules

- **Module Gate:** `/api/v1/hr/*` and `hr-employees` Data Exchange are gated by `requireEnabledModule('hr')` (`404 MODULE_DISABLED`).
- **Permissions (`permissions.ts`):** `hr.employee.read`, `hr.employee.manage`, `hr.employee.sensitive.read`, `hr.employee.bank.verify`, `hr.document.read`, `hr.document.manage`, `hr.master.manage`, `hr.employee.export`, `hr.employee.import`.
- **Role Templates:**
  - `hr_manager` receives all `hr.*` permissions **except `hr.employee.bank.verify`**.
  - `management` receives `hr.employee.read`, `hr.employee.sensitive.read`, `hr.employee.bank.verify`, `hr.document.read`, `hr.employee.export`.
  - `accountant` receives `hr.employee.bank.verify`.
  - `system_admin` retains `system.access.all` subject to `audit_events` triggers and `administratorOverride` management alerts.
- **Sensitive-Field & Bank `PATCH` Semantics:**
  - `hr.employee.read` omits all statutory, personal, and bank fields from DTOs.
  - Writing any statutory or bank field requires **both** `hr.employee.manage` and `hr.employee.sensitive.read`.
  - Bank `PATCH`: `undefined` keeps existing, `""`/`null` clears, mask placeholders (`•`, `*`, `XXXX`) fail with `422 INVALID_MASKED_BANK_VALUE`, normalized-equal updates keep verification status, and actual changes reset to `pending_verification` + `bank_updated_by_user_id = principal.userId`.
  - Non-admin self-verification of bank details is blocked (`403`); `system_admin` self-verification sets `administratorOverride: true`.
- **Audit Coverage & PII Masking:** Raw `pan` and `bankAccountNumber` are masked in audit metadata, Pino logs, Data Exchange dry-run `preview` JSON, validation errors, and error-report `.xlsx` files. `hr.document.downloaded`, `hr.employee.bank_verified`, `hr.employee.sensitive_viewed` (other-person reads), and `hr.employee.sensitive_exported` all write append-only audit events.


---

## 4. HR Phase 2 (HR-2) — Hardware-Agnostic Attendance (`0050_hr_phase2_attendance`)

- **Database Tables (`server/src/infrastructure/database/schema/hr.ts`):**
  - `hr_attendance_regularizations` (`ATREG-YYYY-XXXXX`, `missed_punch | on_duty | status_correction`, `pending | approved | rejected | cancelled`, partial unique index per `(company_id, employee_id, attendance_date) WHERE status = 'pending'`, `ON DELETE RESTRICT` on `employee_id`).
  - `hr_attendance_punches` (immutable raw punch ledger; `source`: `biometric_import | mobile_field | manual_hr | regularization`, unique `(company_id, employee_id, punched_at)`, `ON DELETE RESTRICT` on `employee_id` and `regularization_id`; only derived `is_debounced` and `attendance_date` are updated by recalculation; optional `photo_storage_name` registered in `fileStorageRegistry.ts` under `<emp_slug>/hr_attendance/<uuid>.<ext>`).
  - `hr_daily_attendance` (computed daily summary keyed by `(company_id, employee_id, attendance_date)`, shift snapshot `shift_id`, `approved_regularization_id` preservation, `is_manual_override` + `row_version` optimistic locking).
  - `hr_attendance_month_locks` (`open | locked` per `(company_id, year, month)`, `unlock_reason` CHECK length `>= 5`).
- **Permissions & Segregation of Duties:**
  - Added 11 `hr.attendance.*` permissions (`self.read`, `self.punch`, `self.regularize`, `team.read`, `approve`, `read`, `manage`, `lock`, `unlock`, `export`, `import`).
  - `hr_manager` receives all attendance permissions **except `hr.attendance.unlock`** (reserved for `management` and `system_admin`).
  - Non-admin self-entry (`manual_hr`), self-override, and self-approval are blocked (`403`). Approver resolution (`listEligibleAttendanceApproverUserIds`) queries reporting managers with `hr.attendance.approve` and falls back to `hr.attendance.manage` / `system.access.all` with zero hardcoded role names (`422 NO_ELIGIBLE_APPROVER` if none eligible).
- **Pure Calculator & Locked Policies (`server/src/modules/hr/attendance.calculator.ts`):**
  1. **Monotonic Break Deduction:** `worked = gross - min(breakMinutes, max(0, gross - minHalfDayMinutes))` (yielding an intentional `minHalfDayMinutes` plateau over `[minHalfDay, minHalfDay + break]`).
  2. **Late Rule:** `offset = floor((firstIn - shiftStart) / 60_000)`; `isLate = offset > graceMinutes`; `lateMinutes = isLate ? offset : 0`.
  3. **Holiday & Week-Off Preservation:** `0` punches -> `holiday` / `week_off`; `1` punch -> keeps `holiday` / `week_off` (`worked_on_* = true`, never `missed_punch`); `2+` punches `< minHalfDayMinutes` -> keeps `holiday` / `week_off` (`worked_on_* = true`, never `absent`); `>= minHalfDayMinutes` -> `half_day` / `present` (`worked_on_* = true`).
  4. **Today vs Past:** `absent` and `missed_punch` apply strictly to dates `< todayIst`; current IST day uses `in_progress` when `< minHalfDayMinutes`.
  5. **Overnight Instants & 2-Minute Debounce:** Consecutive punches within `<= 120s` are marked `is_debounced = true`; overnight shifts attribute early morning punches back to the prior IST date and measure late/early offsets against concrete UTC instants.
- **Data Exchange (`hr-attendance-punches` & `hr-attendance-muster`):**
  - `hr-attendance-punches`: `maxImportRows = 20_000`, accepts `YYYY-MM-DD HH:mm[:ss]`, `DD/MM/YYYY HH:mm[:ss]`, and Excel native Date/serial cells as strict `+05:30` IST; classifies existing `(companyId, employeeId, punchedAt)` duplicates BEFORE locked-month checks; acquires shared advisory month locks in sorted ascending `YYYY-MM` order; batch-inserts in chunks of `500` with `ON CONFLICT DO NOTHING`.
  - `hr-attendance-muster`: Export-only (`supportsImport: false`, returns `405` on template/import) streaming monthly muster `.xlsx` with `neutralizeSpreadsheetCell`.
- **Known Limits in HR-2 (Authoritative Boundaries):**
  1. Company-wide `workWeekDays` only (no per-branch or alternate-Saturday week-offs).
  2. No voiding/deletion of individual raw punches (erroneous records are corrected via HR manual daily override).
  3. Non-login staff (`user_id IS NULL`) cannot self-punch; attendance enters via biometric Excel import or HR manual punch/override.
  4. `users.isOnLeave` date bridge is temporary (`date` columns preserving existing `on_leave` rows during recalculation) until HR-3 Leave Management.
  5. `hr_daily_attendance.shift_id` is a calculation snapshot rather than shift-assignment history; completed-month locks protect historical months from shift edits.
  6. `worked_on_holiday` and `worked_on_week_off` record flags only; compensatory off / overtime pay rules belong to HR-3 / HR-4.

---

## 5. HR Phase 3 (HR-3) — Leave Management, Attendance & ERP Sync (`0051_hr_phase3_leaves`)

- **Database Tables (`server/src/infrastructure/database/schema/hr.ts`):**
  - `hr_leave_types`: Company leave policies (`CL 12.0`, `SL 6.0` w/ `requires_document_after_days: 2.0`, `EL 15.0` w/ `include_sandwiched_off_days: true` & `max_carry_forward_days: 15.0`, `COMP_OFF 0.0`, `LOP` unpaid/negative — seeded as editable delegated defaults).
  - `hr_employee_leave_balances` & append-only `hr_leave_balance_ledger` (`opening | annual_grant | carry_forward | request_deduct | request_refund | manual_adjustment`; zero-delta guard `days_delta <> 0`; `balance_after` tracks posted ledger balance and allows negative values for `LOP`; invariant `SUM(days_delta) === posted_balance`).
  - `hr_leave_requests` (`LRQ-YYYY-XXXXX`) & `hr_leave_request_days` (`ON DELETE RESTRICT`; zero-race partial unique indexes `hr_leave_request_days_first_half_uidx` & `_second_half_uidx`; active attachment SHA-256 deduplication; private `hr_leave` storage registered in `fileStorageRegistry.ts`).
  - `hr_daily_attendance` columns: `leave_day_fraction`, `paid_leave_fraction`, `unpaid_leave_fraction` (with `0.0/0.5/1.0` & sum CHECKs; existing `status` CHECK already included `'in_progress'`).
- **Permissions (`permissions.ts`) & Segregation:** Added 8 `hr.leave.*` keys (`self.read`, `self.apply`, `team.read`, `approve`, `read`, `manage`, `export`, `import`). Non-admin self-approval, self-rejection, self-revocation, and self-adjustment are blocked (`403`). Approver resolution (`listEligibleLeaveApproverUserIds`) queries reporting managers holding `hr.leave.approve` first and falls back to `hr.leave.manage` / `system.access.all` without role-name hardcoding.
- **Locked Policies & Concurrency Discipline:**
  - **Global Lock Ordering:** Shared `acquireAttendanceMonthLocks(tx, companyId, yearMonths, mode)` always locks sorted ascending `YYYY-MM` keys upfront without shared-to-exclusive upgrades (`approve`/`revoke`/`employeeExit` acquire `exclusive`; `submit`/`cancel`/`reject` acquire `shared`), followed by `hr_employee_leave_balances` `FOR UPDATE`, then `hr_leave_requests` `FOR UPDATE`.
  - **Prior Year & Carry-Forward:** Closed prior years block `submit`/`approve`/`revoke` (`409 LEAVE_YEAR_CLOSED`) while allowing `reject`/`cancel`. Carry-forward blocks with `409 PENDING_LEAVE_REQUESTS_EXIST` while pending requests exist in `fromYear`.
  - **Pro-Rata & Uninitialized Paid Balances:** Join `<= 15th` counts joining month (`13 - month`), otherwise `12 - month`, rounded half-up to `0.5`. Paid non-negative leave submits without initialized balance fail with `422 LEAVE_BALANCE_NOT_INITIALIZED`.
  - **Health-Data Privacy:** `reason` is omitted for general `hr.leave.read` (e.g. `accountant`), never stored in `audit_events`/`notifications`/`/approvals/pending`/escalation digests, and attachment downloads (`GET .../attachment`) return `403` for managers/accountants without `hr.leave.manage`. Team calendars mask types to `"On leave"`.
  - **Canonical ERP Leave Sync & Handover:** No daily `users.isOnLeave` cron job; `effectiveLeave.ts` evaluates both manual `users.isOnLeave` and approved full-day `hr_leave_request_days`. Near-term full-day approval (`<= todayIst + 3`) triggers `409 ACTIVE_WORKLOAD_REQUIRES_HANDOVER` and executes `executeLeaveHandoverInTx` atomically.
- **Known Limits in HR-3 (Authoritative Boundaries):**
  1. Cross-year requests spanning Dec–Jan are rejected (`422 CROSS_YEAR_LEAVE_NOT_SUPPORTED`); apply per calendar year.
  2. Non-login staff (`user_id IS NULL`) cannot self-apply via `/hr/my-leaves`; `hr.leave.manage` users manage balances/requests on their behalf.
  3. Manual `users.isOnLeave` stays co-readable via `effectiveLeave.ts` without daily cron overwrite; biometric Excel punch imports save raw punches during leave and surface muster conflicts.
  4. `COMP_OFF` credits and payroll leave encashment/deduction use HR-3 manual adjustments / HR-4 payroll adjustments.

---

## 7. HR Phase 4 (HR-4): Salary Structures, Advances, Statutory Payroll, Payslips & Tally Bridge (`0052_hr_phase4_payroll` & `0053_hr_phase4_hardening`)

- **Tables Added & Hardened (`0052` + `0053`):** `hr_statutory_configs` (1:1 per company, seeded disabled until finance sign-off per `B-17`, with editable `tally_ledger_mapping_jsonb` added in `0053`), `hr_pt_slabs` (seeded with 2-band Gujarat default `0–12000 -> 0`, `>12000 -> 200`), `hr_salary_structures` (`CHECK (extract(day from effective_from) = 1)`), `hr_employees.esic_covered_until_period_end` (moved from `hr_salary_structures` in `0053` so salary structures stay strictly immutable after creation), `hr_employee_advances` (`ADV-YYYY-XXXXX`), `hr_advance_ledger` (append-only recovery/repayment/waiver/disbursement ledger with partial unique `(company_id, advance_id, payroll_run_id)` on `payroll_recovery`), `hr_payroll_runs` (`PAY-YYYY-XXXXX`, `CHECK (run_type = 'regular')` and partial unique regular active run per `(company_id, year, month)`), `hr_payroll_lines` (immutable display snapshots `employee_code_snapshot`, `employee_name_snapshot`, `department_name_snapshot`, `designation_name_snapshot`, `pan_snapshot`, `pf_uan_snapshot`, `esic_number_snapshot`, `eps_wages`, `edli_wages`, `net_before_advance`, and `payslip_storage_name` registered in `fileStorageRegistry.ts`), and `hr_payroll_line_adjustments`.
- **Payroll Calculation (`payroll.calculator.ts`):**
  - Strictly uses `daysInMonth` calendar divisor (`28–31`), counts `employedDays` within `[joiningDate, exitDate]`, computes `dayPayable = min(1.0, workedCredit + paidLeaveFraction)`, deducts optional late penalty (disabled by default), computes `grossEarnings` as the exact sum of 9 individually rounded 2dp components + `positiveAdjustmentsTotal` (zero rounding drift), excludes employees who have never had a salary structure (`warnings.excludedNoStructureEmployees`) without blocking `submit`, flags prior-structured employees missing an active structure (`422 MISSING_SALARY_STRUCTURES`), requires locked HR-2 attendance without unresolved `missed_punch` days (unless `payout_mode = 'hold'`), and surfaces `warnings.statutorySwitchWarnings`.
  - Statutory rules: EPF (`25000.00` ceiling, exact 12% employer split = `EPS 8.33% + EPF balance`, explicit `epsWages`/`edliWages`, plus `0.5%` EDLI & `0.5%` admin), ESIC (`21000.00` / `25000.00` disabled ceiling on fixed gross OR active `hr_employees.esic_covered_until_period_end`, `0.75%` / `3.25%` strictly using `Decimal.ROUND_CEIL`), effective-dated PT slabs (`0` on zero earnings), and manual line `tds_amount`.
  - Deduction waterfall & Draft Recalculation: **Statutory -> Negative Adjustments -> Active Advances (`disbursed_at ASC, id ASC`)**; draft saves allow `net_before_advance < 0` with `net_pay` clamped to `0.00` and block `submit` (`422 NEGATIVE_NET_BEFORE_ADVANCE`). Final exit month (`isFinalExitMonth`) schedules full `remaining_balance` up to `netBeforeAdvance`. `recalculate` upserts via `ON CONFLICT DO UPDATE` preserving adjustments, manual TDS, `payout_mode`, `hold_reason`, and skip notes; approval re-validates live advance balances against `expectedRemainingBalance` (`409 ADVANCE_BALANCE_CHANGED` if altered while submitted).
- **Segregation of Duties, Dual Approval & Cross-Module Guards:**
  - `hr_manager` prepares/submits payroll runs and requests/repays advances (`hr.payroll.prepare`, `hr.advance.manage`), **without** `hr.payroll.approve`, `hr.advance.approve`, `hr.payroll.mark_paid`, `hr.payroll.payout.export`, or `hr.payroll.tally.export`.
  - `management` holds approval/mark-paid/payout permissions; `accountant` holds `mark_paid`, `payout.export`, `tally.export`, and `advance.approve` without `hr.payroll.prepare` / salary edits.
  - Non-admin self-edit of own salary structure returns `403`; self-approval on advances/payroll returns `403`; `mark-paid` blocks non-admin preparers, submitters, and approvers of the same run (`403`); `system_admin` self-approval passes through `assertAdminDualApprovalInTx` (`409 DUAL_APPROVAL_REQUIRED`).
  - Global lock order (`acquireAttendanceMonthLocks` exclusive -> `hr_payroll_runs FOR UPDATE` -> `hr_employee_advances FOR UPDATE` sorted asc): `unlockMonth` rejects with `409 PAYROLL_RUN_EXISTS_FOR_MONTH` if non-cancelled run exists; HR-1 employee exit requires explicit `acknowledgeOpenAdvances: true` (`409 OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT` otherwise, auditing `hr.employee.exited_with_open_advances` and settling up to net pay in final payroll).
- **Exports, Cached Payslips & Unified Approvals:**
  - NEFT export (`GET .../export/neft`) joins live `hr_employees` at export time, outputting ONLY `bank_transfer` rows whose live `bank_verification_status === 'verified'` (reporting skipped changed/unverified accounts without raw account numbers) and logging `hr.payroll.payout_exported`.
  - Tally export (`POST .../export/tally`) builds balanced `Dr === Cr` vouchers strictly from stored `hr_payroll_lines` columns using `hr_statutory_configs.tally_ledger_mapping_jsonb`, logged in `accounting_export_runs` + `hr.payroll.tally_exported`.
  - Puppeteer template `hr-payslip-v1` (`templates/registry.ts`) renders from immutable `hr_payroll_lines` snapshots into cached SHA-256 PDFs under `hr_payslips/<yyyy-mm>_<uuid>.pdf` (`is_production_commercial_enabled` demo banner when `false`), pre-warmed via `hr.payslip.generate_batch`. Self-viewers and `hr.employee.sensitive.read` holders receive full `pan_snapshot`; cross-person viewers lacking `hr.employee.sensitive.read` receive an on-the-fly PAN-masked PDF (`XXXXXX1234`), and every cross-person download writes `hr.payslip.downloaded`.
  - Unified `/api/v1/approvals/pending` and `processApprovalEscalations` include `'hr_payroll_run'` and `'hr_employee_advance'` without exposing salary or bank PII.
  - Data Exchange adds `hr-salary-structures` (anti-self-edit, requiring `hr.payroll.import + hr.payroll.prepare + hr.employee.sensitive.read`, auditing `hr.salary_structure.exported`) and export-only `hr-payroll-register` (adding `Non-Employed Days`, `UAN`, `EPS Wages`, `EDLI Wages`, auditing `hr.payroll.register_exported`).
- **Known Limits in HR-4 (Authoritative Boundaries):**
  1. Statutory EPF/ESIC/PT/late-penalty switches and 2-band Gujarat PT slabs (`<= 12000` vs `>= 12000` cutoff verification) start disabled/editable defaults until Fire Relief / Kanha Finance owners confirm applicability (`O05`).
  2. Advance disbursements and manual repayments are recorded in Tally directly by the accountant; monthly payroll advance recoveries export in the Tally salary voucher. Salary `effective_from` must be `YYYY-MM-01` (mid-month raises use explicit `arrears` line adjustments).
  3. TDS is manually entered per draft line (automated Income Tax regimes / Form 16 / F&F leave encashment & gratuity / ECR portal challans remain offline or out of scope).
  4. Approved payroll runs are permanently immutable and cannot be cancelled; post-approval corrections are handled via next month's payroll adjustments. Single-admin silos must configure an active `management` or second `system_admin` user to countersign threshold self-approval overrides (`409 DUAL_APPROVAL_REQUIRED`).
