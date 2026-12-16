# Fire Safety — Architecture

Current System Architecture · Modular Monolith with Isolated Multi-Company Silo Deployments

> Physical schema reference and ERD: auto-generated [docs/p0-erd.md](docs/p0-erd.md). Permission & role catalog: auto-generated [docs/p0-permission-matrix.md](docs/p0-permission-matrix.md). Deep-dive domain/ops rules live under `docs/modules/`.

## 1. Architecture Decision

`fire-safety` is an implemented modular monolith serving isolated single-company silo deployments (`fire_relief`, `kanha_fire_safety`) from one shared codebase/`main` branch (`B-35`). Each deployment runs a React SPA, one Express REST API, one PostgreSQL database, isolated private file storage (`UPLOAD_ROOT` bound via `.root-id`), and one supervised background worker from the same backend codebase. Branch and project assignments control authorization scope within a company silo rather than cross-tenant sharing.

```mermaid
flowchart TD
  Web["React 19 SPA"] --> Edge["Nginx HTTPS Edge"]
  Edge --> API["Express 5 API (+ Chromium PDF)"]
  API --> DB["PostgreSQL (Drizzle + Triggers)"]
  API --> Files["Private Storage (UPLOAD_ROOT)"]
  Worker["Backend Worker (Outbox + Crons)"] --> DB
  Worker --> Files
  Worker --> Providers["SMTP / MSG91 Adapters"]
```

API and worker share identical domain services, repositories, Zod validators, and profile rules; external SMTP/MSG91/Puppeteer/disk-move calls execute outside PostgreSQL locks via outbox jobs (`FOR UPDATE SKIP LOCKED` leases) and scheduled advisory-locked jobs (`withJobLock`).

## 2. Technology Stack

- **Frontend:** React 19, Vite, strict TypeScript (`tsc -b`), React Router v7, TanStack Query v5 (`queryOptions` factories with `AbortSignal`), Axios (`apiClient`), Jotai (local UI preferences only), React Hook Form + Zod resolver, Tailwind CSS v4, Radix-backed repository-local shadcn primitives (`client/src/components/ui`), Lucide icons, Framer Motion, Sonner, `cmdk`.
- **Backend Runtime & Security:** Node >= 24, Express 5, TypeScript ESM (`tsc --noEmit`), Zod, `decimal.js`, `scrypt` password hashing (`server/src/core/security/password.ts`, `N=32768`, `r=8`, `p=1`, `timingSafeEqual`; legacy password hashes remain verifiable on login), revocable database sessions (`auth_sessions`), `helmet`, `cors`, `cookie-parser`, `express-rate-limit`, `originGuard`, and global + route-level double-submit `requireCsrf`.
- **Persistence, Docs & Jobs:** PostgreSQL (`pg`), Drizzle ORM + `drizzle-kit`, Multer disk staging (`<UPLOAD_ROOT>/.staging/`), Puppeteer isolated Chromium contexts (`pdfBrowser.ts`), ExcelJS streaming/validation, Nodemailer (`disabled`/`local-file`/`smtp`), MSG91 WhatsApp adapter + DLR webhooks.
- **Quality Tooling:** `oxlint`, Vitest (server unit, server PostgreSQL integration under `vitest.integration.config.ts`, client API tests), Supertest, and Playwright E2E (`client/e2e/`).

## 3. Repository Layout

