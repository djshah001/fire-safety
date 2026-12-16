# Fire Safety — Current Decision & Status Memory

> Detailed release logs: [2026-12](docs/changelog/2026-12.md), [2026-11](docs/changelog/2026-11.md), [2026-10](docs/changelog/2026-10.md).

## 1. Current Status

- **Implemented Modules:** P1–P10 core/extended ERP (`auth`, `admin`, `crm`, `masters`, `engineering`, `projects`, `procurement`, `inventory`, `execution`, `quality`, `finance`, `amc`, `platform`), **HR Phases 1–4 (`hr`)**, Excel Data Exchange (`items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`, `hr-employees`, `hr-attendance-punches`, `hr-attendance-muster`, `hr-leave-balances`, `hr-leave-register`, `hr-salary-structures`, `hr-payroll-register`), Multi-Company Silos (`fire_relief`, `kanha_fire_safety`), Workstreams A/B/C Hardening, Admin Compensating Controls, Schema Guard, and Holiday Calendar.
- **Latest Migration Head:** `0054_crm_design_boq_enhancements` (`docs/p0-permission-matrix.md` and `docs/p0-erd.md` auto-generated via `npm run docs:generate` / verified by `npm run docs:check`).
- **2026-12-16 CRM & Engineering Enhancements (`0054`):** Multi-service Leads (`lead_service_categories`, 1–25 ordered services, `PATCH /crm/leads/:id`), Opportunity `.dwg`/`.dxf` reference CAD uploads (`100 MiB` CAD vs `20 MiB` PDF/image cap, forced `attachment` download, raw Lead `409 LEAD_ATTACHMENTS_DISABLED` intact), Design Head self-assignment (`selfAssigned: true` audit, peer `engineering.design.review` routing preserving `B-09` anti-self-approval), and full-page BOQ Template Builder (`boq_templates` `code`/`lead_purpose_id`/`description`, `default_quantity`/`notes`, `/clone`, `/status`, zero pricing).

## 2. Active Confirmed Decisions

- **Multi-Company Silos (`B-35`):** Shared `main` codebase powers isolated `fire_relief` & `kanha_fire_safety` deployments (separate DBs, `.env`, `UPLOAD_ROOT` `.root-id`, cookies, PM2 pairs).
- **Accepted-Quote Project Gate (`B-06`/`B-22`):** `POST /projects/from-design/:jobId` requires both customer-approved CAD and **Accepted** quotation.
- **Governance (`0047`):** Append-only `audit_events` DB triggers (`55000`), override alerts, monthly IST override reports, and `409 DUAL_APPROVAL_REQUIRED` countersigns (`500000.00` INR default + sensitive admin identity actions + HR advances/payroll overrides; single-admin silos need an active `management` or 2nd `system_admin` user to countersign).
- **Holidays & Business Clocks (`0048`):** Configurable `workWeekDays` + `company_holidays` (`/admin/holidays`) drive `Asia/Kolkata` escalation/leave/attendance clocks.
- **Storage & EXIF (`B-37`):** Start production with `FILE_CLEANUP_MODE=dry_run` before `quarantine`; `UPLOAD_AV_MODE=disabled` at launch; preserve field EXIF on private routes (`no-store`); keep `fileStorageRegistry.ts` complete (`ON DELETE RESTRICT`).
- **Passwords & Public Rate Limits:** 6–8 char passwords (upper/lower/digit); `publicTokenLimiter` stays `60 req/15m`, `15 invalid/15m`.
- **HR Phases 1–4 (`0049`–`0053_hr_phase4_hardening`):**
  - **HR-1:** Nullable `user_id`, non-reused `biometric_user_id`, exited-active-ERP warning, `hr.employee.bank.verify` SoD, private `hr_kyc`.
  - **HR-2:** Hardware-agnostic punches + EXIF `mobile_field`, IST calculator, `ATREG-*`, `hr.attendance.unlock` SoD, `20k`-row punch import + muster export.
  - **HR-3:** Policies/balances/ledger, `LRQ-*`, private `hr_leave` attachments, `effectiveLeave.ts` (no cron overwrite), atomic near-term handover, sorted Global Lock Ordering (`acquireAttendanceMonthLocks` -> balances/payroll -> requests/advances, zero shared->exclusive upgrades).
  - **HR-4 & `0053` Hardening:** `hr_employees.esic_covered_until_period_end` (immutable 1st-of-month `hr_salary_structures`), `regular`-only payroll (`PAY-*`), editable `tally_ledger_mapping_jsonb` on `hr_statutory_configs`, `hr_payroll_lines` display snapshots + `eps_wages`/`edli_wages`/`net_before_advance` (negative drafts allowed, `submit` blocked), never-structured exclusion vs prior-structured block, `ON CONFLICT DO UPDATE` recalc preservation, `ADVANCE_BALANCE_CHANGED` approval check, final-month full advance recovery + audited exit ack (`OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT`), `mark-paid` preparer/submitter/approver SoD, live-bank NEFT check, cross-person payslip PAN masking + audit, and audits on all 4 salary/payroll exports.

## 3. Open Decisions & Rollout Inputs

- **HR-3 / HR-4 Sign-Off (`O05`):** Confirm per-silo leave quotas (`CL 12 / SL 6 / EL 15 / COMP_OFF 0 / LOP`) and statutory EPF/ESIC/PT/late-penalty toggles, OT/holiday multipliers, Tally ledger names, and Gujarat PT `₹12,000` cutoff (`<=` vs `>=`, all disabled/editable defaults pending finance sign-off). Advance disbursements & manual repayments post in Tally directly by the accountant.
- **Production Secrets & Cutover:** Non-superuser DB runtime role (not `audit_events` owner), `SMTP_*`, `SECURITY_ALERT_EMAIL`, `MSG91` keys/webhook CIDRs, and legal/GST/bank/logo commercial activation (`CompanySettingsPage`).

## 4. Next Action

- Provision isolated silo secrets (`SECURITY_ALERT_EMAIL`, `SMTP_*`, non-superuser PostgreSQL role), confirm `O05` commercial/HR policies per company, and deploy per [deploy/README.md](deploy/README.md).
