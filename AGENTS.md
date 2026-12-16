# Fire Safety — Repository Instructions

Place this file at the Git repository root beside the canonical project documents. Keep it concise; module specs live under `docs/modules/` and chronological release logs under `docs/changelog/`.

## Project and scope

Fire Safety is an internal ERP platform developed by Darshan Shah, deployed in isolated multi-company silos (`fire_relief`, `kanha_fire_safety`) from one shared codebase/`main` branch. Implemented ERP modules cover Identity/RBAC, HR Phases 1–4 (Employee Profiles, Shifts, Private KYC Vault, Hardware-Agnostic Attendance, Field Check-In, Regularizations & Month Lock, Leave Policies/Balances/Requests/Attendance & Workload Sync, Statutory Settings/Salary Structures/Employee Advances/Payroll Runs/Payslip PDFs & Tally Salary Vouchers), CRM, Free CAD Design/Technical-Only BOQ/Quotations, Projects, Procurement (RFQ/Price Inquiries/Split PO/GRN/RTV), Store Warehouse Inventory (`MAIN`/`IN_TRANSIT`/`SITE`, SRR/MIR/DC/POD), Site Execution, Quality/Handover, Commercial Finance/Tally Bridge, AMC Contracts/Visits/Tickets, Generic Excel Data Exchange (Runs 1–3 + `hr-employees`, `hr-attendance-punches`, `hr-attendance-muster`, `hr-leave-balances`, `hr-leave-register`, `hr-salary-structures`, `hr-payroll-register`), Workstreams A/B/C Hardening, Administrator Compensating Controls, and Per-Silo Schema-Version Guard.

Consult `memory.md`, `docs/modules/`, and live code for authoritative state (`docs/p0-permission-matrix.md` and `docs/p0-erd.md` are auto-generated from live code via `npm run docs:generate`; older static `docs/p0-*.md` notes reflect pre-implementation planning baselines).

## Read the right context

At the start of a new task/phase, read the relevant canonical documents and inspect the live code once; do not reread unrelated sections before every edit.

| File | Authority / when to consult |
| --- | --- |
| `memory.md` | Concise current status, active decisions, open rollout items, next action (`< 8 KB`) |
| `prd.md` | Current-truth product scope, user journeys, behavior and acceptance criteria |
| `rules.md` | Core business invariants (`B-01`–`B-37`) and engineering rules (`docs/modules/` for details) |
| `phase.md` | Phase & hardening milestone ledger, deliverables and handoff discipline |
| `architechture.md` | Modular monolith boundaries, API endpoints, persistence model, workers and deployment |
| `design.md` | Navigation, components, responsive behavior and exact theme (`b2pkVETXH`) |

Preserve the exact spelling `architechture.md`. Latest confirmed user decisions override older blueprint notes. Never fabricate company tax/legal details or unverified provider credentials.

## Work and phase boundaries

- Inspect Git status, package manifests/lockfiles, scripts and directory rules before edits; preserve unrelated/uncommitted work.
- Core P1–P10 modules, Data Exchange Runs 1–3, and Hardening/Governance tracks are implemented; execute requested changes vertically through verified tests rather than mocking or scaffolding stubs.
- Do not widen scope into external messages, production data resets, deployment, publishing, or Git commits unless explicitly authorized by the task.

## Business rules that must survive every change