```text
fire-safety/
  AGENTS.md, memory.md, rules.md, prd.md, phase.md, architechture.md, design.md
  client/
    src/app/                   routes, bootstrap, layout, ModuleRoute guards
    src/api/                   Axios client, CSRF bootstrap, typed queryOptions factories
    src/features/              identity, admin, hr, crm, masters, engineering, projects, procurement, inventory, execution, quality, finance, amc, platform
    src/components/ui/         Radix-backed shadcn primitives
    src/components/shared/     ServerDataTable, ListToolbar, DataExchangeToolbar, ImportDataDialog, UploadDropzone
    tests/ & e2e/              Vitest API tests & Playwright E2E specs
  server/
    src/config/                validated env.ts & company profiles (fire_relief, kanha_fire_safety)
    src/core/                  AppError, moduleGate, originGuard, requestContext, permissions, scrypt, normalize
    src/infrastructure/        db, schema/, schemaVersion.ts, storage/, documents/, mail/, jobs/, notifications/
    src/modules/               auth, admin, hr, crm, masters, engineering, projects, procurement, inventory, execution, quality, finance, amc, data-exchange, notifications, platform, health
    src/scripts/               bootstrapAdmin.ts, seedDemo.ts, resetDemo.ts, generateDocs.ts
    src/test-helpers/          cleanupAuditEvents.ts
    drizzle/                   reviewed migrations (0001..0053_hr_phase4_hardening)
  docs/
    changelog/                 2026-10.md, 2026-11.md, 2026-12.md
    modules/                   multi-company.md, hr.md, data-exchange.md, storage-workers.md, inventory-procurement.md, security-admin.md
    p0-permission-matrix.md    auto-generated from permissions.ts
    p0-erd.md                  auto-generated from Drizzle schemas
  deploy/                      clients.json schema, ecosystem.config.cjs, Nginx template, migrate-all.sh, deploy-client.sh
```

Within each domain module (`*.routes.ts`, `*.schemas.ts`, `*.service.ts`, `*.repository.ts`), routes apply auth/CSRF/permission middleware, services enforce scope, transitions, dual-approval, and atomic `db.transaction(tx)` orchestration, and repositories execute Drizzle SQL accepting `DatabaseExecutor`.

## 4. Domain Modules & Boundaries

| Module | Implemented Scope & Ownership |
| --- | --- |
| **Auth & Admin** | Revocable sessions, password reset tokens, custom/system roles, user leave handover (`task_reassignment_logs`), workload offboarding cascade, branches, holidays, audit viewer, override reports, jobs console, commercial settings & logo. |
| **HR (Phases 1–4)** | Nullable-`user_id` profiles (`hr_employees`), shifts (`GEN-DAY`), private `hr_kyc` vault, EXIF field/biometric attendance, `ATREG-*` regularizations, month lock/unlock, leave policies/balances/requests (`LRQ-*`) & atomic workload handover, configurable statutory rules & PT slabs, 1st-of-month salary structures, advances (`ADV-*`), regular monthly payroll runs (`PAY-*`), verified-bank NEFT & balanced Tally salary vouchers, cached Puppeteer payslips (`hr-payslip-v1`). |
| **CRM & Masters** | Customers (duplicate merge), contacts/addresses/sites, multi-service leads (`lead_service_categories`, `409 LEAD_ATTACHMENTS_DISABLED`), Lead -> Opportunity conversion & attachments (incl. `100 MiB` `.dwg`/`.dxf` CAD reference files + `20 MiB` PDF/images), activities, recurring reminders, vendors (verified banks, WhatsApp onboarding), units, categories, item families/brands/offerings & rate versions. |
| **Engineering & BOQ** | Assignment-scoped CAD revisions (multiple DWG/DXF + PDFs) with Design Head self-assignment + peer `engineering.design.review` non-admin routing, 2-day submission clocks, optional surveys, searchable full-page BOQ Template Builder (`code`, `lead_purpose_id`, sections, `default_quantity`, notes, cloning), Technical-Only BOQs (`draft -> design_head_review -> approved`, zero pricing), editable master-default Quotations (`is_rate_overridden`, `bulk-markup`, redacted customer PDF `boq-reference-v6-customer`, post-acceptance cash/non-cash plans). |
| **Projects & Procurement** | Idempotent projects gated by customer-approved CAD AND **Accepted** quotation (`409` otherwise), Accepted-quotation/SRR requisitions with Store availability preview, `PRI-*` price inquiries, RFQs, comparisons (`>= 2` offers default), split awards, PO revisions/short-close/Email+MSG91+WhatsApp dispatch, GRNs (overdelivery approval), RTV returns & Challans. |
| **Store Inventory** | Brand/make-exact `MAIN`, `IN_TRANSIT`, `SITE` balances/ledgers, `MAIN`-only Min/Max alerts, `SRR` -> Purchase, Purchase `MIR` -> `DC-YYYY-XXXXX` PDF -> mandatory photo `POD` -> discrepancies, `RTN` site returns, `/procurement/fulfillment`. |
| **Execution & Quality** | Milestones, dependent tasks, optional DPRs (atomic `SITE` deduction/reversal), delay cascading, approved scope variations (+ material plans), petty expenses, inspection checklists, protocol test reports, failure-linked punch retests, mandatory Clearance + Fire NOC + Completion handover, closure readiness checks. |
| **Finance & AMC** | Milestones/AMC -> Invoices (`FS-INV-*`), credit notes (`FS-CN-*`), cash/non-cash receipts (`FS-RCP-*`), 3-way PO/GRN vendor bills (`FS-VB-*`) & payments, Project P&L, Tally export (`xlsx`/`csv`/`tally_xml`), AMC contracts (`AMC-*`), assets, PM PDFs, breakdown tickets, spares. |
| **Platform & Data Exchange** | Scoped `Cmd+K` search, `/approvals` inbox + dual-approval countersigns, `Asia/Kolkata` business-day escalations, generic `.xlsx` Data Exchange (`items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`, `hr-employees`, `hr-attendance-punches`, `hr-attendance-muster`, `hr-leave-balances`, `hr-leave-register`, `hr-salary-structures`, `hr-payroll-register`), staging cleanup/quarantine, delivery webhooks, immutable audit/alerts, schema guard. |

## 5. Persistence & Relational Model

The authoritative table catalog, column SQL types, foreign keys, and check constraints across all PostgreSQL tables are auto-generated directly from `server/src/infrastructure/database/schema/` in [docs/p0-erd.md](docs/p0-erd.md). Key domain and cross-cutting tables include:
- **Core, Security & Governance:** `companies`, `branches`, `company_holidays`, `users`, `auth_sessions`, `password_reset_tokens`, `task_reassignment_logs`, `roles`, `permissions`, `role_permissions`, `user_role_assignments`, `scoped_grants`, `document_counters`, `audit_events` (append-only DB triggers `prevent_audit_events_mutation()`), `idempotency_records`, `outbox_jobs`, `notifications`, `notification_deliveries`, `company_commercial_settings`, `approval_escalation_logs`, and `admin_override_countersigns`.
- **HR Phases 1–4:** `hr_departments`, `hr_designations`, `hr_shifts`, `hr_employees` (with `esic_covered_until_period_end`), `hr_employee_documents`, `hr_attendance_regularizations`, `hr_attendance_punches`, `hr_daily_attendance`, `hr_attendance_month_locks`, `hr_leave_types`, `hr_employee_leave_balances`, `hr_leave_requests`, `hr_leave_request_days`, `hr_leave_balance_ledger`, `hr_statutory_configs` (with `tally_ledger_mapping_jsonb`), `hr_pt_slabs`, `hr_salary_structures`, `hr_employee_advances`, `hr_advance_ledger`, `hr_payroll_runs` (`run_type = 'regular'`), `hr_payroll_lines` (employee/statutory display snapshots, `eps_wages`, `edli_wages`, `net_before_advance`), and `hr_payroll_line_adjustments`.
- **CRM & Masters:** `service_categories`, `customers`, `customer_contacts`, `customer_addresses`, `customer_members`, `sites`, `leads`, `lead_service_categories`, `lead_members`, `crm_activities`, `reminder_rules`, `reminder_occurrences`, `opportunities`, `opportunity_members`, `opportunity_attachments`, `vendors`, `vendor_contacts`, `vendor_addresses`, `vendor_bank_accounts` (verification fields `0045`), `vendor_documents`, `vendor_price_lists`, `vendor_onboarding_invitations`, `units`, `item_categories`, `brands`, `item_families`, `item_family_specifications`, `items`, `item_brands`, `item_brand_offerings`, `item_rate_versions`.
- **Engineering & Projects:** `design_jobs`, `design_package_revisions`, `design_revision_files`, `design_review_actions`, `design_customer_decisions`, `survey_revisions`, `survey_revision_files`, `boq_templates`, `boq_template_items`, `boq_revisions`, `boq_lines`, `boq_review_actions`, `quotations`, `quotation_revisions`, `quotation_lines`, `quotation_revision_contributors`, `quotation_review_actions`, `quotation_customer_decisions`, `quotation_issue_documents`, `projects`, `project_members`, `project_design_baselines`, and `project_commercial_baselines`.
- **Procurement, Inventory, Execution, Quality, Finance & AMC:** Complete table structures across `procurement_*`, `vendor_price_inquiry*`, `purchase_order*`, `goods_receipt*`, `supplier_return*`, `warehouses`, `stock_*`, `store_replenishment_requests`, `material_issue_request*`, `delivery_challan*`, `discrepancy_*`, `site_return*`, `project_*`, `daily_*`, `quality_*`, `invoice*`, `credit_notes`, `receipt*`, `vendor_bill*`, `vendor_payments`, `accounting_export_runs`, and `amc_*` are documented in [docs/p0-erd.md](docs/p0-erd.md).