1. **Multi-Company Single-Repo Silos:** One shared codebase/`main` serves isolated deployments (`fire_relief`, `kanha_fire_safety`) with separate `.env`, PostgreSQL DBs, PM2 API+worker pairs, absolute `UPLOAD_ROOT` (bound via `.root-id`), domains, and cookie names. Company wiring lives only in `server/src/config/profiles/` and print layouts in `server/src/infrastructure/documents/templates/registry.ts`. Branch membership alone never exposes all branch projects.
2. **Identity, Revocation & Admin Compensating Controls:** Accounts are admin-created with 6–8 character passwords (`scrypt`), password reset tokens, workload handover checks on leave/offboarding, and immediate `access_version` + `auth_sessions` revocation on disable/role/email changes. `system_admin` holds company-wide permissions and audited overrides, constrained by unconditional append-only `audit_events` DB triggers (SQLSTATE `55000`; production DB role must not be superuser/table owner), real-time alerts (`security.admin_override_alert` in-app + `platform.admin_override_alert` outbox email + `SECURITY_ALERT_EMAIL` / `security.admin_override_unmonitored` fallback), monthly IST reports (`monthly-admin-override-report` -> `/api/v1/admin/audit-logs/override-report`), and dual-approval countersignature (`409 DUAL_APPROVAL_REQUIRED`).
3. **Anti-Self-Approval & Dual-Approval Gating:** Non-administrators are strictly blocked from self-approval (including via delegation); missing eligible approvers fail clearly. Administrator self-approvals at or above `company_commercial_settings.admin_override_dual_approval_threshold` (default `500000.00` INR across Quotations, PO revisions, Invoices, Credit Notes, Vendor Bills, Receipts, RTV settlements, AMC activations) and sensitive admin identity actions (self `replaceUserRoles`, disabling another active `system_admin`) require a different active company-scoped `management` or `system_admin` countersignature (`admin_override_countersigns`).
4. **CRM, Opportunity Uploads & Free Design:** Leads support multi-select ordered services (`lead_service_categories`, syncing primary `leads.service_category_id` and copying through conversion). Raw Lead file uploads remain disabled (`409 LEAD_ATTACHMENTS_DISABLED`); initial files upload during Lead -> Opportunity conversion or on Opportunities (PDF/images `20 MiB`; `.dwg`/`.dxf` reference CAD `100 MiB` downloaded strictly as `attachment`) and are readable by assigned Design Heads and Engineers. Lead confirmation authorizes free CAD design; Design Heads may self-assign as the Design Engineer (`selfAssigned: true`, while non-admin anti-self-approval `B-09` routes self-submitted revisions and technical-only BOQs to another `engineering.design.review` user); survey is optional. Leave handover, design abandonment, Lead Lost/On-hold/Resume, and Quotation Decline stay transactionally synced.
5. **Accepted-Quotation Project-Start Gate & Technical BOQ Templates:** A project starts (`POST /api/v1/projects/from-design/:jobId`) ONLY when both a customer-approved CAD design revision AND a formally **Accepted** quotation revision exist (`409 Conflict` otherwise), binding both immutable baselines. Technical-only BOQ templates (`boq_templates` / `boq_template_items`, edited via the full-page BOQ Template Builder with sections, ordering, `default_quantity`, notes, and draft cloning) stay free of commercial pricing (`B-25`); purchase/sales quotation prep supports editable master defaults (`is_rate_overridden`, `bulk-markup`), 7-day default validity, and customer PDF cost redaction (`boq-reference-v6-customer`).
6. **Full BOQ & Separate Cash/Non-Cash Tracking:** Preserve full technical BOQ physical scope. Commercial value and post-acceptance 100%-reconciled cash/non-cash payment plans stay separate; record actual receipts without hidden ledgers.
7. **Sourcing & Advisory Technical Reviews:** Compare `>= 2` valid vendor offers by default (fewer requires a recorded purchase-manager exception). Lowest price is optional with a reason. Per `B-11` / `B-26`, technical substitution reviews are optional/advisory and do not block supplier selection or PO generation, while purchasing still cannot silently alter approved BOQ specs or quantities.
8. **Store Inventory (`MAIN` Thresholds) & Procurement Deliveries:** Store (`MAIN`, `IN_TRANSIT`, `SITE`, reservations, adjustments, `SRR`/`MIR`/`DC`/photo-`POD`/discrepancies/`RTN`) and Procurement (PO revisions/short-close/GRN inspections/RTV returns) remain distinct workflows. Never count outbound `IN_TRANSIT`, `SITE`, or open PO quantities in `evaluateLowStockThresholds` (`Effective = MainFree = MainOnHand - MainReserved` on `MAIN` only).
9. **Immutability:** Submitted/issued revisions and historical PDF bytes are immutable; corrections use new revisions, amendments, or reversals. Customer POs and vendor POs are separate records.
10. **Handover & Daily Reports:** Statutory Clearance Certificate, Fire NOC, and Completion documents are mandatory accepted handover evidence (no default waivers). Daily reports are not mandatory every calendar day.
11. **Tally & Silo Schema Guard:** Tally remains external accounting ledger during pilot (`finance.export.execute`). API and worker refuse startup whenever Drizzle migrations are pending (`assertSchemaUpToDate`, exposed on `GET /api/v1/health`).
12. **HR Phases 1–4 (`hr` Module & `hr-*` Data Exchange):** `hr_employees` keeps `user_id` nullable for non-login field staff, preserves independent `employee_code`/`full_name` with mismatch warnings, surfaces `"Exited — ERP active"` warnings instead of auto-disabling ERP logins, enforces non-reuse of `biometric_user_id` across all employees including exited, separates `hr_manager` from `hr.employee.bank.verify`, `hr.attendance.unlock`, `hr.payroll.approve`, `hr.advance.approve`, `hr.payroll.mark_paid`, `hr.payroll.payout.export`, and `hr.payroll.tally.export` (plus non-admin `mark-paid` SoD excluding preparer/submitter/approver and anti-self-verification/entry/override/approval/balance-adjustment/salary-edit), masks PAN/bank PII everywhere outside audited NEFT payout export (with live bank check at NEFT export and cross-person payslip PAN masking + `hr.payslip.downloaded` audit), redacts free-text leave `reason` from general `hr.leave.read` and restricts medical `hr_leave` attachments strictly to self / `hr.leave.manage` / `system_admin`, routes ERP leave availability checks through `effectiveLeave.ts` without cron overwrites, enforces sorted Global Lock Ordering across attendance month advisory locks -> payroll runs / balances -> leave requests / advances, validates locked attendance + unresolved `missed_punch` holds + paid-period immutability (ESIC 6-month lock-in on `hr_employees`) + 1st-of-month `regular`-only salary runs + Code on Wages 50% warning + configurable EPF/ESIC (`ROUND_CEILING`)/PT slabs/Tally ledger mapping (`tally_ledger_mapping_jsonb`)/`ADVANCE_BALANCE_CHANGED` approval re-validation/final-month advance settlement (`net_pay >= 0.00`, negative `net_before_advance` blocking submit), enforces audited open-advance exit acknowledgment (`409 OPEN_EMPLOYEE_ADVANCES_REQUIRE_ACKNOWLEDGMENT` -> `acknowledgeOpenAdvances: true`) and blocks attendance unlock when non-cancelled payroll exists (`409 PAYROLL_RUN_EXISTS_FOR_MONTH`), audits all salary/payroll exports, and stores private `hr_kyc`/`hr_leave`/`hr_payslips`/EXIF-preserved `hr_attendance` files with `ON DELETE RESTRICT` and no biometric device/ADMS tables.