Timestamps are timezone-aware UTC; business dates and escalation clocks operate in `Asia/Kolkata` (`getBusinessDayString`, configurable `workWeekDays`); monetary/quantity fields use `numeric(18, 2)` / `numeric(18, 4)` + `decimal.js` string DTOs; mutable aggregates use `row_version` optimistic locks and atomic PostgreSQL `document_counters`.

## 6. Transactions, Concurrency & Dual-Approval

- **Project Creation (`POST /projects/from-design/:jobId`):** Executes inside `db.transaction(tx)` verifying both customer-approved design baseline and **Accepted** quotation baseline (`409` otherwise), opportunity uniqueness (`1` project per opportunity), member assignments, audit, and idempotency keys.
- **High-Value & Identity Dual-Approval (`assertAdminDualApprovalInTx`):** When a `system_admin` performs a self-approval override at or above `company_commercial_settings.admin_override_dual_approval_threshold` (default `500000.00` INR; Quotations, PO revisions, Invoices, Credit Notes, Vendor Bills, Receipts, RTV settlements, AMC activations, HR Payroll Runs, HR Employee Advances) or executes a sensitive admin identity mutation (self `replaceUserRoles`, disabling another active `system_admin`), the check validates a canonical SHA-256 `payloadHash` match against an approved `admin_override_countersigns` row. If none is approved, a `pending` 7-day request is persisted in an isolated transaction (so rollback of the blocked outer transaction never loses it) and HTTP `409 DUAL_APPROVAL_REQUIRED` is returned with `{ countersignId, threshold, amount }`.
- **HR Global Lock Ordering (`acquireAttendanceMonthLocks`):** Shared lock helper hashes `hashtext('hr-attendance-month:' || companyId || ':' || yyyyMm)` across sorted ascending `YYYY-MM` keys with no shared-to-exclusive upgrades (`approve`/`revoke`/`payroll` acquire `exclusive`; `submit`/`cancel`/`reject` acquire `shared`), then acquires `hr_payroll_runs` / `hr_employee_leave_balances` -> `hr_leave_requests` / `hr_employee_advances` `FOR UPDATE` sorted asc by ID.
- **Atomic Postings & Side Effects:** Stock ledger postings, GRN inspections, and invoice/receipt allocations acquire sorted `FOR UPDATE` row locks, keeping Puppeteer PDF renders, disk I/O, and SMTP/MSG91 sends outside DB locks.

## 7. Key API Endpoints (`/api/v1`)

| Method / Path | Purpose |
| --- | --- |
| `GET /health`, `/health/live`, `/health/ready` | Silo health + `schemaVersion` (`200 ok` / `503 degraded`), liveness, readiness |
| `GET /platform/bootstrap` | Public/session branding, theme key, `csrfCookieName`, `enabledModules`, `workWeekDays` |
| `GET /uploads/policy` | Sanitized client upload limits, MIME/extension allowlists, and `avMode` |
| `POST /auth/login`, `/auth/logout`, `/auth/refresh`, `/auth/password-reset/*`, `GET /auth/me` | `scrypt` authentication, session rotation/revocation, reset tokens, principal permissions |
| `GET /admin/audit-logs`, `GET /admin/audit-logs/override-report`, `PUT/GET /admin/company-settings`, `PUT /admin/users/:id/roles`, `POST /admin/users/:id/disable` | Scoped audit trail, JSON/CSV/XLSX monthly override reports (management/admin only), threshold config, dual-gated identity actions |
| `GET/POST /approvals/pending`, `GET /approvals/dual-approvals`, `POST /approvals/dual-approvals/:id/approve`, `/reject` | Unified approvals inbox + second-approver countersignature (`requireCsrf`, `countersigner <> initiator`) |
| `POST /webhooks/messaging/:provider`, `/:token` | Constant-time token-in-URL/header DLR webhooks updating `notification_deliveries` & `purchase_order_dispatches` |
| `GET/POST/PATCH /crm/leads(/id)`, `/activities`, `/reminders`, `/authorize-design`; `GET /crm/leads/:id/attachments` | Multi-service leads (`lead_service_categories`), scoped CRM timeline, reminders, free-design handoff; raw Lead `POST` disabled (`409 LEAD_ATTACHMENTS_DISABLED`; new uploads go to Opportunities) |
| `GET/POST /crm/opportunities/:id/attachments(/attachmentId/download)`, `/convert`; `POST /crm/customers/merge` | Opportunity attachments (PDF/images `20 MiB`; `.dwg`/`.dxf` CAD `100 MiB` forced-attachment) shared with design roles, unified conversion popup, atomic customer merge |
| `GET /crm/imports/:type/template`, `POST /crm/imports/:type/stage`, `GET/POST /crm/imports/:id(/commit)` | Legacy `open_leads` staging (`customers` returns `410 LEGACY_IMPORT_RETIRED`; `/masters/imports/*` removed) |
| `POST /masters/vendors/:id/bank-accounts/:bankAccountId/verify` | RBAC-gated (`procurement.vendor.manage`) vendor bank verification (`verificationStatus = 'verified'`) |
| `GET/POST/PATCH /engineering/boq-templates(/catalog\|:id/clone\|:id/status)` | Searchable Technical BOQ Template Builder APIs (`sector_id`, `lead_purpose_id`, sections, `default_quantity`, notes, draft clone) |
| `POST /design-jobs/:id/assign-designer`, `/revisions/:revId/submit`, `/review`, `/boqs/:boqId/design-head-review` | Design Head assignment (incl. self-assign with peer `B-09` review), CAD package submission/customer decision & Technical-Only BOQ |
| `POST /quotation-revisions/:id/submit`, `/issue`, `/accept`; `PATCH /quotations/:id/bulk-markup` | Quotation approval/issue/acceptance, editable master defaults, and bulk markup |
| `POST /projects/from-design/:jobId`; `GET /projects/:id/documents-tree` | Idempotent project start (requires approved design + **Accepted** quotation) & hierarchical documents tree |
| `GET/POST /procurement/requisitions(/options)`, `/rfq`, `/offers`, `/select`, `POST /purchase-orders/:poId/approve`, `/dispatch-vendor`, `/short-close`, `/goods-receipts`, `/supplier-returns/:rtvId/settle-credit` | Accepted-quote/SRR requisitions, comparisons, split awards, PO lifecycle, GRNs, and RTVs |
| `GET/POST /inventory/stock`, `/thresholds`, `/mir`, `/delivery-challans/:id/pod`, `/discrepancies/:id/resolve`, `/site-returns` | Warehouse/site balances, Min/Max alerts, MIR/DC/POD, discrepancy resolution, site returns |
| `GET/POST /hr/*` | HR Phases 1–4 module (`requireEnabledModule('hr')`): profiles/KYC, attendance punches/regularizations/locks, leaves/balances/handover, statutory/salary/advances/payroll/payslips/NEFT/Tally |
| `GET/POST /execution/*`, `/quality/*`, `/finance/*`, `/amc/*` | Milestones/DPR/delays/variations, quality/retests/handover/closure, invoices/receipts/bills/Tally, AMCs |
| `GET/POST /data-exchange/:module/template`, `/export`, `/import?dryRun=`, `/import/error-report` | Generic `.xlsx` Data Exchange across `items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`, and `hr-*` (`hr-employees`, `hr-attendance-punches`, `hr-attendance-muster`, `hr-leave-balances`, `hr-leave-register`, `hr-salary-structures`, `hr-payroll-register`) |
| `GET /search`, `GET /dashboard/summary`, `GET /notifications` | Scoped `Cmd+K` search, P6–P10 KPIs, and recipient-scoped notifications |

Collections enforce allowlisted sorting, bounded pagination, and identical scope predicates on totals and rows.

## 8. Sessions, Files, Uploads & Data Exchange Controls