## Engineering defaults

Use React 19/Vite/TypeScript client and Express 5/TypeScript/ESM modular backend with PostgreSQL/`pg`/Drizzle (`api` and `worker` sharing domain services). Use TanStack Query v5 `queryOptions` + Axios (`AbortSignal`), Jotai for local UI preferences, React Hook Form + Zod for dirty forms, and URL search params for filters.

Services own scope, transitions, dual-approval, and atomic `db.transaction(tx)` boundaries; repositories accept `DatabaseExecutor`. Validate request/env/job payloads with Zod and use `decimal.js` string DTOs for all currency/quantity values. Enforce auth, CSRF (`apiCsrfGuard` + route `requireCsrf`), `originGuard`, module gates, scope/field redaction, private `.staging/` disk uploads (`multer.memoryStorage()` forbidden), `neutralizeSpreadsheetCell` on exports, `Asia/Kolkata` business dates, atomic `document_counters`, and external network/PDF work outside DB locks.

## UI

Preserve `design.md` tokens, Radix base (`b2pkVETXH`), and repository-owned shadcn primitives in `client/src/components/ui`. Use `ServerDataTable`/`ListToolbar` for directories, `Sheet` for complex filters/forms, Sonner for transient feedback, and `Alert` for persistent actionable errors. Support desktop/mobile, light/dark/system themes, and clear sensitive queries on identity change.

## Verification and handoff

Use the verified workspace scripts declared in root `package.json`, `server/package.json`, and `client/package.json`:
- `npm run docs:generate` / `npm run docs:check`
- `npm run db:check --workspace @fire-safety/server` / `npm run db:migrate --workspace @fire-safety/server`
- `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:client`, `npm run test:integration`, `npm run test:all`, `npm run test:e2e`, and `npm run build`

Target authorization/scope parity, session revocation, non-admin self-approval locks, accepted-quotation-gated project start, `audit_events` immutability, admin dual-approval countersignature, exact revisions, duplicate/concurrent receipts, and schema-version guard behavior against isolated `*_test` PostgreSQL databases.

After completed work: append chronological deliverables and verification outputs to `docs/changelog/YYYY-MM.md`, keep root `memory.md` strictly **`< 8 KB` (`<= 8,192` bytes)** with current state, active decisions, open items, and next action, and run `npm run docs:check`.