- **Auth, CSRF & Anti-Abuse:** `HttpOnly` revocable cookies (`SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`), `Sec-Fetch-Site: cross-site` blocking (`originGuard`), global `apiCsrfGuard` + route-level `requireCsrf` (enforced by `app.routeAudit.test.ts`), IP rate limits on auth and public tokens (`vendor-onboarding`, `vendor-price`), and DLR path-token redaction in pino logs.
- **Upload & Quarantine Pipeline ([docs/modules/storage-workers.md](docs/modules/storage-workers.md)):** `multer.memoryStorage()` is forbidden. Multipart files stream to `<UPLOAD_ROOT>/.staging/` only after auth, CSRF, module gate, permission, pre-Multer scope/state checks, concurrency (`429`), daily quota (`429`), and `statfs` (`507`) guards; post-upload inspection validates magic bytes, rejects active PDF scripts/embedded files (`415`), validates ZIP bounds (`415`), checks CAD headers & `UPLOAD_AV_MODE`, deduplicates streaming SHA-256 (`409 DUPLICATE_UPLOAD`), promotes atomically to `<entity_slug>/<subfolder>/<uuid>.<ext>`, and streams via `sendPrivateFile` (`nosniff`, `no-store`, sandbox CSP). Both API and worker check `.staging` same-FS rename and `.root-id` `COMPANY_PROFILE_KEY` binding; cleanup uses `fileStorageRegistry.ts` completeness, `mtime`+`ctime` age checks, `.trash/<yyyy-mm-dd>/` quarantine (`FILE_CLEANUP_MODE` default `dry_run`), and 5% / `FILE_CLEANUP_MAX_PER_RUN` safety brakes.
- **Excel Data Exchange ([docs/modules/data-exchange.md](docs/modules/data-exchange.md)):** Caps uploads at `5 MiB` / `500` rows / `25 MiB` ZIP (`PK` magic bytes), rejects formula cells and numeric-in-text-column values, normalizes Excel serial dates in UTC, uses `Asia/Kolkata` (`getBusinessDayString`) dates/stamps, registers `<dataValidation>` once per column range (`3..502`) with live `_Lookups` examples and `lookupHintKey` hints for multi-value `employees.roleCodes`, omits restricted pricing and `vendors` bank/UPI columns without `procurement.vendor.manage` / `finance.vendor_bill.read`, enforces ledger-derived `opening-stock` exports (`MAIN` `opening_balance` + `OPN-ADJ:`), and neutralizes formula injection (`^[=+\-@\t\r]`) on all exported cells and error reports via `neutralizeSpreadsheetCell`.

## 9. Background Jobs & Notification Providers

`server/src/worker.ts` runs one polling outbox consumer (`FOR UPDATE SKIP LOCKED`, 120s leases, `extendOutboxJobLease`, exponential backoff, `PermanentJobError`) plus cluster-wide advisory-locked (`withJobLock`) scheduled scans:
- **Outbox Handlers (`outboxWorker.ts`):** `crm.reminder_due` (materializes next occurrence transactionally prior to email), `engineering.design_deadline`, `inventory.low_stock_alert` (`MAIN`-only thresholds), `quality.noc_expiry_alert`, `platform.approval_digest_email`, `platform.admin_override_alert` (real-time override email alerts), `platform.monthly_override_report` (monthly IST governance summary, sent even on `0` overrides), `hr.payslip.generate_batch` (pre-renders SHA-256-cached `hr-payslip-v1` PDFs under `hr_payslips`), `amc.billing_due`, `amc.expiry_alert`, `amc.refill_due_alert`, and `identity.password_reset_requested`.
- **Scheduled Jobs:** `noc-expiry-alerts` (6h), `amc-daily-alerts` (08:00 IST), `approval-escalations` (1h; shared `countBusinessDaysBetween` + atomic `cycle_key` deduplication, `platform.escalation.no_valid_supervisor` daily alert), `staging-file-cleanup` (02:00 IST), and `monthly-admin-override-report` (07:00 IST, once per completed IST month via `monthly_override_report:${companyId}:${YYYY-MM}`).
- **Admin Override Audit Events & Webhooks:** Every `administratorOverride: true` write in `recordAuditEvent()` emits in-app `security.admin_override_alert` notifications, enqueues `platform.admin_override_alert` (falling back to `SECURITY_ALERT_EMAIL`), or records `security.admin_override_unmonitored` if zero non-actor management/supervisor recipients exist. Inbound DLR callbacks on `/api/v1/webhooks/messaging/:provider` update `notification_deliveries` and `purchase_order_dispatches` transactionally without status regressions.

## 10. Deployment, Env Vars & Silo Schema Guard

- **Multi-Client Silo Operations:** `deploy/clients.json`, `ecosystem.config.cjs` (`api-<clientKey>`, `worker-<clientKey>`), `deploy/nginx/client-site.conf.template` (HTTPS + rate-limited webhook location + commented IP allow-list awaiting confirmed MSG91 static CIDRs), AlmaLinux SELinux settings (`deploy/README.md`). Production `DATABASE_URL` runtime roles must **not** be PostgreSQL `SUPERUSER` or own `audit_events` so trigger protection cannot be bypassed.
- **Boot Schema Guard & Health Contract:** Both `server.ts` and `worker.ts` run `assertSchemaUpToDate()` (`server/src/infrastructure/database/schemaVersion.ts`), comparing applied SHA-256 hashes (LF/CRLF-normalized) in `drizzle.__drizzle_migrations` against `server/drizzle/meta/_journal.json` (head `0053_hr_phase4_hardening`) and refusing boot on pending migrations. `GET /api/v1/health` exposes `{ status: "ok", schemaVersion, expectedVersion, appliedMigrations, pendingMigrationCount }` (`200`) or `503 degraded`. `deploy/scripts/migrate-all.sh` verifies schema parity post-migration, and `deploy/scripts/deploy-client.sh` polls `/api/v1/health` for matching `schemaVersion`.
- **Validated Env Variables (`server/src/config/env.ts`):**
  - Core/HTTP/Silo: `NODE_ENV`, `PORT`, `APP_ORIGIN`, `COMPANY_PROFILE_KEY`, `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, `COOKIE_DOMAIN`, `DATABASE_URL`, `BUSINESS_TIMEZONE`, `LOG_LEVEL`, `TRUST_PROXY_HOPS`.
  - Storage/Cleanup/Upload Limits: `UPLOAD_ROOT`, `FILE_CLEANUP_MODE`, `FILE_CLEANUP_NESTED_MODE`, `FILE_CLEANUP_MAX_PER_RUN`, `FILE_CLEANUP_STAGING_HOURS`, `FILE_CLEANUP_ORPHAN_DAYS`, `FILE_CLEANUP_TRASH_DAYS`, `UPLOAD_AV_MODE`, `UPLOAD_MIN_FREE_BYTES`, `UPLOAD_USER_DAILY_QUOTA_FILES`, `UPLOAD_USER_DAILY_QUOTA_BYTES`, `UPLOAD_USER_MAX_CONCURRENT`.
  - PDF/Sessions/Webhooks: `PUPPETEER_EXECUTABLE_PATH`, `PDF_LOGO_PATH`, `PDF_RENDER_CONCURRENCY`, `PDF_RENDER_TIMEOUT_MS`, `SESSION_TTL_HOURS`, `PASSWORD_RESET_TTL_MINUTES`, `MESSAGING_WEBHOOK_SECRET`, `MESSAGING_WEBHOOK_SECRET_MSG91`, `MESSAGING_WEBHOOK_SECRET_TWILIO`, `MESSAGING_WEBHOOK_SECRET_SMTP`, `MESSAGING_WEBHOOK_SECRET_GENERIC`.
  - Mail/Security/WhatsApp/Bootstrap: `MAIL_DELIVERY_MODE`, `LOCAL_MAILBOX_ROOT`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SECURITY_ALERT_EMAIL`, `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_INTEGRATED_NUMBER`, `MSG91_WHATSAPP_TEMPLATE_NAME`, `BOOTSTRAP_COMPANY_NAME`, `BOOTSTRAP_BRANCH_NAME`, `BOOTSTRAP_ADMIN_NAME`, `BOOTSTRAP_ADMIN_EMAIL`, `BOOTSTRAP_ADMIN_PASSWORD`.

## 11. Implementation & Verification Discipline

- Verified workspace commands: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:client`, `npm run test:integration`, `npm run test:all`, `npm run test:e2e`, `npm run build`, `npm run docs:generate`, `npm run docs:check`, and `npm run db:check --workspace @fire-safety/server`. Never store secrets or client-exposed tokens in Vite env or browser storage.
