# Fire Safety — Decision and Status Memory

## Lean Multi-Company Single-Repo Support (Phases 1–6 Complete) — 2026-12-02

- **Deferred Future Decision:** Declarative workflow / state-machine engine, guard/effect registries, and `allowedActions` remain deferred until a second company requires different approval flows (`fire_relief` and `kanha_fire_safety` currently share identical workflows).
- **Phase 1: Instance Isolation (`server/src/config/env.ts`, `env.test.ts`, `.env.example`, `modules/auth/auth.middleware.ts`, `core/logger/logger.ts`)**:
  - Added `COMPANY_PROFILE_KEY` (`'fire_relief' | 'kanha_fire_safety'`, defaults to `'fire_relief'` outside production, required in `production`), `SESSION_COOKIE_NAME` (default `'fs_session'`), `CSRF_COOKIE_NAME` (default `'fs_csrf'`, enforced distinct from session cookie and validated with `/^[a-zA-Z0-9_-]{3,40}$/`), optional validated `COOKIE_DOMAIN` (host-only when unset), and production enforcement requiring `path.isAbsolute(UPLOAD_ROOT)`.
  - Wired `auth.middleware.ts` (`sessionCookieName`, `csrfCookieName`, `cookieOptions`) and structured Pino logger (`base.companyProfileKey`) to read `env`; documented VPS `PDF_RENDER_CONCURRENCY=1` guidance in `server/.env.example`.
- **Phase 2: Company Profile Registry & Module Gate (`server/src/config/profiles/`, `server/src/core/http/moduleGate.ts`, `server/src/app.ts`)**:
  - Added Zod-validated profiles (`profile.schema.ts`, `sharedPreset.ts`, `fireRelief.profile.ts`, `kanhaFireSafety.profile.ts`, `index.ts`) with boot-time dependency checks across all 10 module keys (`crm`, `masters`, `engineering`, `projects`, `procurement`, `inventory`, `execution`, `quality`, `finance`, `amc`) and zero circular imports from `core/`.
  - Added `requireEnabledModule(moduleKey)` middleware returning `404 MODULE_DISABLED` on disabled feature routers in `server/src/app.ts`, leaving `/api/v1/health`, `/api/v1/auth`, `/api/v1/notifications`, `/api/v1/admin`, and `/api/v1` platform routes ungated.
- **Phase 3: Company Prefix Resolution, Branding Cleanup, PDF Template Registry & Bootstrap (`server/src/infrastructure/documents/`, `server/src/scripts/bootstrapAdmin.ts`)**:
  - Added `documentNumberPrefix.ts` and updated `crm.repository.ts`, `quotation.repository.ts`, `project.repository.ts`, `procurement.repository.ts`, and `finance.repository.ts` to resolve `company_commercial_settings.document_number_prefix` in-transaction with `activeCompanyProfile.defaults.defaultDocumentPrefix` fallback (`FS` / `KFS`) while leaving bare operational codes (`PO`, `GRN`, `RTV`, `AMC`, `DC`, `MIR`, `SRR`, `DPR`, `INS`, `TR`, `PCH`, `EXP-TALLY`, `PRI`, auto-MIR `REQ`) unprefixed.
  - Added `server/src/infrastructure/documents/templates/registry.ts` (`getPdfTemplates`) and routed BOQ, Quotation, PO, RTV, Delivery Challan, Invoice, Credit Note, and AMC Report PDF generation through `activeCompanyProfile.templates.*`.
  - Replaced hardcoded `"Fire Safety"` branding fallbacks across services/templates/workers and updated `bootstrapAdmin.ts` to seed `company_commercial_settings` from `activeCompanyProfile.defaults` (overridable via `BOOTSTRAP_COMPANY_NAME`).
- **Phase 4: Bootstrap API & Dynamic Frontend (`server/src/modules/platform/`, `client/src/`)**:
  - Added `GET /api/v1/platform/bootstrap` via `resolveOptionalPrincipal` in `auth.middleware.ts`, `platformRepository.getBootstrapBranding`, and `platformService.getBootstrap`: unauthenticated returns only `{ companyName, tradeName, tagline, profileKey, hasLogo, csrfCookieName }` (omitting `sessionCookieName`, `gstin`, `pan`, `bankDetails`, `logoStorageName`, `enabledModules`, `capabilities`, and private URLs); authenticated adds `enabledModules` and `capabilities`.
  - Updated `client/src/api/client.ts` to fetch bootstrap before the first mutation (including login) and read `document.cookie` using runtime `csrfCookieName` with `fs_csrf` fallback; added user-scoped `platformBootstrapQuery(userId)` (`['platform', 'bootstrap', userId ?? 'anon']`), `completeLoginSession`/`clearSessionCache` in `client/src/api/auth.ts`, `client/src/hooks/useCompanyProfile.ts`, neutral-until-loaded titles/branding across `client/index.html`, `AppProviders.tsx`, `LoginPage.tsx`, `AppShell.tsx`, `MainShellArea.tsx`, and nav/command/route module gating via `ModuleRoute.tsx`, `App.tsx`, `AppShell.tsx`, and `CommandPalette.tsx`.
- **Phase 5: Deployment Scaffolding (`deploy/`, `ecosystem.config.cjs`)**:
  - Added `deploy/clients.json.example`, `deploy/nginx/client-site.conf.template` (with AlmaLinux 8 SELinux commands), `deploy/scripts/deploy-client.sh`, `deploy/scripts/migrate-all.sh`, and `deploy/README.md`, and updated `ecosystem.config.cjs` to spawn `api-<clientKey>` (`750M`) and `worker-<clientKey>` (`350M`) per entry when `deploy/clients.json` is present while preserving single-instance fallback otherwise.
- **Phase 6: Verification & Canonical Docs (`AGENTS.md`, `rules.md` `B-35`, `architechture.md`, `memory.md`)**:
  - `npm run typecheck --workspaces --if-present`: Clean (`0` errors across `@fire-safety/client` and `@fire-safety/server`).
  - `npm run lint --workspaces --if-present`: Server `0` warnings, `0` errors across `214` files; client `0` errors (`24` pre-existing unused-var warnings in untouched files).
  - `npx vitest run --config client/vitest.config.ts`: `1/1` file passed (`2/2` tests passed: `kanha_csrf` pre-mutation bootstrap + immediate post-login `enabledModules` population).
  - `npx --workspace @fire-safety/server vitest run --exclude "src/**/*.integration.test.ts" --exclude "src/app.test.ts"`: `44/44` files passed (`210/210` tests passed, including `env.test.ts`, `profiles.test.ts`, `moduleGate.test.ts`, `auth.middleware.test.ts`, `documentNumberPrefix.test.ts`, and `platform.service.test.ts`).
  - `npx --workspace @fire-safety/server vitest run src/app.test.ts` (unsandboxed for ephemeral localhost bind): `1/1` file passed (`6/6` tests passed).
  - `npm run build`: Clean (`@fire-safety/server` `tsc` + `@fire-safety/client` `tsc -b && vite build`).
  - Not run in this session: PostgreSQL DB integration suites (`*.integration.test.ts`) and Playwright E2E (`client/e2e/`). No schema migration was added (`0041_mean_wong.sql` remains latest). For a fresh Kanha DB beyond `bootstrapAdmin.ts`, configure `company_commercial_settings` (GSTIN/PAN/bank/logo/commercial switch) and seed/import catalogue masters (`service_categories`, `units`, `item_categories`, `item_families`, `brands`, `items`, `item_brands`, `item_brand_offerings`, `item_rate_versions`, `vendors`, `boq_templates`, warehouses).

## Accepted Quotation Requisitions & Live Store Stock Visibility — 2026-11-30

- **Database Schema & Migration (`server/drizzle/0040_wide_sharon_ventura.sql`, `0041_mean_wong.sql`, `server/src/infrastructure/database/schema/procurement.ts`)**:
  - Generated and applied sequential migration `0040_wide_sharon_ventura.sql`: added `brand_name_snapshot` (`varchar(120)`) and `model_sku_snapshot` (`varchar(160)`) to `procurement_requisition_lines` (and `purchase_order_lines`), added partial unique index `procurement_requisition_lines_quotation_line_uidx` on `(requisition_id, quotation_line_id)` where `quotation_line_id IS NOT NULL`, and added index `procurement_requisitions_quotation_idx` on `(company_id, quotation_revision_id)`.
  - Generated and applied sequential migration `0041_mean_wong.sql`: dropped the legacy database-level `procurement_requisitions_assignees_distinct` CHECK constraint so `system_admin` self-assignment works cleanly in PostgreSQL while `ProcurementService` continues blocking non-administrator self-assignment/self-approval. Verified `drizzle-kit check` (`Everything's fine 🐶🔥`).
- **Backend Quotation-Backed Requisitions & Options API (`server/src/modules/procurement/`)**:
  - Added `GET /api/v1/procurement/requisitions/options?projectId=...&warehouseId=...` (`requisitionOptionsQuerySchema`, `ProcurementService.getRequisitionOptions`): returns started in-scope projects with their Accepted Quotation headers (`quotationNumber`, `revisionNumber`, `acceptedAt`) and eligible project purchase managers, active warehouses (defaulting to Central/Main Warehouse), and every quotation line enriched with `(warehouse_id, item_id, brand_offering_id)`-exact live Store metrics (`quotedQty`, `alreadyMirRequestedQty`, `alreadyRequisitionedOrOrderedQty`, `remainingNeedQty`, `storeOnHandQty`, `storeReservedQty`, `storeFreeAvailableQty`, `incomingOpenPoQty`, `minStock`, `maxStock`, `suggestedShortageQty`, `suggestedReplenishmentQty`, and `suggestedOrderQty`).
  - Updated `POST /api/v1/procurement/requisitions` (`createRequisitionSchema`, `ProcurementService.create`): binds to `quotationRevisionId` + `quotationLineId` (rejecting non-`accepted` quotations with `409 Conflict`), snapshots exact `item_id`, `brand_offering_id`, `brand_name_snapshot`, `model_sku_snapshot`, unit, `project_allocation_qty`, and `store_replenishment_qty`, and enriched `list`/`find`/`get` responses with `quotationNumber` and `quotationRevisionNumber`.
- **Frontend Create Requisition Sheet & Legacy BOQ Cleanup (`client/src/api/procurement.ts`, `client/src/features/procurement/`)**:
  - Built spacious right-aligned `CreateRequisitionSheet.tsx` (`sm:max-w-5xl`, React Hook Form + Zod + TanStack Query): project & warehouse selectors, Accepted Quotation status badge/missing-quote alert, line-by-line Store stock badges + tooltip (`On-Hand`, `Reserved`, `Incoming Open PO`, `Min/Max`), locked make/brand badges, `"Select Shortage Lines Only"` and `"Include Store Max Replenishment"` toggles, and direct MIR fulfillment link.
  - Replaced legacy BOQ requisition modal and wording across `RequisitionsPage.tsx` and `RequisitionWorkspacePage.tsx` with Accepted Quotation badges and locked make/model snapshot displays.
- **Verification (2026-11-30)**:
  - `npm --workspace @fire-safety/server run db:migrate` & `db:check`: Clean (`0040_wide_sharon_ventura.sql` applied; `Everything's fine 🐶🔥`).
  - `npm run typecheck --workspaces --if-present`: `0` errors across `@fire-safety/client` and `@fire-safety/server`.
  - `npm --workspace @fire-safety/server run lint` (`203` files) & targeted client `oxlint` (`CreateRequisitionSheet.tsx`, `RequisitionsPage.tsx`, `RequisitionWorkspacePage.tsx`, `api/procurement.ts`): `0` warnings, `0` errors.
  - `npx --workspace @fire-safety/server vitest run --exclude src/app.test.ts`: `41/41` unit test files passed, `194/194` tests passed (including updated `procurement.schemas.test.ts` `6/6` and new `quotationRequisition.service.test.ts` `4/4` covering `403` storekeeper block, `409` unaccepted quotation block, brand-offering snapshot preservation, and brand-exact free stock calculations); `npx --workspace @fire-safety/server vitest run src/app.test.ts`: `1/1` file passed, `6/6` tests passed.
  - Targeted PostgreSQL integration run (`vitest.integration.config.ts` on isolated `fire_safety_boq_quote_test`): `src/p4-procurement.integration.test.ts` (`1/1` passed, verifying `/api/v1/procurement/requisitions/options`, `409` rejection on draft quotations, `201` accepted-quotation requisition creation preserving `brandOfferingId`/`brandNameSnapshot`, and full RFQ → offer → substitution → selection flow). Note: other unrelated `.integration.test.ts` suites were not run.
  - `npm --workspace @fire-safety/client run build`: Clean (`vite build` succeeded in `14.56s`).

## Technical-Only BOQ (Design Head Approval), Master-Default Quotation + Readiness Checklist, Hierarchical Document Folders & Mobile App Bar — 2026-11-29

- **Database Schema & Migration (`server/drizzle/0039_bent_king_cobra.sql`, `server/src/infrastructure/database/schema/engineering.ts`, `crm.ts`, `masters.ts`)**:
  - Generated and applied sequential migration `0039_bent_king_cobra.sql`: added `'design_head_review'` to `boq_revision_status` enum; widened `storage_name` to `varchar(255)` across CRM, engineering, and master import/attachment/document tables (`lead_attachments`, `crm_import_batches`, `opportunity_attachments`, `design_revision_files`, `survey_revision_files`, `quotation_issue_documents`, `master_import_batches`) for `<entity_slug>/<subfolder>/<uuid>.<ext>` keys; made legacy BOQ template/revision costing & approver foreign keys optional/nullable and relaxed `boq_revisions_template_assignment_consistent`; added `'design_head'` to `boq_review_stage_valid`; and added `default_rate_version_id`, `default_supply_rate`, `default_labour_rate`, `default_misc_rate`, `is_rate_overridden`, and `quotation_lines_default_rates_valid` on `quotation_lines` with historical backfill. Applied locally and migrated isolated `fire_safety_boq_quote_test` cleanly.
- **Backend BOQ, Quotation, Approvals & Hierarchical Documents (`server/src/modules/engineering/`, `platform/`, `infrastructure/storage/`)**:
  - Simplified `BoqService`, `BoqRepository`, `BoqRoutes`, and `BoqSchemas` to Technical-Only BOQ (`draft` -> `design_head_review` -> `approved` or `returned`) via `POST /design-jobs/:jobId/boqs/:boqId/submit` and `POST /design-jobs/:jobId/boqs/:boqId/design-head-review` (preserving non-admin anti-self-approval + audited `system_admin` override), removing active costing/purchase/admin review gates and omitting commercial columns from `exportPdf`. Updated `PlatformRepository` & `PlatformJobs` so Pending Approvals Inbox and Escalation Worker cover `boq_design_head_review`.
  - Updated `QuotationService`, `QuotationRepository`, and `QuotationRoutes` to auto-fetch active master `item_brand_offerings` and effective `item_rate_versions` (`defaultSupplyRate`, `defaultLabourRate`, `defaultMiscRate`) on `createRevision` and Brand/Make switching (while `mergeOfferingOptions` preserves historical `estimate_cost_lines` snapshots when present), track draft-only overrides (`isRateOverridden`) without mutating Master Data, support section/line-targeted `PATCH /api/v1/quotations/:revisionId/bulk-markup` using `decimal.js`, expose `GET /api/v1/quotations/:revisionId`, and compute `nextStepReadiness` checklists.
  - Built `server/src/infrastructure/storage/folderResolver.ts` (`DOCUMENT_SUBFOLDERS`: `leads`, `opportunities`, `design`, `surveys`, `quotations`, `procurement`, `store_challans`, `execution`, `quality_handover`, `finance`, `amc`), extended `resolvePrivateFile` in `localFileStorage.ts` to support subfolder keys + traversal protection alongside legacy flat UUID keys, wired subfolder paths across CRM/Engineering/Quotations/Procurement/Store/Finance/AMC services, and built `DocumentTreeService` (`GET /api/v1/projects/:projectId/documents-tree`, `GET /api/v1/crm/customers/:customerId/documents-tree`) with strict permission filtering.
- **Frontend Mobile Header, Technical BOQ, Quotation Readiness & Documents Tabs (`client/src/`)**:
  - Overhauled `AppShell.tsx`, `MainShellArea.tsx`, and `CommandPalette.tsx` into a single-row sticky mobile app bar (`h-14`) with a 40px drawer trigger, truncated responsive title, icon-only mobile search button, and compact avatar/theme menu preventing mobile horizontal overflow.
  - Refactored `BoqTemplatesPage.tsx`, `BoqWorkspacePage.tsx`, `StatusBadge.tsx`, and `api/engineering.ts` for Technical-Only BOQ + Design Head Review (stripped costing matrix/chain controls).
  - Updated `QuotationWorkspacePage.tsx` and `api/quotations.ts` with the collapsible **Next-Step Readiness** checklist card (`Fix now` actions), **"Apply Bulk Markup %"** modal (`bulkMarkupQuotation`), and amber `Edited` rate-override badges + master-default tooltips.
  - Built reusable `DocumentFolderBrowser.tsx` + `api/platform.ts` document tree queries and wired the **Documents** repository into `ProjectPage.tsx` (as the `Documents` tab) and `CustomerDetailPage.tsx`.
- **Verification (2026-11-30)**:
  - `npm --workspace @fire-safety/server run db:migrate`: All `0000`–`0039` migrations applied cleanly to isolated `fire_safety_boq_quote_test`.
  - `npm run typecheck`: `0` errors across `@fire-safety/client` and `@fire-safety/server`.
  - `npm --workspace @fire-safety/server run lint`: `0` warnings, `0` errors across `202` server files (`oxlint`).
  - Targeted client `oxlint` across `13` modified/new files: `0` warnings, `0` errors.
  - `npx --workspace @fire-safety/server vitest run --exclude src/app.test.ts`: `40/40` test files passed, `190/190` tests passed; `npx --workspace @fire-safety/server vitest run src/app.test.ts` (`BypassSandbox: true`): `1/1` file, `6/6` tests passed (total unit suite: `41/41` files, `196/196` tests passing).
  - Targeted PostgreSQL integration run (`vitest.integration.config.ts` on `fire_safety_boq_quote_test`, `BypassSandbox: true`): `2/2` files passed (`src/boq-quotation-documents.integration.test.ts` and `src/p3-quotation.integration.test.ts`, `2/2` tests passed). Note: other unrelated `.integration.test.ts` files were not included in this targeted run.
  - `npm run build`: Clean (`tsc -p tsconfig.build.json` and `tsc -b && vite build` in `8.24s`).
  - Limitation: Mobile viewport behavior (`375px`–`767px`) was verified via Tailwind responsive layout/overflow review and TypeScript/Vite production build, without an automated headless browser screenshot sweep.

## Platform Finalization: Dashboard P6–P10, Global Search, Unified Approval Inbox, CRM/Offboarding Completeness & Production Ops — 2026-11-29

- **Database Schema & Migration (`server/drizzle/0038_special_praxagora.sql`, `server/src/infrastructure/database/schema/platform.ts`, `crm.ts`, `procurement.ts`)**:
  - Note: Migrations `0034`–`0037` already existed in `_journal.json`, so Platform Finalization generated reviewed migration `0038_special_praxagora.sql`.
  - Added `company_commercial_settings` (`legal_name`, `trade_name`, `tagline`, `address_line`, `gstin`, `pan`, `contact_phone`, `contact_email`, `bank_account_details_json`, `logo_storage_name`, `is_production_commercial_enabled` default `false`, `document_number_prefix`, `default_supervisor_user_id`), `approval_escalation_logs` (unique `(company_id, entity_type, entity_id)` tracking 1-day reminders and 2-day supervisor escalations), and `notification_deliveries` (`delivered_at`, `provider_webhook_payload_json`).
  - Added `merged_into_customer_id` + `merged_at` on `customers` ONLY (soft-deactivating merged duplicates instead of hard deletion), `delivered_at` + `provider_webhook_payload_json` on `purchase_order_dispatches` (`delivered` added to `purchase_order_dispatch_status` enum), and seeded `crm.customer.merge` permission mapped to `sales_manager`, `management`, and `system_admin`. Applied locally (`db:migrate`) and verified (`db:check`: `Everything's fine 🐶🔥`).
- **Backend Platform, CRM Lifecycle, Admin Ops, Worker & PDF Production Mode (`server/src/modules/platform/`, `crm/crmLifecycle.service.ts`, `admin/adminOps.*`, `infrastructure/documents/`, `worker.ts`)**:
  - Built `PlatformRepository`, `PlatformService`, and `createPlatformRouter` mounted on `/api/v1`: scoped metadata search (`GET /api/v1/search` across 10 entity types enforcing role scope and omitting commercial/invoice totals when unpermitted), Unified Approvals Inbox (`GET /api/v1/approvals/pending` honoring anti-self-approval across 12 entity workflows with `Asia/Kolkata` business-day aging), Real-Time Executive/Ops Dashboard Summary (`GET /api/v1/dashboard/summary` across P1–P4, Store P6, Execution/Quality P7–P8, Finance P9, and AMC P10 with strict Finance omission for non-finance users), and `POST /api/v1/webhooks/messaging/:provider` updating `notification_deliveries` and `purchase_order_dispatches`.
  - Added worker automation (`server/src/modules/platform/platform.jobs.ts`, `worker.ts`): `processApprovalEscalations` (1-business-day assignee reminder + 2-business-day supervisor escalation via `company_commercial_settings.default_supervisor_user_id` / `management` fallback) and `cleanupAbandonedStagingFiles` (7-day cleanup checking all 20+ file storage tables before removing orphaned staging files).
  - Implemented `CrmLifecycleService` (`POST /crm/customers/merge/preview`, `POST /crm/customers/merge` re-linking leads, opportunities, contacts with primary deduplication, addresses, sites, members, projects, invoices, receipts, credit notes, and AMC contracts while preserving GSTIN uniqueness, `POST /crm/leads/:id/reopen` restoring `lost`/`on_hold` leads and synchronized opportunities/design jobs while clearing `lost_reason`, and `POST /crm/customers/:customerId/opportunities` with optional design authorization).
  - Implemented `AdminOpsService` (`POST /admin/users/:userId/disable` & `POST /admin/employees/:id/deactivate` workload check + `409 ACTIVE_WORKLOAD_REQUIRES_HANDOVER` + atomic bulk reassignment across CRM/Engineering/AMC + immediate session revocation; `GET/POST/PATCH /admin/branches` protecting the last active branch; `GET /admin/audit-logs` supporting `administratorOverrideOnly` & entity filters; `GET /admin/jobs` & `POST /admin/jobs/:jobId/retry`; `GET/PUT /admin/company-settings` & `POST/GET /admin/company-settings/logo`).
  - Wired `resolveCompanyCommercialBranding` into live Puppeteer PDF generators (`quotation.pdf.ts`, `invoice.pdf.ts`, `purchaseOrder.pdf.ts`, `deliveryChallan.pdf.ts`, `amcReport.pdf.ts`), toggling demo banners cleanly behind `company_commercial_settings.is_production_commercial_enabled` while leaving stored historical PDF bytes untouched.
- **Frontend Platform UI (`client/src/`)**:
  - Updated `CommandPalette.tsx` (`Search ERP... ⌘K`) to use `/api/v1/search`, added `/approvals` (`ApprovalsInboxPage.tsx` with live sidebar count badge in `AppShell.tsx`), upgraded `DashboardPage.tsx` (`DashboardOperationsTabs.tsx`) with Store, Execution & Quality, Finance, and AMC tabs/KPIs/alerts, added `CustomerMergeDialog.tsx`, `CustomerOpportunityDialog.tsx`, `Reopen Lead` dialog (`LeadWorkPanel.tsx`), Offboarding Handover workload flow (`EmployeesPage.tsx`), Admin pages (`BranchesPage.tsx`, `AuditLogsPage.tsx`, `BackgroundJobsPage.tsx`, `CompanySettingsPage.tsx`), and reusable `MutationRetryAlert.tsx` across mobile/site forms (`DailyProgressReportsTab`, `VerifyPodSheet`, `PunchItemsTab`, `AmcContractWorkspacePage`).
- **Verification (2026-11-29)**:
  - `npm --workspace @fire-safety/server run db:migrate` & `db:check`: Clean (`0038_special_praxagora.sql`, `Everything's fine 🐶🔥`).
  - `npm run typecheck --workspaces`: `0` errors across `@fire-safety/server` and `@fire-safety/client`.
  - `npm run lint`: `0` errors across 198 files (`oxlint`).
  - `npm run build`: Clean (`tsc -p tsconfig.build.json` and `tsc -b && vite build` in `11.62s`).
  - `npm --workspace @fire-safety/server test` (`40/40` non-loopback unit suites, `188/188` tests including `platform.service.test.ts` `6/6`) + `vitest run src/app.test.ts` (`6/6` loopback tests, `BypassSandbox: true`; total unit: `41/41` suites, `194/194` tests passing) + isolated `_test` PostgreSQL integration run against `fire_safety_platform_test` (`src/platform-finalization.integration.test.ts`: `1/1` passed covering Customer Merge, Lead Reopen, Search/Dashboard Redaction, Offboarding Cascade + Session Revocation, Branches CRUD, and Company Commercial Settings).

## Phase 10: AMC Contracts, Installed Assets, Preventive Maintenance Visits & Breakdown Tickets — 2026-11-29

- **Database Schema & Migration (`server/drizzle/0037_condemned_nico_minoru.sql`, `server/src/infrastructure/database/schema/amc.ts`)**:
  - Note: Migrations `0034_lazy_squadron_supreme`, `0035_daily_captain_cross`, and `0036_last_lake` already existed in `_journal.json`, so Phase 10 generated clean migration `0037_condemned_nico_minoru.sql`.
  - Added `amc_contracts` (`AMC-YYYY-XXXXX`, `comprehensive` | `non_comprehensive`), `amc_installed_assets` (`warranty_end_date`, `next_refill_or_hydrotest_date`, `refill_alert_sent_at`), `amc_billing_schedules`, `amc_visits` (`AMCV-YYYY-XXXXX`), `amc_service_tickets` (`TKT-YYYY-XXXXX`), and `amc_spare_consumptions`.
  - Extended `stock_ledger_source_type` enum with `'amc_spare_issue'` (`inventory.ts`, `inventory.repository.ts`), and made `project_id` nullable with `amc_contract_id` on `invoices`, `credit_notes`, and `receipts` (`finance.ts`) so standalone AMCs invoice seamlessly through Phase 9.
  - Added `amc.*` permissions (`amc.contract.read`, `amc.contract.manage`, `amc.visit.read`, `amc.visit.execute`, `amc.visit.verify`, `amc.ticket.read`, `amc.ticket.manage`, `amc.spares.consume`) mapped to `system_admin`, `management`, `project_manager`, `site_engineer` (execution/tickets/spares without self-verification), and `accountant` (`permissions.ts`, `0037_condemned_nico_minoru.sql`). Applied locally and verified (`db:check`: `Everything's fine 🐶🔥`).
- **Backend AMC, Finance, CRM & Worker Integrations (`server/src/modules/amc/`, `server/src/infrastructure/documents/amcReport.*`, `server/src/modules/finance/`, `server/src/worker.ts`)**:
  - Built `AmcRepository`, `amcScope.ts`, `AmcService` (standalone & `from-project/:projectId` equipment import from operational handover/quotation, exact `decimal.js` activation visits/installments, `renew`, and `create-renewal-lead` CRM loopback), `AmcVisitService` (checklist execution, Multer private photo uploads <= 20 MiB, non-admin anti-self-verification, Puppeteer `renderAmcServiceReportPdf` outside DB locks with SHA-256 checksums), `AmcTicketService` (breakdown lifecycle + `consumeSparePart` `FOR UPDATE` stock deduction calling `evaluateLowStockThresholds` and setting `isBillable` per contract type), and `/api/v1/amc` router (`app.ts`).
  - Extended Finance (`POST /api/v1/finance/invoices/from-amc-schedule/:scheduleId` in `finance.routes.ts` / `invoice.service.ts` / `finance.repository.ts`) to invoice AMC billing schedules + unbilled `ready_for_invoicing` non-comprehensive spares and stamp `'invoiced'` + `linked_invoice_id` atomically on invoice issue.
  - Added daily `Asia/Kolkata` (`>= 08:00`) worker job `processAmcScheduledAlerts` in `worker.ts` for due billing schedule notifications, 60d/30d AMC expiry alerts, and 30d asset refill/hydro-test due alerts.
- **Frontend AMC UI (`client/src/features/amc/`, `client/src/api/amc.ts`, `AppShell.tsx`, `App.tsx`, `HandoverTab.tsx`)**:
  - Built `AmcContractsPage.tsx`, `AmcContractWorkspacePage.tsx` (Assets, PM Visits Sheet + Checklist + Photos + Verify/PDF, Breakdown Tickets + Resolve/Spares Sheet, Billing & Spares invoicing), `AmcVisitsPage.tsx`, `AmcTicketsPage.tsx`, and `CreateAmcFromProjectDialog.tsx`.
  - Added permission-gated **AMC & Service** sidebar group (`AppShell.tsx`), routes (`App.tsx`), and **"Create AMC Contract"** CTA on operationally complete projects (`HandoverTab.tsx`).
- **Verification (2026-11-29)**:
  - `npm --workspace @fire-safety/server run db:migrate` & `db:check`: Clean (`Everything's fine 🐶🔥`).
  - `npm run typecheck --workspaces`: `0` errors across `@fire-safety/client` and `@fire-safety/server`.
  - `npx oxlint server/src client/src/api/amc.ts client/src/features/amc/ client/src/app/App.tsx client/src/app/AppShell.tsx client/src/features/projects/quality/HandoverTab.tsx`: `0` warnings, `0` errors across 196 files (full `npm run lint --workspaces` had 32 pre-existing unused-import warnings in unrelated untouched CRM/Dashboard files and `0` errors).
  - `npx --workspace @fire-safety/server vitest run --exclude src/app.test.ts`: 39/39 test files passed, 182/182 tests passed (including `amc.service.test.ts` 4/4, `finance.service.test.ts` 7/7, `qualityIntegration.test.ts` 5/5); `npx --workspace @fire-safety/server vitest run src/app.test.ts` (`BypassSandbox: true`): 1/1 file passed, 6/6 tests passed (total: 40/40 test files, 188/188 tests passing).
  - `npm run build` (`@fire-safety/server` `tsc -p tsconfig.build.json` & `@fire-safety/client` `tsc -b && vite build`): Clean (`vite build` in `7.26s`).

## Phase 9: Commercial Operations, Cash/Non-Cash Receipts, 3-Way Matching, Project P&L & Tally Export — 2026-11-29

- **Database Schema & Migration (`server/drizzle/0036_last_lake.sql`, `server/src/infrastructure/database/schema/finance.ts`)**:
  - Added `invoices` (`FS-INV-YYYY-XXXXXX`), `invoice_lines`, `credit_notes` (`FS-CN-YYYY-XXXXXX`), `receipts` (`FS-RCP-YYYY-XXXXXX` with `payment_method` + `payment_bucket` `cash`/`non_cash`), `receipt_allocations` (unique `(receipt_id, invoice_id)`), `vendor_bills` (`FS-VB-YYYY-XXXXXX`, unique `(company_id, vendor_id, vendor_invoice_number)`), `vendor_bill_lines`, `vendor_payments` (`FS-VP-YYYY-XXXXXX`), and `accounting_export_runs` (`EXP-TALLY-YYYY-XXXXX`).
  - Migration `0036_last_lake.sql` (following existing P7/P8 migrations `0034` & `0035`) applied to PostgreSQL and verified with `drizzle-kit check` (`Everything's fine 🐶🔥`).
  - Seeded idempotent `finance.*` permissions (`finance.invoice.*`, `finance.receipt.*`, `finance.vendor_bill.*`, `finance.pnl.read`, `finance.export.execute`) and mapped role grants to `system_admin`, `accountant`, `management`, and scoped `project_manager` (`permissions.ts`, `bootstrapAdmin.ts`, and `0036_last_lake.sql`).
- **Backend Finance & Quality Closure Integration (`server/src/modules/finance/`, `server/src/infrastructure/documents/invoice.*`, `server/src/modules/quality/`)**:
  - Built `FinanceRepository`, `financeScope.ts`, `InvoiceService`, `ReceiptService`, `VendorBillService`, `FinancePnlService`, `TallyExportService`, and `/api/v1/finance` router (`app.ts`).
  - Enforced explicit per-line/invoice tax inputs (`B-17`), milestone-to-invoice generation (`billing_status = 'invoiced'` on issue), anti-self-approval (`system_admin` audited override preserved), immutable Puppeteer-rendered Invoice/Credit Note PDFs (`FS-INV-*` / `FS-CN-*` visibly demo-labelled), Multer private proof uploads (`receipts`, `vendor_bills`), independent receipt verification & overpayment retention (`unallocated_amount`), 3-way PO/GRN/Bill variance detection & approval gating, `decimal.js` Project P&L & Cash/Non-Cash Plan vs. Actuals rollup, and Tally exports (`xlsx` with formula neutralization, `csv`, `tally_xml`).
  - Extended P8 `QualityRepository.getClosureReadiness` & `QualityService.executeCommercialClosure` to check `unpaidCustomerInvoices` and `unpaidVendorBills` alongside open POs, unverified DCs, and leftover site stock.
- **Frontend Finance UI (`client/src/features/finance/`, `client/src/api/finance.ts`, `App.tsx`, `AppShell.tsx`, `ProjectPage.tsx`, `HandoverTab.tsx`)**:
  - Built `/finance/invoices` (`FinanceInvoicesPage.tsx` + `InvoiceDetailSheet.tsx`), `/finance/receipts` (`FinanceReceiptsPage.tsx`), `/finance/vendor-bills` (`FinanceVendorBillsPage.tsx` + `VendorBillDetailSheet.tsx`), `/finance/tally-exports` (`TallyExportPage.tsx`), and the permission-gated **Finance** tab (`ProjectFinanceTab.tsx`) inside `ProjectPage.tsx`.
  - Updated `HandoverTab.tsx` Pre-Closure Reconciliation checklist & dialog to display unpaid customer invoices and unpaid vendor bills.
- **Verification (2026-11-29)**:
  - `npm --workspace @fire-safety/server run db:migrate` & `db:check`: Clean (`Everything's fine 🐶🔥`).
  - `npm run typecheck`: `0` errors across `@fire-safety/client` and `@fire-safety/server`.
  - `npm --workspace @fire-safety/server run lint`: `0` warnings, `0` errors across 175 files.
  - Targeted client `oxlint` across modified/new files (`finance.ts`, `quality.ts`, `App.tsx`, `AppShell.tsx`, `features/finance/*`, `ProjectPage.tsx`, `HandoverTab.tsx`): `0` warnings, `0` errors.
  - `npx --workspace @fire-safety/server vitest run --exclude src/app.test.ts`: 38/38 test files passed, 178/178 tests passed (including `finance.service.test.ts` 7/7 and `qualityIntegration.test.ts` 5/5); `npx --workspace @fire-safety/server vitest run src/app.test.ts` (loopback HTTP): 1/1 file passed, 6/6 tests passed (total: 39/39 test files, 184/184 tests passing).
  - `npm run build` (`@fire-safety/server` & `@fire-safety/client`): Clean (`vite build` in `20.55s`).

## Procurement & PO Lifecycle Completion — 2026-11-28

- **Database Schema & Migration (`server/drizzle/0033_concerned_multiple_man.sql`, `server/src/infrastructure/database/schema/procurement.ts`)**:
  - Added `vendor_price_inquiries.requisition_id` and `vendor_offers.source_price_inquiry_response_id` for idempotent one-click inquiry-to-offer import.
  - Added `procurement_selection_line_awards` (`1` winning vendor/offer-line per RFQ line, `generated_po_id`) supporting line-level split awards and multi-vendor PO generation.
  - Added PO `short_closed` status + `short_closed_at`/`short_closed_by_user_id`/`short_close_reason` and `purchase_order_lines.short_closed_quantity`.
  - Added `purchase_order_dispatches` (`email`, `whatsapp_msg91`, `whatsapp_manual`), `goods_receipt_lines` excess columns (`excess_quantity`, `excess_approval_reason`, `excess_approved_by_user_id`), and `supplier_returns` (`RTV-YYYY-XXXXX`) + `supplier_return_lines` (`replacement`, `credit_note`, `deduction`).
  - Applied locally (`db:migrate`) and verified (`db:check`).
- **Backend (`server/src/modules/procurement/`, `server/src/infrastructure/mail/mailDelivery.ts`, `server/src/infrastructure/notifications/msg91.ts`, `server/src/infrastructure/documents/supplierReturn.*`)**:
  - Updated `ProcurementService` (`convertInquiryResponsesToOffers` with `existingResponseIds` idempotency, `selectSplit` for multi-vendor line awards, `short_closed` PO effective math in `getFulfillmentPlan`).
  - Updated `PurchaseOrderService` & routes with `createFromRequisitionAwards` (`1` PO per winning vendor), `getPoPdfFile`, `shortClosePurchaseOrder` (plus `evaluateLowStockThresholds`), `dispatchToVendor` (Email PDF attachment via `deliverMail`, `Msg91WhatsAppService.sendPurchaseOrderNotice` with automatic `wa.me` manual fallback logging `'manual_opened'`), GRN overdelivery enforcement (`422 OVERDELIVERY_REQUIRES_APPROVAL`, `procurement.purchase_order.approve` + non-admin no-self-approval check), and full Supplier Return (`RTV-*`) workflow (`createSupplierReturn`, `dispatchSupplierReturn` + Puppeteer `renderSupplierReturnPdf` stored with SHA-256, `getSupplierReturnPdfFile`, `recordSupplierReturnReplacement`, `settleSupplierReturnCredit`).
  - Reconciled `rules.md` invariant `B-26` with `B-11` (advisory/non-blocking technical substitution reviews) and removed stale deviation-blocking / unawarded-exposure copy across docs and UI.
- **Frontend (`client/src/api/priceInquiry.ts`, `client/src/api/procurement.ts`, `client/src/api/purchaseOrders.ts`, `client/src/features/procurement/`)**:
  - Wired requisition linking in `PriceInquirySheet.tsx` & `"Convert Responses to Formal Offers"` in `PriceComparisonSheet.tsx`.
  - Upgraded `RequisitionWorkspacePage.tsx` with `"Linked Price Inquiries"` chips, Whole-Offer vs Line-Level Split award UI, and per-vendor / bulk PO generation cards.
  - Upgraded `PurchaseOrderWorkspacePage.tsx` & `PurchaseOrdersPage.tsx` with `short_closed` badge/reason/action, `poPdfUrl` download, `"Send to Vendor"` Sheet + Dispatches tab, and Supplier Returns (`RTV-*`) tab & Challan/Replacement/Credit dialogs.
  - Upgraded `GoodsReceiptSheet.tsx` with live overdelivery excess indicators, manager-only excess authorization gate, and `Overdelivery Exception Reason` inputs.

## Store Management, Min/Max Stock Alerts, Delivery Challans (`DC`) & Quotation Fulfillment POs — 2026-11-27

- **Database Schema & Migration (`server/drizzle/0032_glorious_stone_men.sql`)**:
  - Extended `stock_locations_type_valid` (`in_transit`) and added `brand_offering_id` columns + brand-exact composite unique indexes across `stock_balances`, `stock_ledger_entries`, `stock_reservations`, and `stock_transfer_lines`.
  - Added `warehouse_item_thresholds` (Min/Max per `(warehouse_id, item_id, brand_offering_id)` + `low_stock_alert_active` episode flag), `store_replenishment_requests` (`SRR-YYYY-XXXXX`), `material_issue_requests` (`MIR-YYYY-XXXXX`) + `material_issue_request_lines`, `delivery_challans` (`DC-YYYY-XXXXX`) + `delivery_challan_lines` (with `pod_photo_storage_name`, `pod_photo_checksum_sha256`, discrepancy resolution), `site_returns` (`RTN-YYYY-XXXXX`) + `site_return_lines`, and split-PO columns on `purchase_order_lines` (`project_allocation_qty`, `store_replenishment_qty`, `allocated_received_qty`, `store_received_qty`, `destination_type`).
  - Applied locally to PostgreSQL and verified with `drizzle-kit check` (`Everything's fine 🐶🔥`).
- **RBAC Separation & Backend Services (`server/src/core/security/permissions.ts`, `server/src/modules/inventory/`, `server/src/modules/procurement/`, `server/src/infrastructure/documents/deliveryChallan.*`)**:
  - Strictly separated Store and Purchase: `storekeeper` and `site_engineer` have zero PO/requisition write permissions (`403 Forbidden`), while `purchase_executive` / `purchase_manager` hold `inventory.stock.read` and `inventory.request.create`.
  - Implemented brand/make-exact Store workflows in `InventoryService` & `InventoryRepository`: `upsertThreshold`, `evaluateLowStockThresholds` (`Effective = MainFree + InTransit < MinStock`, deduplicated notifications + `inventory.low_stock_alert` outbox jobs until replenished `>= MinStock`), `createReplenishmentRequest` (`SRR-*`), `createMir` (`MIR-*`, sorted `FOR UPDATE` locking + stock reservation), `dispatchMir` (`MAIN` → `IN_TRANSIT`, consumes reservation, renders private `DC-YYYY-XXXXX` PDF outside DB locks via Puppeteer `deliveryChallan.pdf.ts`), `verifyPod` (requires uploaded PDF/JPEG/PNG up to 20 MiB stored with SHA-256 via Multer, blocks non-admin self-verification with `403`, moves verified qty `IN_TRANSIT` → `SITE`, locks short/damaged qty in `discrepancy_pending`), `resolveDiscrepancy`, `createSiteReturn`/`acceptSiteReturn` (`RTN-*`), and Split-PO / `direct_to_site` GRN posting in `postGoodsReceiptToInventory`.
  - Implemented `ProcurementService.listAcceptedQuotations`, `getFulfillmentPlan` (exact `decimal.js` computation of `Free Available`, `Project Shortage`, `Suggested Store Replenishment = max(0, Max - (Projected + IncomingOpenPO))`, and `Total PO Qty`), `createRequisitionFromFulfillmentPlan`, `createRequisitionFromSrr`, and linked `SRR` `'ordered'` transition on PO creation (`PurchaseOrderService.createFromRequisition`).
- **Frontend UI (`client/src/features/procurement/QuotationFulfillmentPage.tsx`, `RequisitionsPage.tsx`, `InventoryStockPage.tsx`, `ProjectPage.tsx`, `App.tsx`, `AppShell.tsx`)**:
  - Added `/procurement/fulfillment` (`QuotationFulfillmentPage.tsx`) with 5-stage tracker, accepted-quotation & warehouse selection, brand-exact breakdown, inline editable Store Issue / Project Shortage / Store Max Replenishment / Destination Type, MIR creation, and Requisition generation.
  - Upgraded `InventoryStockPage.tsx` (Brand/Make, Location, In-Transit, Min/Max columns, Low-Stock filter/badges, MIR Dispatch drawer, DC PDF & POD Photo links, Discrepancy resolution dialog, Site Returns tab, Transfer/Document dialogs), `RequisitionsPage.tsx` (Store Replenishment Queue `SRR-*` multi-select requisition conversion), and `ProjectPage.tsx` (`Materials` tab with DC list, POD verification sheet with required file upload and quantity checks, Site Return sheet).
- **Verification (2026-11-28)**:
  - `npm --workspace @fire-safety/server run db:check`: Clean (`Everything's fine 🐶🔥`).
  - `npm run typecheck --workspaces --if-present`: 0 errors (client and server).
  - `npm --workspace @fire-safety/server run lint`: 0 warnings, 0 errors across 157 files.
  - Changed client `oxlint` (`inventory.ts`, `InventoryStockPage.tsx`, `QuotationFulfillmentPage.tsx`, `RequisitionsPage.tsx`, `ProjectPage.tsx`, `App.tsx`, `AppShell.tsx`): 0 warnings, 0 errors across 7 files.
  - `npm --workspace @fire-safety/server test`: 35/35 test files passed, 158/158 tests passed (including new `storeWorkflow.service.test.ts` 5/5 and `fulfillmentPlan.test.ts` 1/1).
  - `npm --workspace @fire-safety/client run build`: Clean (`vite build` succeeded in 8.34s).

## Global Command Palette (`Cmd+K`) & Page Keyboard Shortcuts — 2026-11-27

- **Shared Hotkeys & Global Search (`client/src/hooks/useHotkeys.ts`, `client/src/api/search.ts`)**:
  - Created `useHotkeys` (ignoring modified chords and `INPUT`/`TEXTAREA`/`SELECT`/`contentEditable` focus targets).
  - Created `searchGlobalMetadata` querying only permitted entity endpoints (`/crm/leads`, `/engineering/design-jobs`, `/projects`, `/masters/vendors`) with `AbortSignal` and strict RBAC gating.
- **Command Palette & Shell Consolidation (`client/src/components/CommandPalette.tsx`, `client/src/app/AppShell.tsx`, `client/src/app/MainShellArea.tsx`)**:
  - Wired `<CommandPaletteTrigger />` into the sticky `MainShellArea` header and `<CommandPalette />` inside `AppShell` (removing duplicate `Cmd+K` handlers and outdated routes).
  - Supported `250ms` debounced permitted record search (`font-mono` codes, `size-3.5`/`text-xs` density), quick actions (`New Lead`, `View Notifications`), and role-visible navigation across CRM, Engineering, Projects, Procurement, Masters, and Administration.
- **Deep-Links & Hotkeys (`LeadsPage.tsx`, `DesignJobsPage.tsx`, `MasterDataPage.tsx`, `ListToolbar.tsx`)**:
  - Synced `?selectedId=` (opening `LeadWorkPanel` Sheet / `VendorDetailSheet`) and `?action=create` on `LeadsPage.tsx`, added optional `searchInputRef` to `ListToolbar`, and wired `c` / `f` / `Escape` hotkeys across `LeadsPage.tsx` and `f` on `DesignJobsPage.tsx`.

## UI Motion Foundation & Quotation In-Place Pricing Edit — 2026-11-27

- **Phase 1 UI Primitives & Global Motion (`client/src/lib/motion.ts`, `client/src/app/AppProviders.tsx`)**:
  - Verified all required Shadcn/Radix primitives (`sheet`, `tabs`, `dropdown-menu`, `popover`, `separator`, `command`) in `client/src/components/ui/` and `<MotionConfig reducedMotion="user">` at the app root.
  - Created `client/src/lib/motion.ts` exporting `EASE_STANDARD`, `DURATION_FAST`, `DURATION_BASE`, `SPRING_CRISP`, `TRANSITION_FAST`, `TRANSITION_BASE`, `FADE_UP_FAST`, `COLLAPSIBLE_PANEL`, and `FLOATING_BAR`.
- **Quotation In-Place Line Pricing & UI/UX Upgrade (`server/src/modules/engineering/quotation.*`, `client/src/api/quotations.ts`, `client/src/features/engineering/QuotationWorkspacePage.tsx`)**:
  - Added `PATCH /api/v1/engineering/design-jobs/:jobId/quotations/:revisionId/lines/pricing` (`quotationLinesBatchPricingSchema`, `quotationService.updateLinesPricingBatch`) and extended `quotationLineSchema` / `updateLine` with optional `supplyRate`, `labourRate`, `miscellaneousRate`, and `markupPercent` overrides while computing `markupAmount`, `quotedUnitRate`, `unitRate`, `lineSubtotal`, `lineTotal`, and revision totals server-side via `calculateQuotedLine`.
  - Upgraded `QuotationWorkspacePage.tsx` with inline Brand/Make `<Popover>`+`<Command>` combobox, inline Supply Rate / Labour / Misc / Markup % `<Input>` cells with live client decimal preview (`calculateQuotationLinePreview`), inline line notes `<Popover>`, per-row Save (`Enter`)/Revert (`Esc`), animated floating batch save bar, stage progress stepper, and collapsible older revisions.

## Administrator Full Create/Read/Update/Reassign Rights & BOQ Creation Fix — 2026-11-27

- **Auth & Eligibility (`server/src/modules/auth/auth.middleware.ts`, `auth.routes.ts`, `server/src/modules/crm/crm.repository.ts`)**:
  - Updated `hasPermission` and `hasCompanyPermission` (`auth.middleware.ts`) to grant any permission when the principal holds a company-wide `system.access.all` grant, matching `isAdministrator(principal)` and `hasExplicitCompanyGrant`.
  - Expanded `/api/v1/auth/me` (`publicPrincipal`) for `isAdministrator(principal)` (`system.access.all`) to include all keys from `permissionCatalog`, ensuring every client-side `user.permissions.includes(...)` check reflects administrator privileges accurately.
  - Updated `crmRepository.listEligibleUsers` & `findEligibleUser` to treat `system.access.all` as eligible alongside the target permission so administrators appear in assignment dropdowns and can assign themselves cleanly.
- **BOQ Creation & Chain Reassignment (`boq.service.ts`, `boq.routes.ts`, `BoqWorkspacePage.tsx`)**:
  - Fixed `BoqWorkspacePage.tsx` `canCreate` check (removed invalid `admin.roles.manage` check; added backend-computed `canCreateBoq` + `system.access.all` fallback).
  - Updated `boqService.createRevision` so administrators (`isAdministrator`) can create a new BOQ revision from any non-draft state (including creating a new revision after an `approved` BOQ on the same design revision).
  - Added `PATCH .../boqs/:boqId/reassign-chain` (`boqService.reassignChain`) + `Reassign Chain` dialog in `BoqWorkspacePage.tsx` for administrators to reassign `costingUserId`, `purchaseHeadUserId`, and `adminApproverUserId` on non-approved BOQs.
- **Design Job & Procurement Reassignment (`engineering.service.ts`, `engineering.routes.ts`, `DesignJobPage.tsx`, `procurement.service.ts`)**:
  - Added `GET /api/v1/engineering/design-jobs/:jobId/eligible-assignees` and `POST /api/v1/engineering/design-jobs/:jobId/reassign` (`engineeringService.reassignJob`) + `Reassign` button/dialog on `DesignJobPage.tsx` so administrators can reassign Design Head and/or Design Engineer at any active design stage.
  - Permitted `isAdministrator(principal)` overrides on `assignDesigner` and `procurementService.create` / `createOptions` non-admin self-separation checks.

## Engineering → BOQ → Quotation UX Overhaul & Customer PDF Redaction — 2026-11-26

- **Database Schema & Migration (`server/drizzle/0031_nice_menace.sql`)**:
  - Added integer `sort_order` column (default `1`, positive check constraint, `(company_id, *_revision_id, sort_order)` index) to both `boq_lines` and `quotation_lines`, backfilled existing rows via `sort_order = line_number`.
  - Verified with `drizzle-kit check` and applied via `drizzle-kit migrate`.
- **Backend BOQ & Quotation Enhancements (`server/src/modules/engineering/`)**:
  - Updated all BOQ and Quotation queries (`listLines`, `listEstimateLines`, `listBoqLines`, `listApprovedBoqCostLines`, `quotationLines` queries) to order deterministically by `sort_order ASC, id ASC` and copy `sortOrder` across BOQ → Quotation creation.
  - Added endpoints (mounted under both `/design-jobs/:jobId/boqs/:boqId/...` and `/boqs/:boqId/...`):
    - `PATCH .../lines/quantities` (`saveQuantitiesBatch`: batch inline quantity updates with unit `allowFractional` checks and optimistic `rowVersion`).
    - `PATCH .../lines/reorder` (`reorderLines`: validates exact BOQ line set, shifts & renumbers `line_number`/`sort_order`, increments `rowVersion`).
    - `POST .../apply-template` (`applyTemplate`: `replace` resets lines/approval chain from active template at `0.0000`; `append` inserts only non-present template items; `getWorkspace` also exposes `availableTemplates`).
    - `POST .../lines` & `DELETE .../lines/:lineId` for draft catalogue item additions and removals with sequential renumbering.
    - `POST .../lines/bulk-delete`, `PATCH .../lines/bulk-update` (`sectionName` / `quantity`), and `PATCH .../costing/bulk-markup` (`decimal.js` recalculation + preferred-option summary preservation).
    - Stale-rate detection (`hasStaleRates`, `staleLineIds`, `staleEstimateLineIds` on `costing` revisions) and `POST .../costing/refresh-rates` (re-snapshots active `item_rate_versions` while preserving confirmed markups and auditing).
  - Extended `quotationListQuerySchema` / `listQueue` with `commercialState`, `sectorId`, and `assigneeUserId` filters plus `customerName`/`sectorName` queue fields.
- **Customer Quotation PDF Redaction (`boq-reference-v6-customer`, supersedes 2026-10-31 PDF columns)**:
  - Bumped `quotationPdfTemplateVersion` to `boq-reference-v6-customer`. Already-issued historical PDF snapshots keep their stored bytes untouched.
  - Removed `Supply`, `Installation`, `Markup`, and `Miscellaneous` columns/values/rate notes from `quotation.template.ts`, rendering 7 clean customer-facing columns (**Sr. No.**, **Description / Specification**, **Make / Model**, **Unit**, **Qty**, all-inclusive **Unit Rate**, **Amount**).
  - Retained the full 11-column cost breakdown inside internal ERP views and `quotation.excel.ts`.
- **Frontend UX Overhaul (`client/src/features/engineering/`)**:
  - Overhauled `BoqWorkspacePage.tsx` and added `BoqAddItemPopover.tsx` (`BoqAddItemDialog`): direct inline `<Input>` quantity entry with `Enter` navigation and sticky unsaved-edits bar + `409 Conflict` reload banner, searchable `cmdk` Catalogue Item picker, active Template Switcher dialog (`append`/`replace`), drag-and-drop & up/down row reordering, per-row delete, `<Checkbox>` multi-select with animated floating bulk action bars (Edit Section, Set Quantity, Remove Selected, Bulk Markup %), stale-rate banner + refresh button, and in-workspace search + Section/Category/Quantity/Costing filters.
  - Added in-workspace search & Section/Make/Selection filters to `QuotationWorkspacePage.tsx`, and URL-backed filters (`status`, `commercialState`, `sectorId`, `assigneeUserId`/`designerUserId`) + quick filter chips to `BoqQueuePage.tsx` and `QuotationQueuePage.tsx`.
- **Verification (2026-11-26)**:
  - `npm --workspace @fire-safety/server run db:check` & `db:migrate`: Clean (`0031_nice_menace.sql` applied).
  - `npm run typecheck --workspaces --if-present`: 0 errors (client & server).
  - `npm --workspace @fire-safety/server run lint` & targeted client `oxlint`: 0 errors, 0 warnings in server and all changed client files.
  - `npm --workspace @fire-safety/client run build`: 0 errors.
  - `npm --workspace @fire-safety/server test`: 31/31 test files passing, 142/142 tests passing (including `boq.workflow.test.ts`, expanded `boq.schemas.test.ts`, `quotation.pdf.test.ts`, and `quotation.excel.test.ts`).

## Post-Conversion Opportunity Uploads, Reusable Dropzone, Enhanced Tables/Filters & Last-Editor Audit — 2026-11-26

- **Database Schema & Migration (`server/drizzle/0030_odd_polaris.sql`)**:
  - Added nullable FK `updated_by_user_id` (`users.id`, indexed on `(company_id, updated_by_user_id)`) to both `leads` and `design_jobs`, backfilled existing rows from latest `audit_events` (fallback to `created_by_user_id` / `authorized_by_user_id`), and updated CRM, Engineering, Quotation, and Admin handover repositories/services to persist `updatedByUserId` on every Lead and Design Job change.
  - Verified with `drizzle-kit check` and applied cleanly via `drizzle-kit migrate`.
- **Backend Filters & Opportunity Detail API**:
  - Expanded `GET /api/v1/crm/leads` (`leadListQuerySchema`) with filters for `stage`, `serviceCategoryId`, `purposeId`, `sectorId`, `source`, `ownerUserId`, `updatedByUserId`, `converted`, `hasDesignJob`, `createdFrom`/`createdTo`, `updatedFrom`/`updatedTo`, expanded search (`phone`, `email`, `source`), sortable `ownerName`/`source`/`createdAt`, plus `ownerName`, `ownerIsOnLeave`, `lastModifiedByName`, `createdByName`, `opportunityId`, `designJobId`, and `GET /api/v1/crm/leads/filter-options`.
  - Expanded `GET /api/v1/engineering/design-jobs` (`designJobListQuerySchema`) with filters for all 12 `status` values, `designerUserId` (`unassigned` or user UUID), `designHeadUserId`, `surveyRequested`, `deadlineState` (`overdue`, `due_soon`, `on_track`, `completed`, `unassigned`), `sectorId`, `serviceCategoryId`, `updatedByUserId`, `authorizedFrom`/`authorizedTo`, `updatedFrom`/`updatedTo`, expanded search, sortable `authorizedAt`/`designDueAt`/`customerName`, plus `customerName`, `sectorName`, `serviceCategoryName`, `lastModifiedByName`, `authorizedByName`, and `GET /api/v1/engineering/design-jobs/filter-options`.
  - Added `GET /api/v1/crm/opportunities/:opportunityId` and enriched `listOpportunities` DTOs with `ownerName`, `siteName`, `leadStage`, `designJobId`, `designStatus`, and `attachmentCount`.
- **Frontend UI & Reusable Upload Architecture**:
  - Created reusable drag-and-drop `FileDropzone` (`client/src/components/FileDropzone.tsx`) supporting controlled queues with `LocalImageThumb` previews and immediate-upload callbacks across `ConvertLeadDialog.tsx`, `OpportunityDocumentsCard.tsx`, `DesignJobPage.tsx` (Survey Draft dialog, `SurveyRevisionCard`, `RevisionCard`), `VendorDetailSheet.tsx`, and `CrmImportDialog.tsx`.
  - Created `OpportunityDocumentsCard.tsx` (`client/src/features/crm/OpportunityDocumentsCard.tsx`) enabling post-conversion Opportunity Document uploads, image thumbnail previews, and downloads inside `LeadWorkPanel.tsx` (when `lead.opportunityId` is present), `OpportunitiesPage.tsx` (new row-click `OpportunityDetailSheet`), and `DesignJobPage.tsx`.
  - Widened and redesigned `ConvertLeadDialog.tsx` (`sm:max-w-5xl lg:max-w-6xl`, two-column layout, duplicate-customer alert, existing customer summary preview, and drag-and-drop document queue).
  - Upgraded `ListToolbar.tsx` (`quickFilters`, dismissible `activeChips`, wider filter Sheet) and overhauled `LeadsPage.tsx` and `DesignJobsPage.tsx` tables, filter sheets, and last-modified-by displays.
- **Verification (2026-11-26)**:
  - `npm --workspace @fire-safety/server run db:check` & `db:migrate`: Clean (`0030_odd_polaris.sql` applied).
  - `npm run typecheck --workspaces`: 0 errors.
  - `npm --workspace @fire-safety/server run lint`: 0 warnings, 0 errors across 150 files.
  - `npm --workspace @fire-safety/client run build`: 2,775 modules transformed, built in 5.87s.
  - `npm --workspace @fire-safety/server test`: 30/30 test files passing (135/135 tests, including filter schema validation and updated actor tracking assertions).

## Workflow Loopbacks, Strict Project-Start Gate, Opportunity Attachments & Employee Leave Handover — 2026-11-26

- **Superseding Confirmed Decisions**:
  - **Strict Quotation-Acceptance Gate (Supersedes D21, B-06, B-22)**: A project can ONLY be started after both a customer-approved CAD design revision AND a formally **Accepted** quotation revision exist for the opportunity (`409 Conflict` with `missingRequirements: ['accepted_quotation']` otherwise).
  - **Opportunity Attachments & Pre-filled Conversion**: Raw Lead file uploads are disabled (`409 LEAD_ATTACHMENTS_DISABLED`; historical `lead_attachments` remain readable). Lead → Opportunity conversion (`POST /crm/leads/:id/qualify` & `/convert`) accepts pre-filled Customer/Contact/Site creation or existing customer linking alongside multi-file PDF/JPEG/PNG uploads stored in `opportunity_attachments`, readable and previewable/downloadable by assigned Design Heads and Design Engineers.
  - **End-to-End Status Loopbacks**:
    - Design Customer Abandonment (`abandoned` with evidence + `lossReason`) marks `design_jobs` as `abandoned`, cancels pending `engineering.design_deadline` `outbox_jobs`, marks Lead & Opportunity `lost`, and notifies sales and design staff.
    - Manual Lead `lost` / `on_hold` / `resume` transactionally cancels/pauses/resumes linked Opportunity commercial state and active `design_jobs` (cancelling or re-enqueuing design deadline alerts; `outboxWorker.ts` skips `paused`/`cancelled`/`abandoned` jobs).
    - Quotation Decline requires `leadOutcome` (`keep_negotiating`, `mark_lost`, `put_on_hold`) and updates Lead, Opportunity, and active Design Job accordingly.
  - **Employee Leave & Task Reassignment Handover**: Admins/managers can load active workload (`GET /api/v1/admin/employees/:id/active-workload`), mark an active employee On Leave (`POST /api/v1/admin/employees/:id/leave-handover`), atomically reassign selected Leads, Reminders, Design Head/Engineer jobs (preserving `designerAssignedAt`, `designDueAt`, and `bufferExtensionsUsed`), and pending BOQ reviews while enforcing non-admin self-approval checks, and record `task_reassignment_logs`, `audit_events`, and covering notifications (`POST /api/v1/admin/employees/:id/return-from-leave` clears leave).
- **Database Schema & Migration (`server/drizzle/0029_curved_edwin_jarvis.sql`)**:
  - Added `abandoned` to `design_customer_decision` enum.
  - Added `opportunity_attachments`, `task_reassignment_logs`, `users` leave columns (`is_on_leave`, `leave_start_date`, `leave_end_date`, `covering_employee_id`, `leave_reason`), `leads.previous_stage`, `opportunities.previous_commercial_state`, and `design_jobs` `previous_status`, `closed_reason`, `closed_at` + expanded `design_jobs_status_valid` CHECK (`paused`, `cancelled`, `abandoned`).
  - Verified with `drizzle-kit check` and applied cleanly with `drizzle-kit migrate`.
- **Frontend UX Updates**:
  - Added `ConvertLeadDialog.tsx` (`<Sheet>` with RHF + Zod, pre-filled customer/contact/site fields, debounced duplicate detection, and multi-file upload), disabled raw Lead uploads in `LeadWorkPanel.tsx`, added Opportunity / Client Documents card with sandboxed preview dialog in `DesignJobPage.tsx`, added Lead Hold/Resume/Lost & Design Abandonment & Quotation Decline `leadOutcome` controls, gated `StartProjectDialog.tsx` on `acceptedQuotation`, and added `LeaveHandoverSheet.tsx` + `On Leave` badges in `EmployeesPage.tsx` and assignment selectors.
  - Added site survey image uploads inside the "Create Site Survey Draft" dialog and `SurveyRevisionCard` for both assigned Design Engineers and Design Heads (`server/src/modules/engineering/engineering.service.ts`, `client/src/features/engineering/DesignJobPage.tsx`), added shared `LocalImageThumb` + `UploadedFilePreviewDialog` (`client/src/components/ImagePreview.tsx`) so uploaded images render actual thumbnails and click-to-enlarge previews instead of plain filenames across Survey Revisions, Opportunity Documents, Legacy Lead Attachments (`?inline=1` in `crm.routes.ts`), `ConvertLeadDialog.tsx`, and Vendor Documents (`GET /api/v1/masters/vendors/:id/documents/:documentId/download` + `VendorDetailSheet.tsx`).
- **Demo Seed Refresh & Verification (2026-11-26)**:
  - Updated `server/src/scripts/resetDemo.ts` (clears leave flags before removing `DEMO-%` users) and `server/src/scripts/seedDemo.ts` (adds `DEMO-DE2`/`DEMO-DH2` covering staff + valid sample PNG files on Opportunity Documents and Survey Revisions), then ran `npm --workspace @fire-safety/server run reset:demo` and `npm --workspace @fire-safety/server run seed:demo` cleanly (10 demo users, 3 customers, 28 lead fixtures, 22 opportunities, 21 design jobs, 1 survey draft, 2 projects).
  - `npm run typecheck --workspaces`: 0 errors across `@fire-safety/client` and `@fire-safety/server`.
  - `npm --workspace @fire-safety/server run lint`: 0 warnings, 0 errors across 150 files (`oxlint src`).
  - `npm --workspace @fire-safety/server test`: 30/30 test files passing (133/133 tests, including `crm.workflow.test.ts`, `engineering.loopbacks.test.ts`, `admin.leave.test.ts`, `project.service.test.ts`, and `app.test.ts` with loopback binding enabled).
  - `npm --workspace @fire-safety/client run build`: 2,773 modules transformed, built production bundle cleanly in 6.21s.
  - Also reconciled stale `phase.md` table entry for P6 (already implemented locally on 2026-11-11).

## Phase 8: Quality, Inspection, Snag Lists & Statutory Handover — 2026-11-23

- **Context & Invariants (Invariant 10)**:
  - Implemented Phase 8 per `phase.md`, `rules.md`, and `architechture.md`: Site Quality Inspections, Standard Checklist Templates, Protocol Test Reports (Hydrostatic, Sounder dB, Detector Response), Punch Item / Snag List Tracking, and Statutory Handover Compliance.
  - Enforced Invariant 10: The Fire Department Clearance Certificate, Fire Department NOC, and client Practical Completion Document are mandatory accepted evidence; no default waiver or invented issuer is permitted.
  - Operational completion requires zero open critical/major punch items and all 3 statutory certificates uploaded and accepted.
  - Commercial closure remains independent and requires prior operational completion.
- **Database Schema & Migrations (`server/drizzle/0028_smart_morg.sql`)**:
  - `quality_checklist_templates`: Checklist definitions with categories (`hydrant_piping`, `fire_alarm`, `sprinkler_system`, `fire_pump`, `extinguishers`, `general`), acceptance criteria, and JSON item matrices.
  - `quality_inspections`: Formal site quality inspections with atomic `inspection_number` (`INS-YYYY-XXXXX`), categories, inspection dates, witness names, checklist item results (`pass`, `fail`, `na`), summary remarks, and reviewer sign-offs.
  - `quality_test_reports`: Protocol test certificates (`TR-YYYY-XXXXX`) for `hydrostatic_pressure`, `flushing`, `smoke_detector_response`, `sounder_db_level`, `insulation_resistance`, `pump_flow_head`, and custom parameters JSON with verified URLs.
  - `project_punch_items`: Site defect/snag registry (`PCH-YYYY-XXXXX`) tracking severity (`critical`, `major`, `minor`), status (`open`, `assigned`, `rectified`, `verified_closed`, `cancelled`), assignees, due dates, defect photos, rectification notes/photos, and independent closure remarks.
  - `project_handover_records`: Handover status tracking the 3 mandatory statutory documents:
    1. Fire Department Clearance Certificate (number, issuer, date, file URL, status: `pending`, `uploaded`, `accepted`, `rejected`)
    2. Fire Department NOC (number, issuer, date, expiry date, file URL, status)
    3. Practical Project Completion Document (number, client signatory name, date, file URL, status)
       Plus operational completion gate (`operational_completion_date`, certifier, notes) and independent commercial closure gate (`commercial_closure_date`, settlement notes).
  - Applied migration `0028_smart_morg.sql` to PostgreSQL.
- **Backend Architecture & Security (`server/src/modules/quality/`)**:
  - Permissions added to `permissionCatalog`:
    - `project.quality.read`, `project.quality.manage`, `project.quality.review`, `project.punch_item.manage`, `project.punch_item.close`, `project.handover.manage`, `project.handover.certify`, `project.closure.execute`.
  - Roles mapped: `project_manager`, `design_head`, `management`, and `system_admin`.
  - Invariants strictly enforced:
    - Operational Completion Gate: blocked if Clearance Certificate, Fire Dept NOC, or Completion Document is missing or not accepted.
    - Zero Critical/Major Snags Gate: blocked if any critical or major punch item remains in `open`, `assigned`, or `rectified` status.
    - Independent review / anti-self-approval: inspectors cannot sign off their own inspection, testing engineers cannot verify their own reports, and authors/assignees cannot close their own punch items unless administrator (audited administrator override per 2026-10-30 policy).
    - Commercial closure remains independent and requires prior operational completion.
  - Unit tests in `server/src/modules/quality/quality.service.test.ts` (11/11 passing).
- **Frontend Architecture & UX (`client/src/features/projects/quality/`)**:
  - `client/src/api/quality.ts`: Typed DTOs, TanStack query options, and mutation functions.
  - `client/src/features/projects/quality/InspectionsTab.tsx`: Inspections directory, "Schedule Inspection" dialog with category and template selector, "Fill Checklist" dialog with pass/fail/na actions and remarks, and "Sign Off" dialog.
  - `client/src/features/projects/quality/TestReportsTab.tsx`: Test certificates directory, "Log Test Report" dialog with dedicated hydrostatic pressure (bar, duration, drop) and sounder dB parameters, and certificate links.
  - `client/src/features/projects/quality/PunchItemsTab.tsx`: Snag list with severity and status filters, "Log Punch Item" dialog, "Rectify" dialog with notes and photos, and "Verify & Close" dialog.
  - `client/src/features/projects/quality/HandoverTab.tsx`: Three statutory certificate cards with update/upload dialogs, Operational Completion Gate card with real-time readiness checklist and "Certify Operational Completion" action, and independent Commercial Settlement closure card.
  - `client/src/features/projects/ProjectPage.tsx`: Integrated multi-tab workspace across Overview, Tasks, DPR, Delays, Variations, Expenses, Inspections, Tests, Punch List, and Handover.
- **Demo Fixtures Seeded (`server/src/scripts/seedDemo.ts`)**:
  - Populated Alpha Towers (`procurementProject`) with:
    - 2 Checklist Templates (`TPL-HYD-01` Hydrant Riser, `TPL-ALM-01` Fire Alarm).
    - 1 Passed Inspection (`INS-2026-00001` for Tower A Shaft 1 Wet Riser).
    - 1 Verified Hydrostatic Test Report (`TR-2026-00001` - 10.5 bar for 2 hrs with 0.04 bar drop).
    - 2 Punch Items (`PCH-2026-00001` major verified closed, `PCH-2026-00002` minor assigned).
    - 1 Handover record with accepted Clearance, NOC, and Completion Document ready for operational completion certification.
- **Verification & Status**:
  - `npm --workspace @fire-safety/server run typecheck`: 0 errors.
  - `npm --workspace @fire-safety/server run lint`: 0 errors, 0 warnings across 146 files.
  - `npm --workspace @fire-safety/server test`: 26/26 test files passing (117/117 tests passing, including 11/11 quality invariant tests and 6/6 foundation app tests).
  - `npm --workspace @fire-safety/client run build`: Built production assets cleanly in 7.62s.
  - PostgreSQL database migrated and seeded.

## Phase 7: Project Execution, Daily Progress Reports & Site Variations — 2026-11-11

- **Context & Scope**:
  - Implemented Phase 7 per `phase.md`, `rules.md`, and `architechture.md`: Project Execution, Milestones, Weighted Tasks, Daily Progress Reports (DPR), Site Delay Notices, Scope Variations, and Petty Expenses.
  - Ensures project managers can plan milestones and measurable tasks, site engineers can log daily manpower, equipment, and progress, and customer changes trigger technical impact review before revising the commercial baseline.
- **Database Schema & Migrations (`server/drizzle/0027_famous_the_initiative.sql`)**:
  - `project_milestones`: Project milestone checkpoints with target/actual dates, status (`pending`, `in_progress`, `completed`, `delayed`), billing percentages, and order index.
  - `project_tasks`: Execution tasks linked to milestones with planned/actual dates, assignees, status (`not_started`, `in_progress`, `completed`, `blocked`), progress % (0-100), weightages, and obstacle reasons.
  - `daily_progress_reports`: Audited site log headers with atomic `report_number` (`DPR-YYYY-XXXXX`), `report_date`, site engineer assignee, status (`draft`, `submitted`, `approved`, `returned`), revision number, and review notes. Enforces unique daily report per project per day (`company_id, project_id, report_date`).
  - `daily_report_revisions`: Sequential, immutable revisions storing weather conditions, work summaries, obstacle descriptions, corrective action plans, manpower count/breakdown (JSON), equipment on site (JSON), and site photo references.
  - `daily_report_task_progress`: Task progress advancements recorded during daily reporting, linking back to project tasks and auto-advancing status.
  - `daily_report_material_consumption`: Material installed/consumed on site with unique consumption keys (`${projectId}-${revisionId}-${itemId}`) preventing duplicate consumption on retries.
  - `project_delays`: Delay logs with root cause categories (`client_delay`, `site_access`, `material_unavailability`, `contractor_delay`, `force_majeure`, `design_clarification`, `other`), responsible parties (`customer`, `company`, `vendor`, `third_party`), delay days, target vs revised dates, impact descriptions, mitigation plans, and manager approvals.
  - `project_variations`: Scope deviation registry tracking title, reasons (`customer_request`, `site_condition`, `regulatory_compliance`, `design_optimization`, `error_omission`, `other`), scope delta summaries, schedule/cost impacts, internal design reviews, and customer change order approval snapshots.
  - `project_expenses`: On-site petty expenses with categories (`travel`, `transport`, `local_purchase`, `labour_wages`, `permits`, `miscellaneous`), amounts, receipts, and approval lifecycle.
  - Applied migration `0027_famous_the_initiative.sql` to PostgreSQL.
- **Backend Architecture & Security (`server/src/modules/execution/`)**:
  - Permissions added to `permissionCatalog`:
    - `project.execution.read`, `project.task.manage`, `project.daily_report.create`, `project.daily_report.review`, `project.delay.manage`, `project.delay.review`, `project.variation.create`, `project.variation.review`, `project.variation.approve`, `project.expense.manage`, `project.expense.review`.
  - Roles mapped: `project_manager`, `design_head`, `management`, and `system_admin`.
  - Invariants strictly enforced:
    - Independent review: site engineers cannot approve their own DPR, reported delays, or variations (non-admin self-approval blocked; system administrator override permitted per 2026-10-30 policy).
    - Unique daily report per day prevents duplicate conflicting reports.
    - Return cycle: returned reports can be revised by site engineers into immutable revision $N+1$.
    - Dynamic weighted project progress rollup: $\sum (P_i \times W_i) / \sum W_i$.
  - Unit tests in `server/src/modules/execution/execution.service.test.ts` (6/6 passing).
- **Frontend Architecture & UX (`client/src/features/projects/`)**:
  - `client/src/api/execution.ts`: Typed TypeScript DTOs, TanStack query factories, and mutation functions.
  - `client/src/features/projects/execution/MilestonesTasksTab.tsx`: Overall weighted completion progress bar, milestones cards with billing percentages, task list with quick-progress sliders, and creation dialogs.
  - `client/src/features/projects/execution/DailyProgressReportsTab.tsx`: DPR directory table, "Submit Daily Report" dialog with manpower, equipment, and task linkages, and "View & Review DPR" sheet for managers with Approve and Return actions.
  - `client/src/features/projects/execution/DelaysTab.tsx`: Delay notice log with reason categories, responsible parties, days delayed, "Report Delay" dialog, and "Review Delay" manager action.
  - `client/src/features/projects/execution/VariationsTab.tsx`: Scope deviations registry with delta summaries, cost & schedule impact, "Initiate Variation" dialog, "Design Review" dialog, and "Record Client Order" baseline update dialog.
  - `client/src/features/projects/execution/ExpensesTab.tsx`: Site petty cash and local purchases log with receipts, "Log Expense" dialog, and manager approval action.
  - `client/src/features/projects/ProjectPage.tsx`: Integrated multi-tab workspace across Overview, Milestones & Tasks, DPRs, Delays, Variations, and Expenses.
- **Demo Fixtures Seeded (`server/src/scripts/seedDemo.ts`)**:
  - Populated Alpha Towers (`procurementProject`) with:
    - 4 Milestones (`MS-01` to `MS-04`)
    - 3 Tasks (`TSK-2026-00001` completed, `TSK-2026-00002` in progress, `TSK-2026-00003` blocked with reason)
    - 1 Approved DPR (`DPR-2026-00001`) with full manpower, groover/scaffolding equipment, and progress advance
    - 1 Approved Delay notice (`DEL-2026-00001` for civil contractor slab opening)
    - 1 Approved Variation (`VAR-2026-00001` for basement parking expansion with client acceptance snapshot)
    - 1 Approved petty expense (`EXP-2026-00001` for anchor bolts)
- **Verification & Status**:
  - `npm run typecheck --workspaces`: 0 errors across server and client.
  - `npm --workspace @fire-safety/server run lint`: 0 errors, 0 warnings across 140 files.
  - `npm --workspace @fire-safety/server test`: 25/25 test files passing (107/107 tests).
  - `npm --workspace @fire-safety/client run build`: Built cleanly in 7.67s.
  - PostgreSQL database migrated and seeded.

## Phase 5: Executive & Operational Dashboard Command Center — 2026-11-11

- **Context & Scope**:
  - Implemented the cross-functional operations and executive command center on `DashboardPage.tsx`, bridging the complete P1–P4 operational pilot (CRM, CAD Engineering, Commercial Quotations, Project Register, and Procurement POs/GRN deliveries).
  - Previously, `DashboardPage` only displayed CRM metrics and showed an empty "No business workspace assigned" for engineering or purchasing staff.
- **Frontend Architecture & UX Enhancement (`client/src/features/foundation/DashboardPage.tsx`)**:
  - **Permission-Aware Scoping**: Dynamically grants access across `crm.*`, `engineering.*`, `procurement.*`, and `project.*`.
  - **Executive KPI Matrix**: 8 responsive metric cards displaying real-time counts:
    - Visible CRM leads and pending first contact
    - Scheduled follow-up reminders due
    - Active CAD Design jobs & packages awaiting review
    - Commercial quotations submitted & awaiting customer award
    - Active started projects launched from customer-approved designs
    - Purchase Order approvals queue
    - In-transit partial deliveries
    - Active customer directory
  - **Critical Immediate Action Banner**: Aggregates high-priority pending work across all domains (overdue reminders, design reviews, PO manager approvals, and submitted quotations) with quick-access links.
  - **Operational Tabs**:
    - `Overview`: Cross-functional activity split (CRM pipeline + Procurement commitments and active projects).
    - `CRM & Follow-ups`: Dedicated leads pipeline and chronological reminders timeline.
    - `Design & Quotes`: Active CAD drawing packages with designer assignments, revision numbers, and quotation values.
    - `Procurement & Deliveries`: Purchase orders queue and active delivery fulfillment tracker.
    - `Projects`: Active started projects register with commercial baseline status.
- **Verification & Status**:
  - `npm run typecheck --workspace @fire-safety/client`: 0 errors.
  - `npm run build --workspace @fire-safety/client`: Built 2,757 modules cleanly into production assets (`/dist`) in 6.60s.
  - `npm run typecheck --workspaces`: 0 errors across `@fire-safety/client` and `@fire-safety/server`.

## Master Data: Item & Vendor Excel Bulk Import — 2026-11-11

- **Context & Requirement**:
  - Implemented multi-row staged XLSX bulk validation and import wizard for catalogue items (`/masters/items`) and operational vendors (`/masters/vendors`).
  - Followed strict two-phase staging architecture: Stage & Preview (validating headers, formula rejection, foreign key lookups, and duplicate detection) -> Review validation table -> Transactional Commit of valid rows.
- **Database Schema & Migrations (`server/drizzle/0025_dazzling_hemingway.sql`)**:
  - Created enums:
    - `master_import_type`: `items`, `vendors`
    - `master_import_batch_status`: `staged`, `committing`, `completed`, `cancelled`
    - `master_import_row_status`: `valid`, `invalid`, `created`, `failed`
  - Created tables:
    - `master_import_batches`: Company-scoped audit batch with `original_name`, `storage_name`, `checksum_sha256`, `total_rows`, `valid_rows`, `invalid_rows`, row version, and timestamps.
    - `master_import_rows`: Row-level tracking with 1-based `row_number`, raw `payload` JSON, `issues` and `warnings` arrays, execution `status`, `created_record_id`, and `result_message`.
- **Backend Architecture & Security**:
  - `server/src/modules/masters/masters.imports.ts`:
    - `buildMasterImportTemplate(type)`: Generates branded `.xlsx` download with frozen headers, required markers, column widths, and realistic sample data rows.
    - `readMasterImportWorkbook(type, filePath)`: Strictly rejects formula injection (`ExcelJS.ValueType.Formula`), enforces 500 data row caps, normalizes headers, and skips empty rows.
  - `server/src/modules/masters/masters.repository.ts`:
    - Added batch management (`createImportBatch`, `findImportBatch`, `claimImportBatch`, `listImportRows`, `markImportRowFailed`, `markImportRowCreated`, `completeImportBatch`).
    - Added fast in-memory resolution lookups (`listActiveCategories`, `listActiveUnits`, `listActiveFamilies`, `listActiveBrands`, `findActiveItemByCode`, `findVendorByCode`, `findVendorByDisplayName`).
  - `server/src/modules/masters/masters.service.ts`:
    - `assertImportPermission()`: Enforces `procurement.item.manage` or `procurement.vendor.manage` with audited administrator override.
    - `stageImport()`: Multi-column validation for items (code regex, name lengths, category resolution, unit resolution, family and brand links, initial rate decimal) and vendors (name lengths, vendor types, GSTIN format & uniqueness, PAN format, primary contact method required check).
    - `commitImport()`: Optimistic claim lock; per-row transactional commit inserting `items` (with optional `itemBrandOfferings` and base `itemRateVersions` if initial rate provided) and `vendors` (with primary `vendorContacts` and default `vendorAddresses`). Failed rows recorded without aborting the entire workbook.
  - `server/src/modules/masters/masters.routes.ts`:
    - `GET /api/v1/masters/imports/:type/template`: Template download endpoint.
    - `POST /api/v1/masters/imports/:type/stage`: Authenticated, CSRF-guarded multipart upload (5MB max).
    - `GET /api/v1/masters/imports/:id`: Batch status and preview fetch.
    - `POST /api/v1/masters/imports/:id/commit`: Batch execution endpoint.
- **Frontend Architecture & UX**:
  - `client/src/api/masters.ts`: Added `MasterImportBatch`, `MasterImportRow`, and API functions `downloadMasterImportTemplate`, `stageMasterImport`, and `commitMasterImport`.
  - `client/src/features/masters/MasterImportDialog.tsx`: Two-stage dialog supporting download template, file upload, live progress, batch metrics badges (total, valid, invalid, created, failed), preview table highlighting row errors and warnings, and partial valid row commit button.
  - `client/src/features/masters/MasterDataPage.tsx`: Integrated "Import items" button on `/masters/items` and "Import vendors" button on `/masters/vendors` directly alongside the existing Add and WhatsApp buttons. Query invalidation auto-refreshes data tables upon commit.
- **Verification & Status**:
  - `server/src/modules/masters/masters.imports.test.ts`: 3/3 tests passing.
  - `npm run typecheck --workspaces`: 0 errors across server and client.
  - `npm run lint --workspace @fire-safety/server`: 0 errors, 0 warnings.
  - `npm run build --workspace @fire-safety/client`: Built cleanly in 6.27s.
  - `npm run build --workspace @fire-safety/server`: Built cleanly with `tsc -p tsconfig.build.json`.

## Phase 4: Purchase Orders (PO) & Goods Receipts (GRN) Lifecycle — 2026-11-04

- **Context & Scope**:
  - Implemented Phase 4 Checkpoints 3 & 4 covering the complete procurement order issuance, immutable revisions, PDF generation, site delivery tracking, and receiving inspection workflow.
  - Procurement pilot tracks PO line deliveries, inspection, rejection, and returns. Warehouse inventory ledger/reservations/consumption remain later (P6). Receipt totals are not presented as stock on hand. Tally remains the accounting source during pilot.
- **Database Schema & Migrations (`server/drizzle/0024_romantic_venom.sql`)**:
  - Created enums: `purchase_order_status` (`draft`, `pending_approval`, `approved`, `issued`, `partially_delivered`, `delivered`, `closed`, `cancelled`), `purchase_order_revision_status` (`draft`, `submitted`, `approved`, `issued`, `superseded`, `cancelled`), and `goods_receipt_status` (`draft`, `inspected`, `accepted`, `partially_rejected`, `rejected`).
  - Created tables:
    - `purchase_orders`: Company-scoped, project and vendor linked, with atomic `po_number`, payment/delivery terms, subtotal/tax/grand totals, currency validation, and row-version optimistic concurrency.
    - `purchase_order_revisions`: Sequential revisions starting at `R00`, tracking preparer, submitter, approver, approval notes, issued timestamp, private PDF storage ID, and SHA-256 integrity checksum. Mandatory non-empty change reason enforced for amendments (`R01+`).
    - `purchase_order_lines`: Exact line items with item snapshots, approved brand/make, 4-decimal quantity, unit rate, tax breakdown, line total, and real-time accumulated `received_quantity`, `accepted_quantity`, and `rejected_quantity`.
    - `goods_receipts`: Tracks inbound shipments with atomic `grn_number`, vendor challan number/date, receiving user, transporter, vehicle number, and status.
    - `goods_receipt_lines`: Line shipments with delivered quantity, inspected accepted vs rejected quantities (`delivered >= accepted + rejected`), and mandatory rejection reason when `rejected_quantity > 0`.
  - Cleaned migration 0024 and applied to local PostgreSQL (`drizzle-kit migrate` & `drizzle-kit check` PASS).
- **Backend Architecture & Security**:
  - `server/src/core/security/permissions.ts`: Added `procurement.purchase_order.*` (`read`, `create`, `approve`, `issue`, `amend`) and `procurement.goods_receipt.*` (`read`, `manage`, `inspect`). Independent approval invariant enforced (no self-approval for non-administrators, audited overrides for administrators).
  - `server/src/modules/procurement/purchaseOrder.service.ts`:
    - `createFromRequisition()`: Generates an authoritative PO directly from a selected vendor offer, carrying forward normalized rates, catalogue brand/make, and technical specifications.
    - `createDirect()`: Supports direct commercial purchase order creation against project scope.
    - `submitRevision()`, `approveRevision()`: Enforces contributor tracking and approval state transitions.
    - `issuePurchaseOrder()`: Renders signed commercial PDF via Puppeteer in isolated Chrome context (`purchaseOrder.template.ts`, `purchaseOrder.pdf.ts`), stores private artifact, computes SHA-256 checksum, and transitions PO to `issued`.
    - `amendPurchaseOrder()`: Creates next immutable revision `R(n+1)` with mandatory audit change reason, preserving all historical issued baselines.
    - `createGoodsReceipt()`, `inspectGoodsReceipt()`: Records shipments, updates line received/accepted/rejected balances, and advances PO status to `partially_delivered` or `delivered`.
  - `server/src/modules/procurement/purchaseOrder.routes.ts`: Mounted at `/api/v1/procurement/purchase-orders` and `/api/v1/procurement/goods-receipts/:grnId/inspect`.
- **Frontend Architecture & UI Components**:
  - `client/src/api/purchaseOrders.ts`: Typed TypeScript DTOs and TanStack Query options/factories (`purchaseOrdersQuery`, `purchaseOrderWorkspaceQuery`, mutations).
  - `client/src/components/ui/tabs.tsx`: Accessible Radix UI tab primitive.
  - `client/src/features/procurement/PurchaseOrdersPage.tsx`: Directory view utilizing `ServerDataTable`, `ListToolbar`, status filtering (`draft`, `pending_approval`, `approved`, `issued`, `partially_delivered`, `delivered`, `closed`, `cancelled`), tabular-nums grand totals, and deep links.
  - `client/src/features/procurement/PurchaseOrderWorkspacePage.tsx`: Full operational workspace with header status badges, action dialogs (submit, approve, issue PDF, amend, cancel), Line Items tab with real-time fulfillment progress bar and status tags, Goods Receipts & Inspection tab with line-by-line inspection cards, and Revision History timeline.
  - `client/src/features/procurement/GoodsReceiptSheet.tsx`: Side-sheet for receiving shipments with challan details and line delivery inputs.
  - `client/src/features/procurement/RequisitionWorkspacePage.tsx`: Added "Generate Purchase Order" CTA in the Selection decision card with a dedicated dialog pre-filling vendor and commercial terms.
  - `client/src/app/App.tsx` & `client/src/app/AppShell.tsx`: Configured routes (`/procurement/purchase-orders`, `/procurement/purchase-orders/:poId`) and sidebar navigation.
- **Demo Seeding & Automated Verification**:
  - `server/src/scripts/seedDemo.ts`: Seeded `DEMO-PO-001` (partially delivered with `DEMO-GRN-001` and inspected line items), `DEMO-PO-002` (approved ready to issue), and `DEMO-PO-003` (draft direct PO).
  - `npm run seed:demo --workspace @fire-safety/server`: Exit code 0.
  - `npm run typecheck --workspace @fire-safety/server`: 0 errors.
  - `npm run lint --workspace @fire-safety/server`: 0 errors, 0 warnings.
  - `npm run test --workspace @fire-safety/server`: 22/22 test files, 92/92 tests passed.
  - `npm run typecheck --workspace @fire-safety/client`: 0 errors.
  - `npm run lint --workspace @fire-safety/client`: 0 errors, 0 warnings.
  - `npm run build --workspace @fire-safety/client`: Built cleanly in 9.22s.

- **Context & Requirement**:
  - Previously, brand/make in RFQ offer recording and vendor price inquiries required raw, free-form text input (`brandOffered: string`), even though item brands/makes (`brands`, `item_brands`, `item_brand_offerings`) were already systematically defined in Master Data.
  - _User Requirement_: "since we have defined brand/make of an item previously in items, why dont we just use them in PO for vendors to select".
- **Backend Architecture & Domain Enrichment**:
  - `server/src/modules/procurement/procurement.repository.ts`:
    - Added `listBrandsForItems(companyId, itemIds)` querying approved brands associated with catalogue items via `item_brands` and `brands`, joined with `item_brand_offerings` to extract `name`, `code`, `model` (`manufacturerModel`), `sku` (`manufacturerSku`), and `isPreferred`.
  - `server/src/modules/procurement/procurement.service.ts`:
    - In `get(principal, requisitionId)`, batched demand item IDs from `rfqLines`, invoked `listBrandsForItems`, and dynamically attached `eligibleBrands: EligibleBrand[]` to each RFQ line.
  - `server/src/modules/procurement/priceInquiry.service.ts`:
    - Implemented `enrichInquiryItemsWithBrands(items, companyId)` to dynamically fetch and attach approved catalogue makes to inquiry lines.
    - Both internal `getInquiry` and public self-fill `getPublicInquiry` now return lines enriched with `eligibleBrands`, enabling both internal buyers and external vendors to view and select from catalogue makes.
  - `server/src/modules/procurement/priceInquiry.schemas.ts`:
    - Enriched `inquiryItemSchema` and response models with `brandOffered` and `eligibleBrands`.
- **Frontend Architecture & UX Enhancement**:
  - `client/src/api/procurement.ts` & `client/src/api/priceInquiry.ts`:
    - Added `EligibleBrand` type (`{ id, name, code, model, sku, isPreferred }`).
    - Extended `RfqLine` and `InquiryItem` with `eligibleBrands?: EligibleBrand[]` and `brandOffered?: string`.
  - `client/src/features/procurement/RequisitionWorkspacePage.tsx`:
    - Replaced free-text brand entry in `ActionDialog` (when `modal === "offer"`) with a smart dropdown selecting from `line.eligibleBrands` (decorated with `★ (Preferred)` indicator and model name) plus an `"Other / Alternative brand..."` option.
    - Selecting an approved make automatically sets technical equivalence to `'equivalent'`.
    - Selecting `"Other / Alternative brand..."` reveals a custom input and defaults equivalence to `'deviation'`.
    - `PriceInquirySheet` now passes `itemId` and pre-populated `eligibleBrands` from requisition lines.
  - `client/src/features/procurement/PublicPriceSubmissionPage.tsx`:
    - Upgraded the public vendor quotation form (`/vendor-quote/:token`) with the brand/make selector.
    - Renders approved catalogue brands as a styled dropdown; selecting an approved brand defaults to preferred/standard offerings, while custom alternative makes toggle an open input field.
  - `client/src/features/procurement/PriceInquirySheet.tsx`:
    - Automatically snapshots `item.brands` into `eligibleBrands` when catalogue items are added.
    - Displays approved makes badges (`Approved makes: Sentinel, Velocity`) directly on line-item cards.
- **Verification & Status**:
  - `npm run typecheck --workspace @fire-safety/server`: 0 errors.
  - `npm run typecheck --workspace @fire-safety/client`: 0 errors (`tsc -b` passed).
  - `npm run lint --workspace @fire-safety/client`: 0 errors across all files.
  - `npm run build --workspace @fire-safety/client`: Built 2,750 modules cleanly into `/dist` in 7.20s.
  - `npm run test --workspace @fire-safety/server -- src/modules/procurement/`: 2 suites, 10 tests passed.
  - `npm run test --workspace @fire-safety/server -- src/app.test.ts`: 6 tests passed.
  - `npm run seed:demo --workspace @fire-safety/server`: Seed completed cleanly with 0 errors.

## Removal of Technical Reviews Requirement & PO / Price Inquiry Data Seeding — 2026-11-03

- **Technical Reviews Requirement Removed**:
  - _User Decision_: "we dont require technical reviews".
  - _Backend Service (`server/src/modules/procurement/procurement.service.ts`)_: In `selectOffer()`, removed the blocking requirement that technical deviations or unknown equivalence lines must await engineering design-head approval before offer selection. Purchase managers can now directly select compliant offers with full commercial discretion without being blocked by technical substitution review queues.
  - _Frontend Navigation (`client/src/app/AppShell.tsx`)_: Removed the "Technical reviews" (`/procurement/substitution-reviews`) link from the procurement navigation group in the sidebar.
  - _Requisition Workspace (`client/src/features/procurement/RequisitionWorkspacePage.tsx`)_:
    - Removed the "Technical review pending" destructive badge on vendor offer cards, replacing it with an informational `<Badge variant="outline">Alternative offered</Badge>` when substitutions exist.
    - Removed `" · technical review pending"` from the select offer dropdown list, allowing immediate selection.
    - Updated modal guidance text to reflect that lowest price is not mandatory without claiming technical deviations remain blocked.
    - Cleaned up unused variable declarations (`pendingTechnical`, `rejectedTechnical`) to maintain 0 linter warnings.
  - _Test Suite (`server/src/p4-procurement.integration.test.ts`)_: Updated integration test assertion to reflect the removal of the 409 Conflict check on offer selection with technical substitutions.
- **Seeded Complete PO Data & Price Inquiry Matrix**:
  - _Awarded PO Scenario (`server/src/scripts/seedDemo.ts`)_:
    - Requisition `DEMO-REQ-PO-001` ("Demo awarded purchase order (PO)") seeded with status `'selected'`.
    - RFQ `DEMO-RFQ-PO-001` seeded with status `'selected'` and closed comparisons.
    - Decision recorded in `procurement_selection_decisions` awarding the PO to Sentinel Fire Solutions (`DEMO-VEN-001`) with formal purchase manager selection reason ("Awarded PO: Lowest compliant commercial proposal with 24-month warranty and immediate site delivery.") and signature.
  - _Vendor Price Inquiry Scenario (`DEMO-PRI-001`)_:
    - Seeded `DEMO-PRI-001` ("Q4 Detector & Extinguisher Rate Comparison Inquiry") with 3 equipment demand lines (Addressable Smoke Detectors, 6kg ABC Extinguishers, 65mm MS Fire Pipe).
    - Seeded baseline historical rates in `vendor_price_lists` for both Sentinel (`DEMO-VEN-001`) and FlameTech (`DEMO-VEN-002`).
    - Seeded two invitations in `vendor_price_inquiry_invitations` with status `'responded'`, active tokens, and verified phone numbers.
    - Seeded completed vendor quotation responses in `vendor_price_inquiry_responses` with quoted unit rates, lead times (3–10 days), and notes, providing immediate old-vs-new rate percentage deltas (-3.2%, -3.7%, +1.3%) in `PriceComparisonSheet`.
- **Runtime Error Resolution (`PriceComparisonSheet.tsx`)**:
  - Safely extracted `invitations = data?.invitations ?? []`, `responses = data?.responses ?? []`, `priceListData = data?.priceListData ?? []`, and `inquiryItems = data?.inquiry?.items ?? []` at component level to eliminate any possibility of `TypeError: Cannot read properties of undefined (reading 'filter' / 'map')`.
- **Verification**:
  - `seed:demo`: Executed against PostgreSQL database; created `DEMO-REQ-PO-001`, `DEMO-PRI-001`, 3 invitations, 6 vendor responses, and selection decisions cleanly.
  - `tsc -b` on client: 0 errors.
  - `tsc --noEmit` on server: 0 errors.
  - `oxlint src` on client: 0 errors, 0 warnings across 91 files.
  - `vite build` on client: 2,750 modules transformed cleanly into `/dist`.
  - Server procurement tests (`vitest run src/modules/procurement/`): 2 suites, 10 tests passed.

## Alignment of All Operational Sheets with Updated Sheet Primitive — 2026-11-03

- **Updated Primitive Baseline (`client/src/components/ui/sheet.tsx`)**:
  - `SheetOverlay`: standard 60% black with blur backdrop (`bg-black/60 backdrop-blur-xs duration-300`).
  - `SheetContent`: `shadow-2xl duration-300 ease-in-out data-[state=open]:animate-in data-[state=closed]:animate-out`, with `side="right"` defaulting to `sm:max-w-4xl` and full-width sliding (`data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-right-full`).
  - Styled close button with `<XIcon className="h-4 w-4" />` and hover transitions.
  - `SheetFooter` with `mt-auto flex flex-col gap-2 p-4`.
- **Synchronized Consuming Sheets**:
  - `PriceComparisonSheet.tsx`: Updated `SheetContent` to `side="right" className="w-full sm:max-w-5xl h-full flex flex-col p-0 gap-0"`. Implemented pinned `SheetHeader` with `pr-14` (clearing the close button), scrollable body (`flex-1 overflow-y-auto px-6 py-5`), and pinned `SheetFooter` showing live vendor response tallies with a "Close" button.
  - `VendorDetailSheet.tsx`: Expanded width from `sm:max-w-2xl` to `sm:max-w-4xl h-full flex flex-col p-0 gap-0` to provide proper space for contact lists, bank accounts, documents, and price lists. Added pinned `SheetHeader` (`pr-14`), pinned sub-navigation tabs (`shrink-0`), scrollable body (`flex-1 overflow-y-auto`), and pinned `SheetFooter` displaying the vendor code badge and "Close" action.
  - `ListToolbar.tsx`: Constrained filter sheet to `sm:max-w-md h-full flex flex-col p-0 gap-0` so search/status filters remain a focused right-hand drawer. Added pinned header (`pr-14`), scrollable filter options body, and pinned `SheetFooter` with "Clear filters".
  - `PriceInquirySheet.tsx`: Updated pinned `SheetHeader` to include `pr-14` padding to prevent title/badge overlap with the close button.
- **Verification**: `oxlint` passed with 0 errors and 0 warnings; `vite build` completed cleanly into `/dist`.

## Fix: React Dispatcher / Vite Dependency Cache De-duplication — 2026-11-03

- **Issue**: `TypeError: Cannot read properties of null (reading 'useState')` in `useIsMobile()` at `SidebarProvider` (`sidebar.tsx:36`).
- **Root Cause**: Running `npm install` at root while the Vite dev server had active memory/disk pre-bundles led to mismatched dependency versions (`react.js?v=473db6de` vs `react-dom_client.js?v=af89d65b`). The active rendering dispatcher set by `react-dom` was on a different internal React reference than the one imported by `use-mobile.ts`, leaving `dispatcher` as `null`.
- **Fix**:
  - In `client/vite.config.ts`, added `resolve.dedupe: ['react', 'react-dom']` and `optimizeDeps: { include: ['react', 'react-dom'] }` to enforce a single deduped React instance across all workspace libraries (`framer-motion`, `cmdk`, `radix-ui`, etc.).
  - Purged the stale `.vite` dependency pre-bundle caches (`client/node_modules/.vite` and `node_modules/.vite`).
  - Refactored `client/src/hooks/use-mobile.ts` to use direct named imports `{ useState, useEffect }` from `"react"`.
- **Verification**: `npm run typecheck --workspace @fire-safety/client` passed with 0 errors; `npm run build --workspace @fire-safety/client` built in 5.36s with 0 errors.

## PO Price Inquiry UI/UX Overhaul & Standardized Component Architecture — 2026-11-03

- **Slide-out Sheet (`PriceInquirySheet.tsx`)**:
  - Replaced modal `<Dialog>` with Shadcn's `<Sheet side="right" className="w-full sm:max-w-3xl sm:max-h-none h-full flex flex-col p-0 gap-0 border-l bg-background shadow-2xl">`. Pushes the price inquiry flow to a right-aligned side panel providing 100vh of vertical space without modal claustrophobia.
  - Implemented pinned chrome: fixed `SheetHeader` with inquiry title, step badges, and description; 100vh scrollable body (`flex-1 overflow-y-auto px-6 py-5`); and fixed `SheetFooter` (`px-6 py-4 border-t bg-card shrink-0`) with Save/Cancel/Back action buttons.
  - Maintained 100% backward compatibility via `PriceInquiryDialog.tsx` re-exporting `PriceInquirySheet`.
- **Two-Tier Item Rows**:
  - Redesigned the line item row layout from a cramped 6-column single line to a spacious two-tier card:
    - _Tier 1 (Top)_: Item Name (`flex-1`), Quantity (`w-24`), Unit (`w-24`), and accessible Delete action button wrapped in a Radix `<Tooltip>`.
    - _Tier 2 (Bottom)_: Full-width "Specification / Brand / Model Requirement (optional)" subtly layered underneath with muted styling and placeholder guidance.
- **Framer Motion Micro-Interactions**:
  - Installed `framer-motion@14.9.0` (with `motion-dom` dependencies resolved).
  - Wrapped dynamic line items in `<AnimatePresence initial={false}>` with smooth slide & fade height transitions (`initial={{ opacity: 0, height: 0, y: -8 }}`, `animate={{ opacity: 1, height: "auto", y: 0 }}`, `exit={{ opacity: 0, height: 0, y: -8 }}`) when adding or removing items.
  - Added staggered entrance animations (`staggerChildren: 0.08`, `y: 12 -> 0`) for invited vendor cards.
- **Designed Empty State**:
  - Added a styled dashed empty state (`border-dashed border-2 rounded-xl p-8 text-center bg-muted/10`) featuring `PackageSearch` icon, clear title ("No items in this inquiry yet"), instructional subtext, and prominent CTA ("Add custom item") when `items.length === 0`.
- **Searchable Combobox (`cmdk` + Popover)**:
  - Installed `cmdk@1.1.1` and created repository-owned `client/src/components/ui/command.tsx` and `client/src/components/ui/popover.tsx`.
  - Catalogue Item Combobox: Search and filter 40+ catalogue items by name, code, unit, and specification; selecting an item instantly appends it as a new line item with a toast notification.
  - Vendor Combobox: Search active vendors by company name, vendor code, or trade name; selecting automatically pre-populates the WhatsApp phone number from `vendor.primaryContact.phone`.
- **React Hook Form + Zod Inline Validation**:
  - Replaced manual `useState` and toast-only validation with `useForm` and `useFieldArray` backed by `zodResolver(inquiryFormSchema)`.
  - Flags invalid inputs with red borders (`border-destructive focus-visible:ring-destructive`) and renders inline error messages directly underneath invalid fields (`<p className="text-[11px] text-destructive">`).
- **Shadcn Primitives & Theme Compliance**:
  - Replaced raw `<input type="checkbox">` in `PriceInquirySheet.tsx` and `PriceComparisonSheet.tsx` with repository-owned Shadcn `<Checkbox>`.
  - Accessible icon buttons: All icon-only buttons (`Trash2`, `Copy`, `MessageSquare`, `ExternalLink`, `Send`) wrapped in Shadcn `<Tooltip>` with `aria-label`.
  - Real-time status indicators: Replaced static badges with animated pulsing colored dots (emerald green ping for responded/active, amber ping for sent/pending, slate for draft).
- **Route Error Boundary (`RouteErrorPage.tsx`)**:
  - Built comprehensive `RouteErrorPage` displaying status code, human-readable error title, user actions (Retry / Back to Dashboard), and expandable developer stack trace in `DEV` mode. Wired as `errorElement` in `App.tsx` on root and protected layouts.
- **Verification**:
  - Client and Server TypeScript: `npm run typecheck` passed with 0 errors across both workspaces.
  - Linter: `npm run lint` reported 0 warnings and 0 errors across 91 files (`oxlint`).
  - Production build: `npm run build --workspace @fire-safety/client` built in 6.44s with 0 errors.
  - Server test suite: 20 test files and 83 tests passing (`vitest run`).

## Vendor Price Inquiries with WhatsApp links, self-fill portal, and price comparison — 2026-11-03

- **Database & Migration (`0023_vendor_price_inquiry.sql`)**:
  - Added `vendor_price_inquiries`: sequential inquiry code (`PRI-000001`), title, description, items JSONB snapshot (`itemId`, `itemName`, `itemCode`, `unit`, `quantity`, `specification`), status (`draft`/`active`/`closed`), response due date, creator, company isolation.
  - Added `vendor_price_inquiry_invitations`: per-vendor crypto tokens (64-char), WhatsApp phone number, status (`pending`/`sent`/`responded`/`expired`), MSG91 message ID, timestamps.
  - Added `vendor_price_inquiry_responses`: per-vendor quoted unit rates, currency, lead time days, minimum order quantity, notes, validity date, submitted timestamp.
  - Schema added to `server/src/infrastructure/database/schema/masters.ts` and migrated to Postgres database.
- **Backend Service & API Routes**:
  - `priceInquiry.service.ts` & `priceInquiry.schemas.ts`: sequential code generation, inquiry creation, vendor invitation with token and optional MSG91 WhatsApp dispatch, response submission with automatic sync to `vendorPriceLists` for historical records.
  - Authenticated API router `createPriceInquiryRouter()` at `/api/v1/procurement/price-inquiries`: `GET /`, `POST /`, `GET /:id`, `POST /:id/invite`, `POST /:id/invitations/:invitationId/send-msg91`.
  - Public API router `createPublicPriceInquiryRouter()` at `/api/v1/vendor-price`: `GET /:token` (retrieve inquiry details), `POST /:token/submit` (public vendor rates submission).
  - Extended `msg91WhatsAppService.sendVendorPriceInquiry()` to format and deliver inquiry links via WhatsApp.
- **Frontend UI & Components**:
  - `client/src/api/priceInquiry.ts`: Typed queries and mutations (`priceInquiriesQuery`, `priceInquiryDetailQuery`, `publicPriceInquiryQuery`, `useCreatePriceInquiry`, `useInviteVendor`, `useSendMsg91`, `useSubmitPublicPriceResponse`).
  - `PriceInquiryDialog.tsx`: Multi-step dialog to create an inquiry with items from database catalogue, requisition lines, or custom items, then invite vendors via MSG91 WhatsApp, direct WhatsApp chat link (`wa.me`), or copyable self-fill link.
  - `PublicPriceSubmissionPage.tsx`: Mobile-friendly public submission portal mounted at `/vendor-price/:token` where invited vendors enter quoted unit rates, lead time, MOQ, and specifications with instant validation.
  - `PriceComparisonSheet.tsx`: Sliding side-sheet showing a complete comparison matrix of invited vendors, their quoted unit rates vs previous price list rates on file, percentage delta badges (`New`, `0%`, `+X%`, `-X%`), lead times, notes, and invitation statuses.
  - Integrated into `RequisitionsPage.tsx` and `RequisitionWorkspacePage.tsx`: one-click "Inquire Vendor Prices" from PO demand lines or header toolbar, plus active inquiries list with "View & Compare Prices".
- **Verification**:
  - Root workspace typecheck (`tsc -b` on client and `tsc --noEmit` on server): Passed with 0 errors.
  - Root workspace lint (`oxlint` across 205 files): Passed with 0 warnings and 0 errors.
  - Client production build (`vite build`): Built 2,324 modules into `/dist` cleanly.
  - Server unit tests (`vitest run`): 4 new price inquiry schema unit tests passed. All 19 unit suites (73 tests) passed.

## MSG91 WhatsApp integration, vendor document uploads, and complete catalogue items display — 2026-11-03

- **MSG91 WhatsApp Integration**: Added `Msg91WhatsAppService` in `server/src/infrastructure/notifications/msg91.ts` connecting to MSG91 Outbound WhatsApp Template API with `MSG91_AUTH_KEY`, `MSG91_WHATSAPP_INTEGRATED_NUMBER`, and `MSG91_WHATSAPP_TEMPLATE_NAME` configuration. Added backend endpoint `POST /api/v1/masters/vendors/invitations/:id/send-msg91` with transactional audit logging. Updated `VendorInvitationDialog.tsx` with automated MSG91 delivery, manual fallback to WhatsApp Web/App (`wa.me`), copyable links, and delivery status tracking.
- **Vendor Document Uploads**: Enabled full multi-document upload support across both internal and external onboarding:
  - `PublicVendorRegistrationPage.tsx`: Section 7 allows vendors to attach GST certificate, PAN copy, cancelled cheque/bank letter, product catalogue, and ISO/CE/UL certifications with automated post-submission upload.
  - `VendorFormDialog.tsx`: Added Tab 9 ("Documents") allowing internal employees to attach GST certificate, PAN copy, cancelled cheque, catalogue, and certifications during vendor creation/updating, uploaded automatically upon save.
- **Displaying All Database Items**:
  - `MasterDataPage.tsx`: For `/masters/items`, defaults `pageSize` to 100 so all 44 catalogue items in the database show up immediately without pagination cutoff.
  - `ServerDataTable.tsx` & `masters.schemas.ts`: Expanded page size options to include 200 and 500 (`pageSize: max(500)`).
  - `VendorDetailSheet.tsx`: Added `masterLookupsQuery('items')` catalogue item selector when registering vendor price list items, enabling quick linking of database items with auto-filled names and SKUs.
- **Bugfixes & Synchronization**:
  - `VendorFormDialog.tsx`: Added `useEffect` watching `[open, vendor]` to synchronize form state on modal open/close and vendor change, preventing stale values between Add and Edit operations. Added active bank account banner on the Bank tab.
  - `masters.schemas.ts` & `masters.service.ts`: Updated `vendorUpdateSchema` so `bankAccounts`, `additionalContacts`, and `additionalAddresses` are optional on update instead of defaulting to empty arrays, and guarded deletion so existing bank accounts are preserved when not modified. Masked accounts are never re-submitted.
  - `PublicVendorRegistrationPage.tsx`: Wrapped invitation pre-fill in `useEffect` to prevent state mutation during render.
  - `VendorInvitationDialog.tsx`: Added `useEffect` resetting invitation state upon dialog close.
- **Verification**:
  - Root workspace typecheck (`tsc -b` on client and `tsc --noEmit` on server): Passed with 0 errors.
  - Root workspace lint (`oxlint` across 197 files): Passed with 0 warnings and 0 errors.
  - Server masters unit tests (`vitest run`): Passed with 0 errors.
  - Client production build (`tsc -b && vite build`): Built 2,320 modules cleanly into `/dist`.

## Comprehensive vendor registration, WhatsApp onboarding, price list, and banking details — 2026-11-02

Implemented full vendor registration, dual onboarding (internal employee entry + external WhatsApp self-registration link), masked bank accounts, document vault, and vendor-specific price lists.

### Database & Schema (Migration `0022_sour_owl.sql`)

- Enriched `vendors` with: `tradeName`, `vendorType` (`material_supplier`, `manufacturer`, `distributor_dealer`, `service_provider`, `installation_contractor`, `labour_contractor`, `transport_logistics`, `other`), `supplierCategories` (jsonb array), `website`, `companyDescription`, `gstStatus` (`registered`/`unregistered`), `gstin`, `pan`, `brandsSupplied` (jsonb array), `deliveryLocations`, `typicalLeadTimeDays`, `minimumOrderValue`, `paymentTerms`, `creditPeriodDays`, `creditLimit`, `preferredCurrency`, `assignedBuyerUserId`, `internalNotes`, `approvalStatus` (`draft`, `pending_approval`, `active`, `rejected`), `isArchived`, `approvedByUserId`, `approvedAt`.
- Added child tables:
  - `vendorAddresses`: Supports multiple office/warehouse addresses with type and one default flag.
  - `vendorBankAccounts`: Multi-account support with default flag, account confirmation check, and read masking (`••••••••1234`).
  - `vendorDocuments`: Document vault tracking GST certificate, PAN copy, cancelled cheque, catalogue, certifications.
  - `vendorPriceLists`: Vendor-specific product codes, prices, lead times, and minimum order quantities.
  - `vendorOnboardingInvitations`: Tokenized invitations for WhatsApp self-registration with expiration tracking.
- Added `alternatePhone` to `vendorContacts`.

### Backend API & Services

- Sequential vendor code generation: `VEN-000001` auto-generated sequentially per company.
- Duplicate detection: Checks GSTIN uniqueness (blocks on duplicate registered GSTIN) and flags matching company names or phone numbers with warnings.
- Public Onboarding API (`/api/v1/vendor-onboarding`): Public token-secured endpoints for external vendors (`GET /:token`, `POST /:token/submit`, `POST /:token/documents`) allowing complete form submission and document uploads without credentials.
- Internal Masters API (`/api/v1/masters/vendors`): Extended with `GET /:id` (full vendor detail with masked bank accounts), duplicate checking (`POST /check-duplicates`), WhatsApp invitation creation (`POST /invitations`), archiving (`POST /:id/archive`), approval (`POST /:id/approve`), price list item CRUD, and document management.
- Formatting and validation: Strict Zod schemas enforcing 15-char GSTIN, 10-char PAN, 11-char IFSC, E.164 phone normalization, and bank account number confirmation matching.

### Frontend UI (Shadcn + Radix)

- `VendorFormDialog.tsx`: Multi-section tabbed dialog for internal vendor registration (Basic Details, Primary Contact, Address, Tax & Legal, Supply Details, Commercial & Bank Details). Includes PAN extraction from GSTIN, debounced duplicate checks with warnings, and account confirmation.
- `VendorInvitationDialog.tsx`: WhatsApp registration modal with WhatsApp direct chat link (`https://wa.me/...`) and copyable self-registration URL.
- `PublicVendorRegistrationPage.tsx`: Standalone, mobile-friendly registration portal mounted at `/vendor-registration/:token` for vendors to self-register and upload documents.
- `VendorDetailSheet.tsx`: Comprehensive sliding drawer displaying Overview, multi-contact/address directory, masked bank accounts, price list manager (with item addition and deletion), document attachments, and approval/archive workflows.
- `MasterDataPage.tsx`: Enhanced vendor directory with dedicated columns (Vendor Code, Company Name & Trade Name, Vendor Type badge, Primary Contact, GSTIN status, Approval/Archived status badges, and quick actions: View Details, Edit, Deactivate). Header provides "Invite via WhatsApp" and "+ Add vendor" actions.

### Verification

- Database migrations: `drizzle/0022_sour_owl.sql` applied cleanly to Postgres; `npm run db:check` reports "Everything's fine 🐶🔥".
- Seed check: `npm run seed:demo --workspace @fire-safety/server` passed cleanly.
- Unit & Integration tests: All 85 server tests across 20 suites passed (`vitest run`).
- Code hygiene: `npm run lint` reported 0 warnings and 0 errors across 196 files (both client and server).
- Type safety: `npm run typecheck` passed with 0 errors across both client and server.
- Production build: Client production build (`tsc -b && vite build`) built all 2,320 modules cleanly into `/dist`.

## Corrected quotation PDF and Excel layout — 2026-10-31

Latest user image supersedes the interim seven-column design. Implemented eleven visible columns in both formats: serial, description, make/model, unit, quantity, supply, installation, markup amount, miscellaneous, rate and amount. Common descriptions/specifications have compact size subrows; identical makes share merged cells while distinct selections remain separate. This is presentation-only grouping, not completion of the pending persisted technical-group feature. Percentages remain data-driven: a uniform percentage is the heading; mixed PDF percentages are labelled beside amounts. Markup still excludes miscellaneous and multiplies quantity only once.

Installed/pinned Puppeteer 25.16.0 with compatible Chrome for Testing. `quotation.template.ts` provides escaped/CSP-restricted HTML; `quotation.pdf.ts` uses the bounded isolated browser in `infrastructure/documents/pdfBrowser.ts`. Reuses Chrome with fresh contexts, disables JavaScript, blocks network/local-file reads, bounds concurrent pages/queue/timeouts and closes on idle/normal/forced shutdown. Rendering/storage remain outside DB locks and optimistic issuance/audit/checksum commits are preserved. New template version is `boq-reference-v5-columns`; old issued files are never regenerated. Optional server-local PNG/JPEG logo configuration is documented; the original sharp logo file remains unavailable. Per-revision tagline and recipient contact/phone are now editable through shadcn Document details, with strict API validation and no migration.

The service passes one document DTO to PDF and Excel; `quotation.layout.ts` owns shared common-scope parsing/grouping and numbered-term order. ExcelJS generates the eleven-column Quotation sheet and visible Markup inputs sheet. Exact INDEX/MATCH by frozen revision line number keeps percentage/discount ownership intact under sorting. Numeric cells, cached formulas, four-decimal markup/rate and two-decimal line rounding, section totals and explicit discounts/tax/rounding are retained. Excel's precision limit is checked rather than silently losing digits. Local workbook changes do not modify ERP data. Sample commands support `--excel`, technical PDFs and long-description stress PDFs.

Verification: all 82 server tests in 20 suites passed; both workspace typechecks/lints and production builds passed. The isolated quotation lifecycle passed real Puppeteer preview/issue/download with template metadata, ordinary self-approval denial, admin override and historical revision handling. Earlier in this same implementation, the isolated seed lifecycle passed real PDF files/checksums and repeat-run preservation, and all four focused Edge tests passed including new document fields. Corrected PDF content/bounds/footer checks passed for the 39-item four-page priced sample, three-page technical redaction and five-page long-description stress sample. All four priced pages were visually inspected; Excel main/input views were rendered and reviewed with Artifact Tool. Spreadsheet recalculation verified the 100 mm reference pipe at 0%, 10%, 20% (33,360 / 36,636 / 39,912), corresponding grand totals (934,545.20 / 937,821.20 / 941,097.20), no formula errors, and correct product association after reversing input-row order. Native Microsoft Excel opening was not tested. A production dependency audit surfaced existing unrelated advisories (including Express/Multer/Zod/ExcelJS chains); no broad dependency fixes were applied during this scoped format change.

Review artifacts: `output/pdf/quotation-reference-preview.pdf` and `outputs/01a11c7c-609d-78c1-b9fc-2a36f429ff7c/quotation-reference-preview.xlsx`. Reference company/customer wording in the sample is explicitly a demo and does not change company configuration. README/design/architecture/PRD/phase notes reflect the corrected reference. No development/production schema migration, business-data reset, reissue, deployment or Git commit was performed. Next: use Preview PDF/Excel in a current quotation, or copy/create a new revision to issue the new layout; original issued downloads retain their historical format. Catalogue import/template matching/group persistence/bulk markup and P4 PO work remain separate backlog items.

## Complete reference catalogue and current demo checkpoints — 2026-10-31

Updated `server/src/scripts/seedDemo.ts` with `demoCatalogue.ts`, `demoQuotationCheckpoints.ts` and a vendored `data/boq-reference.json` fixture. The supplied BOQ workbook was read using the spreadsheet runtime: all 39 billable variants, 30 reference families, three source sections, quantities, units, full scope, structured specifications and 13 listed makes are retained with source row numbers/SHA-256. Headings, totals and source customer/bank data are excluded. IS-standard-only/service items stay unbranded. Alternate make/model rates, model/SKU identifiers and January/October 2026 effective dates are explicitly synthetic; source blank miscellaneous and labour-only supply assumptions are documented. The original workbook and Downloads paths are not runtime seed dependencies.

Sixteen independent `DEMO-LATEST-*` scenarios cover head-only assignment, two-day design clock, one/three used buffers, overdue work, design customer decision, quantity draft/submission, frozen-rate markup entry, purchase/admin BOQ reviews, purchase quotation draft/details/terms, issued/accepted/declined quotations, post-acceptance payment plans and administrator-contributed review. Full-reference BOQs/quotations include all 39 technical lines, independent approved offering options and the source's three document sections. Four new issued DEMO PDFs are generated through the real service outside database locks, with checksums/private storage and audited issue/customer-decision/plan transitions. Initialization has a durable completion marker and can resume after interruption without replaying tested history. Design prerequisites remain explicitly synthetic file-free fixtures; use the existing upload scenario for real multi-file CAD/PDF testing.

Seed reruns no longer overwrite historical rate versions or existing quotation line snapshots, or rewind design/BOQ states. Added an advisory transaction lock, retained decimal calculations and corrected stale example notifications. Sector templates now include applicable reference items and retain document sections separately from catalogue categories. README documents every new starting point and correct purchase preparation / post-acceptance plan timing.

Verification: all 69 server unit tests in 19 suites passed outside the Windows sandbox after its temporary-module ENOENT failures; server typecheck/lint/build passed. `npm run test:seed:local` passed twice using newly created isolated databases, checking 39-line/three-section quotations, 50 reference cost options, exact INR 941,097.20 total at 20% markup, four actual PDF files/checksums, all BOQ stages, pending/configured accepted plans and repeatability after a draft edit/BOQ return. Test databases and generated verification PDFs were removed. PostgreSQL checks required running outside the sandbox's loopback restriction.

Applied the additive seed successfully to the configured local `fire_safety` database without a reset. Read-only checks confirm 44 products, 35 families, 16 makes, 59 offerings, 109 rate versions, 28 leads, 21 design jobs and eight quotation revisions. Five issued PDFs exist locally: the four new fixtures plus the preserved earlier issue. `DEMO-QUOTE-ACCEPTED` has no plan; `DEMO-QUOTE-PLANNED` has 20% cash / 80% non-cash; both have full value INR 941,097.20. Demo account sessions were revoked as documented; non-demo accounts were preserved. No production migration/deployment/commit occurred. Next: sign in again and exercise `DEMO-LATEST-*` checkpoints; the staged catalogue import/versioned matching/group rows/bulk markup and P4 PO backlog remain separate implementation tasks.

## Customer design decision validation follow-up — 2026-10-30

The customer-decision form previously permitted inputs outside API limits and displayed only the generic 422 message. It now labels/bounds evidence (3–1,000 characters) and optional notes (1,000), trims and validates the payload before POST, and preserves entered values on failure. API field errors and local Zod messages are visible in the existing Alert/Sonner feedback. Opening another revision decision clears stale mutation errors. Backend evidence/notes constraints are unchanged, with actionable messages; exact revision/version and workflow/permission checks remain.

Verification: seven engineering schema tests passed, both workspace typechecks/lints and the client production build passed, and three focused Edge tests passed for approval, changes requested and a server 422 followed by correction. Browser API fixtures made no database changes. Windows sandbox Edge/profile and loopback restrictions required running the preview/browser checks outside the sandbox. The original request body/response fieldErrors were not supplied, so its exact rejected field/value cannot be confirmed from the warning alone; a remaining rejection now identifies the field. No migration or real customer decision was performed. Next: retry the affected decision with its traceable customer evidence; continue the existing procurement backlog separately.

## Administrator clarification and quotation editor — 2026-10-30

Latest explicit user clarification ("anything") supersedes D04 for system administrators: administrators may approve/return their own contributed quotations, BOQs, design revisions and technical substitution/supplier selections. Ordinary staff remain subject to no-self-approval. Review audit events record `administratorOverride`, and quotation capabilities expose it so the UI does not disable admin review. Administrators can also manage their own account and roles; access changes still revoke sessions. Company isolation, immutable issued history and workflow/input/concurrency checks remain.

The quotation terms editor now uses repository-owned shadcn collapsible clause cards with summaries, bounded editors, add/remove controls and a character count. Only the dialog body scrolls; header and Save/Cancel stay visible. Collapsed clauses retain their exact form values. Other long text fields are height-bounded too. Three focused Edge tests passed: 1440px and 390px layouts preserve text, show Save and avoid horizontal overflow; administrator review buttons remain enabled for contributed quotations. The isolated quotation journey passed ordinary self-approval denial and administrator self-approval with an audit assertion. Server unit tests (65), both typechecks/lints and builds passed. The default localhost preview readiness check timed out on Windows; browser checks used a verified external 127.0.0.1 preview via the new optional Playwright environment settings. Earlier independent-approval statements are historical and superseded for administrators.

## Quotation completion follow-up — 2026-10-30

Migration 0021 adds per-revision document details. Purchase can edit sender/address/contact/GSTIN, recipient address/GSTIN, date, bank wording and signatory through a shadcn dialog, and preview the PDF before issue. New quotations start with the configured company name; no unavailable branding/bank information is invented. Submitted details are frozen and copying an issued/returned revision preserves them. Copied option prices now initialize header totals correctly, BOQ currency propagates to quotation, and switching to unbranded offerings clears former make snapshots. BOQ PDF mapping moved into the service, resolves the actual customer and hides prices until complete; technical exports have no commercial columns, bank details or payment terms. PDF pagination wraps long words, headings and financial cells. Authorized quotation downloads now work with dot-directory private upload roots, and issue responses omit storage keys.

Verification: 65 unit tests passed; both workspace typechecks, lints and builds passed. A dedicated local database `fire_safety_quotation_workflow_test` was created/migrated/bootstraped for the updated quotation integration journey. The journey passed purchase-assignment scope without CRM membership, sales-write denial, preview/details edits, self-approval denial, immutable submitted/issued content, exact acceptance, copied totals, payment redaction and concurrent plan conflict handling. Migration 0021 was applied to the development database without resetting data. Priced and technical PDF previews were rendered and visually checked. Other legacy integration suites have not been revalidated against all catalogue changes. Next catalogue backlog remains staged import, versioned multidimensional template matching, group/specification rows and bulk markup; official branding and policies remain company inputs.

## Quotation workflow update — 2026-10-30

Confirmed: purchase prepares quotations; administrators have all company permissions and access to CRM, engineering, projects and procurement without membership restrictions. Independent approval remains required. Cash/non-cash plans are configured only on accepted quotations and no longer block submission. Editable quotation defaults use the supplied BOQ.xlsx terms, seven-day validity and 50/30/15/5 payment milestones; the GST wording is editable text and does not silently calculate tax. Migration 0020 updates system roles and has been applied locally. Quotation PDFs now use portrait sectioned scope/rate tables, section totals and terms; BOQ workspaces expose a scope-checked PDF, with costs omitted for unauthorized users. Historical issued files remain unchanged.

Verification: server/client typechecks, lints and production builds passed. All 18 server unit suites passed (62 tests) outside the Windows sandbox after sandbox temporary-module errors. Read-only local database smoke checks confirmed administrator visibility of all five jobs, two projects, two requisitions and a technical review; premature payment-plan edits were rejected. PDF preview was rendered and visually inspected. Future demo seeds create quotations with purchase contributors and no pre-acceptance plan. No demo reset was performed for this update. Remaining: official company branding/template configuration and isolated transaction integration coverage for acceptance/payment-plan concurrency.

Last updated: 2026-10-30 · Owner/developer: Darshan Shah · Keep concise; update after every phase

## Catalogue offering checkpoint — 2026-10-30

Implemented category → family → generic item → brand/model offering → immutable effective-dated rate. Category is inherited from family; family and item dialogs now use guided typed fields instead of JSON/pipe input. The shadcn item offering manager creates branded or unbranded models and independent rate histories. Migration `0019_classy_weapon_omega.sql` safely backfills existing item rates before enforcing offering ownership. BOQ costing snapshots all active priced offerings and requires markup for each; only the preferred option contributes to its summary. Quotation preparation requires one approved BOQ cost option per line and snapshots its exact brand/model/SKU and price breakdown.

Migration `0019` was applied locally. Guarded demo data was removed and reseeded with distinct offering rates, and a second seed run proved idempotent. Server/client typechecks, lints and production builds passed; migration check and five focused unit suites (13 tests) passed. The broader unit run had 44 passing tests but four suites hit an intermittent Windows sandbox temp-file `ENOENT`. Integration tests remain pending because `INTEGRATION_DATABASE_URL` is not configured. Next: configure an isolated integration database and visually exercise item → BOQ → quotation with demo roles.

## 1. Current status

- Planning baseline: six canonical specifications plus eight P0 planning/audit/handoff artifacts are prepared.
- Implementation: P1 foundation and P2 checkpoints 1–5 are complete locally. P3 is complete locally, with a 2026-10-29 catalogue/BOQ hardening checkpoint in progress. P4 checkpoints 1–2 are complete locally with approved-BOQ requisitions, internal RFQs, normalized immutable offers/comparison, reasoned manager selection and assigned-design-head technical substitution review. Shared UI uses repository-owned shadcn components. Production company configuration, real staff, SMTP acceptance, official commercial policy/templates, hosting and backup remain pending.
- Working name: Fire Safety. Actual company/app branding is unknown.
- P0 technical planning and Prem source audit: prepared 2026-10-08. Company validation remains pending; Prem runtime behavior was not executed.
- Current task: finish the catalogue/BOQ change set with staged import, multidimensional/versioned template matching, technical group/specification rows and bulk markup controls; then resume P4 purchase-order revision/approval/issue. P2 production email-provider acceptance and official commercial policy/template confirmation remain independent deployment inputs.
- Deadline: core pilot by Diwali; exact date not provided. Solo developer; effort/schedule feasibility unverified.
- First release: CRM, engineering and procurement with necessary identity, masters, files, approvals, minimal projects and reminders.

P4 checkpoint 1 — requisition and sourcing comparison (2026-10-26): migration `0016_cold_songbird.sql` adds approved-BOQ project requisitions/line snapshots, internal RFQs/invited vendors/line snapshots, immutable submitted vendor offers, purchase comparisons and one durable selection decision. Five application permissions restrict directory/create/RFQ/offer/selection actions to the named buyer or different named purchase manager, both explicit project members. The default is two distinct submitted offers; fewer require a manager exception reason. Lowest price is not automatic and selection always records a reason. Currency, unit, tax basis, freight, lead time, make/specification, payment and warranty remain explicit. Deviation/unknown offers are visible but blocked pending engineering substitution review. The shadcn Procurement submenu, server table/Sheet directory, demand/RFQ/offer dialogs, comparison workspace, Alerts and Sonner feedback are implemented. No external RFQ send, PO, receipt or stock balance is claimed. Migration, Drizzle journal validation and two consecutive loopback seed runs passed; `DEMO-REQ-001` contains two equivalent offers for buyer/manager testing and reruns preserve completed immutable selection history. Buyer and manager live API smokes returned 200 for list/detail, with record-offer/select capabilities separated correctly. `npm run check` passed both workspace typechecks/lints, 55 fast tests and both production builds. A focused isolated PostgreSQL journey was added for scope, insufficient offers, deviation blocking and reasoned non-lowest selection but was not executed because `INTEGRATION_DATABASE_URL` is not configured.

P4 checkpoint 2 — engineering substitution authorization (2026-10-26): migration `0017_nosy_thaddeus_ross.sql` adds one immutable approve/reject decision and required reason per non-equivalent offer line plus the explicit `procurement.substitution.review` permission. Only the exact approved-design baseline head who is also an explicit project member can use the technical queue; they cannot authorize an offer they recorded. Its dedicated DTO omits rates, totals, taxes, freight and payment terms. Pending or rejected deviations block purchase-manager selection, while an approved deviation remains visible in the commercial comparison and may be selected with the normal supplier reason. Recording a deviation notifies the eligible reviewer; completing review notifies the buyer/manager. The shadcn technical-review directory/workspace uses server search/status/sort/pagination, Sheet filters, dialogs, Alerts, badges and Sonner. The repeatable seed adds `DEMO-REQ-SUB-001` with a pending deviation while preserving immutable tested histories. Migration, Drizzle journal validation and a repeat seed run passed; a live design-head API smoke returned the expected queue/detail and confirmed commercial-field redaction. `npm run check` passed both workspace typechecks/lints, 56 fast tests and both production builds. A focused PostgreSQL journey covers scope, redaction, pre-review blocking, exact-line approval and reasoned selection; it remains unexecuted because `INTEGRATION_DATABASE_URL` is not configured.

Canonical files: [prd.md](prd.md), [architechture.md](architechture.md), [rules.md](rules.md), [phase.md](phase.md), [design.md](design.md). Retain the supplied spelling `architechture.md` in paths/references. Earlier blueprint is background and does not override newer decisions.

Catalogue/BOQ hardening checkpoint (2026-10-29, in progress): inspected the supplied workbook without importing customer identity. Migration `0018_sparkling_baron_zemo.sql` adds catalogue families/specification definitions, stable variant fields, fractional-unit policy, immutable effective-dated supply/labour/miscellaneous rates, BOQ costing/calculation snapshots and quotation pricing breakdown snapshots. `procurement.item_rate.manage` belongs to purchase managers, not purchase executives. BOQ quantity submission fixes the Asia/Kolkata costing date and snapshots the latest eligible rate; purchase costing now edits only markup percentage. The versioned calculation is `(supply + labour) × markup%`, then adds miscellaneous outside the markup base and multiplies by quantity with half-up rounding. Submission blocks incomplete rate/markup snapshots. Catalogue-priced quotation creation copies that approved price baseline; sales can choose a valid make when available or leave a true unbranded/service line unbranded, but cannot override price. The shadcn masters/BOQ/quotation UI shows families, structured variants, effective rates and complete read-only pricing. Demo PDF and formula-based Excel disclose every requested pricing component. The loopback migration and repeat seed passed; the seed now provides five families/variants and immutable 2026 INR rates. Server/client typechecks and lints passed, 58 fast tests passed, five focused catalogue tests passed, both production builds passed, and Drizzle metadata validation passed. `INTEGRATION_DATABASE_URL` is still absent, so updated isolated PostgreSQL integration fixtures were not executed. Remaining scope from the supplied implementation prompt: staged catalogue import with review/download report, lead-purpose + sector + service template matching/versioning/diff, BOQ group/specification row hierarchy, bulk markup UX, explicit stale-rate refresh/new-revision behavior, and final responsive/browser verification.

Demo reset and refreshed latest-change dataset (2026-10-29): added a guarded `reset:demo` script that refuses production/remote databases and keeps company, branches, roles, permissions, migrations, non-demo users, their sessions and access assignments. It removed 8 old demo users, 3 customers, 16 leads, 2 projects and 4 requisitions plus dependent operational data; the two real administrator accounts were preserved. The rebuilt seed now creates catalogue-priced approved BOQs with rate-version, supply/labour/miscellaneous and 20% markup snapshots, purchase/admin review history, and submitted/approved quotations that copy the full fixed breakdown. A repeat run passed. Read-only verification found 8 demo users + 2 preserved users, 12 demo-only leads, 5 families, 5 variants, 5 rates, 3 catalogue-priced approved BOQs, 3 priced BOQ lines, 2 catalogue quotations and 2 disclosed quote lines.

P0 artifacts: [starter audit](docs/p0-starter-audit.md), [workflow](docs/p0-workflow.md), [logical ERD](docs/p0-erd.md), [permission matrix](docs/p0-permission-matrix.md), [approval matrix](docs/p0-approval-matrix.md), [decision register](docs/p0-decision-register.md), [pilot readiness](docs/p0-pilot-readiness.md), and [P1 handoff](docs/p1-handoff.md).

P0/P1 checks performed: read the Fire Safety and Prem guides; inspected Prem read-only; initialized Git and pinned the workspace graph. P1 passed client/server typecheck and lint, 14 unit/API/security/storage/worker tests, one full PostgreSQL lifecycle integration test, four Microsoft Edge browser tests, both production builds, Drizzle metadata validation, empty-database migration/bootstrap, API readiness, simultaneous client/API/worker startup, expired-lease recovery and a real local-mailbox worker delivery. Browser checks cover desktop light, mobile dark, authenticated mobile navigation, permission-aware employee controls, HttpOnly session cookies and no auth tokens in web storage.

P2 checkpoint 1 checks: migrations `0001_foamy_santa_claus.sql` and `0002_lying_master_chief.sql` applied to isolated PostgreSQL and passed Drizzle metadata validation; the fast repository check passed 17 unit/API tests, both typechecks/lints and production builds. The database journey covered assignment isolation, same-scope list/count/detail, manager-only assignment, eligible assignees, primary-contact uniqueness, stale-version conflict, qualification membership inheritance and transactional audit.

P2 checkpoint 2 (2026-10-10): migration `0005_perfect_killmonger.sql` adds CRM activities, reminder rules/occurrences and private lead-attachment metadata. Reminder occurrences are individually completable; due outbox jobs materialize the next daily/weekly/monthly occurrence transactionally with unique/dedup keys. Multer accepts PDF/JPEG/PNG up to 20 MiB, stores generated names under the private server upload root, records SHA-256 and never returns the storage key. Every child list/create/download rechecks lead scope; “My follow-ups” exposes only the current assignee. Existing customer/lead/opportunity lists now use allowlisted server sorts, scoped count/pagination, URL search/filter state and shadcn Table/Sheet controls. Verification passed both typechecks/lints/builds, Drizzle metadata validation, 21 unit tests and both isolated PostgreSQL integration suites. Two focused Edge assertions passed after selectors were updated for table rows and the new sidebar; the Windows Playwright preview subprocess again stayed alive until command timeout after reporting both tests `ok`. Imports/bulk, vendor/item/unit masters, free-design authorization, external email and production storage/backup remain pending.

P2 operational follow-up (2026-10-10): applied reviewed migration `0005_perfect_killmonger.sql` to the configured localhost `fire_safety` development database after `/crm/reminders` exposed schema drift. Refined the shadcn inset sidebar with permission-aware nested menus, clearer active hierarchy, compact rail mode, mobile-close navigation, contextual header text and one footer account menu. Client typecheck, lint and production build passed; both focused desktop/mobile Edge assertions reported `ok` (the known Windows preview shutdown timeout remains).

P3 checkpoint 1 (2026-10-11): migration `0008_chemical_albert_cleary.sql` adds package revisions, CAD/PDF metadata, append-only design review actions and exact-revision customer decisions plus the explicit `engineering.design.customer_decision` sales permission. The engineering API enforces assignment/membership scope, designer-only mutable drafts, required CAD+PDF submission, optimistic versions, immutable submitted revisions, assigned-head review with no self-approval and evidence-backed sales decisions. Private files accept DWG/DXF up to 100 MiB and PDF up to 20 MiB; storage names stay out of DTOs, every preview/download rechecks scope, PDF is inline/sandboxed and CAD is download-only. The shadcn engineering directory/workspace provides server sorting/pagination/search/filtering, state-aware dialogs/actions, status badges, alerts, upload inputs and Sonner feedback. Migration `0008` was applied to localhost, and one synthetic demo package completed create → CAD/PDF upload → submit → internal approval → sent → customer approval with HTTP statuses `201/201/201/200/200/200/200`. `npm run check` passed both typechecks/lints, 33 fast tests and both production builds. Full BOQ, costing, quotations, optional survey revisions and project start remain pending P3 work.

P3 checkpoint 2 (2026-10-11): migration `0009_amazing_kree.sql` adds BOQ revisions/lines, separate estimate cost lines, append-only BOQ review actions and explicit estimate read/write permissions. BOQs bind to an exact customer-approved design revision and snapshot item code/name/specification and unit symbol so later master edits cannot rewrite history. Draft line CRUD uses optimistic BOQ+line versions; submission requires at least one full-scope technical line and one estimate line, freezes both, and only the different assigned design head with estimate visibility can approve/return. Cost DTO fields are queried/returned only with `engineering.estimate.read`; a scoped sales executive without it received technical lines and no rates/totals. Decimal.js calculates `12.5000 × 1234.56 = 15432.00`; the local journey returned `201/201` for technical/cost creation, `409` for stale mutation, `200` for submit, `409` for post-submit mutation and `200` for approval. `npm run check` passed both typechecks/lints, 36 fast tests and both builds; Drizzle metadata validation passed. Quotations, optional survey revisions and project start remain pending.

P3 BOQ navigation follow-up (2026-10-11): added a permission-visible **BOQ & estimates** Engineering submenu and dedicated `/engineering/boqs` queue. The queue reuses the scoped, server-paginated design-job API with URL search/sort/filter state and repository-owned shadcn table, sheet, badges, alert and buttons. Assigned users can discover and open every BOQ workspace directly; pre-approval jobs clearly show that an exact customer-approved design is still required, while estimate fields remain server-redacted for roles without `engineering.estimate.read`. Client typecheck, lint and production build passed; server typecheck/lint and all 36 fast tests passed after aligning estimate-read navigation with the scoped engineering list gate.

P3 checkpoint 3 (2026-10-16): migration `0010_many_hannibal_king.sql` adds numbered quotation chains, exact approved-BOQ revision binding, full-scope selling-line snapshots, contributor tracking, independent review, private issued PDF metadata and exact-revision customer decisions. Sales can prepare rates/discounts/terms; only explicit sales management can view/write the 100%-reconciled cash/non-cash plan, which is absent from unauthorized DTOs and never treated as a receipt. Any contributor is blocked from approval. Submitted/issued revisions are immutable, decimal totals are backend calculated, accepted evidence updates commercial state without touching the design baseline, and private issue downloads recheck assignment. Generated PDFs preserve historical bytes but are labelled `DEMO / NOT FOR PRODUCTION` while tax/rounding/numbering/template policy remains open. The shadcn quotation queue/workspace adds server search/filter/sort/pagination, dialogs, tables, alerts, badges and Sonner feedback. Migration 0010 was applied to configured and isolated local databases; the refreshed demo seed now idempotently supplies an approved design/BOQ baseline. `npm run check` passed both typechecks/lints, 40 fast tests and both builds; all 4 isolated PostgreSQL files passed 5 scenarios including payment-plan redaction, contributor self-approval denial, post-submit immutability, PDF snapshot bytes and accepted commercial evidence. Minimal project start and optional survey revisions remain pending.

Demo workflow-data follow-up (2026-10-18): expanded the loopback-only seed from one late-stage engineering record to independent starting points for design authorization, real CAD/PDF upload and review, BOQ creation/review, quotation creation, independent quotation approval, and quotation issue/customer decision. `DEMO-LEAD-001`–`012` now also cover CRM states and 10-row server pagination; six assigned opportunities and five design jobs preserve explicit record scope. Submitted and approved quotation examples contain full-value 40/60 cash/non-cash plans, with the sales executive and sales manager recorded as contributors so the explicitly scoped multi-role demo administrator is the independent approver. Downstream design/BOQ prerequisites are conspicuously synthetic and file-free; no upload metadata or issued PDF is faked. `npm run check` passed both typechecks/lints, 40 fast tests and both builds; `npm run seed:demo` completed repeatedly against configured localhost with 8 users, 3 customers and 12 leads reported on every successful run. Reruns reuse records and do not rewind immutable histories after manual testing.

P3 classified-lead and BOQ responsibility update (2026-10-21): migration `0011_superb_master_mold.sql` adds required configurable lead purposes and market sectors, safe `OTHER` backfill, nullable designer handoff, sector BOQ templates, explicit costing/purchase-head/final-admin assignments, staged review states and quantity/cost contributor tracking. Sales manager authorization now assigns only the design head; that head assigns the engineer. A design revision accepts multiple CAD and PDF files. Creating a BOQ copies the sector template items with zero quantities; design can change quantities only, purchase executive costs, purchase manager reviews, and an explicitly assigned `boq_admin_approver` performs final approval before quotation. System administrators do not receive that role automatically. The shadcn UI adds classification capture/configuration, engineer assignment, multi-file input, BOQ templates and role-specific BOQ actions. Migration 0011 was applied to configured localhost and the refreshed loopback seed adds 8 lead purposes, 10 sectors, templates for every default sector and distinct demo assignees. `npm run check` passed both typechecks/lints, 41 fast tests and both production builds; Drizzle metadata validation and the local seed passed. `INTEGRATION_DATABASE_URL` was not configured, so the updated PostgreSQL integration fixtures were not executed in this run. Minimal project start and optional survey revisions remain next.

P3 design deadline and notification update (2026-10-21): migration `0012_burly_spot.sql` adds a 2-calendar-day designer clock, immutable reasoned buffer history capped at three 3-day extensions, first-submission completion capture, recipient-scoped notifications and durable deadline jobs. Assignment, extension, design review/customer decision and BOQ handoff/review actions create deduplicated in-app notifications in their existing transaction. Superseded deadline jobs and completed designs safely no-op. The shadcn UI adds live timers to the design directory/workspace, a designer-only buffer dialog/history, a header notification bell and a searchable/filterable/sortable/paginated notification page. Migration 0012 applied to configured localhost; the loopback seed refreshed with active timers and three role-specific sample notifications. Direct database checks found 8 timed jobs, 3 notifications and 0 invalid buffer counters. Drizzle metadata validation passed, and `npm run check` passed both typechecks/lints, 45 fast tests and both production builds. `INTEGRATION_DATABASE_URL` remains unconfigured, so no isolated PostgreSQL integration suite was run. Minimal project start and optional survey revisions remain next.

P3 checkpoint 4 — minimal project register (2026-10-21): migration `0013_closed_wallflower.sql` adds projects, explicit project membership, immutable exact-design baselines and separately immutable accepted-quotation baselines plus `project.read`/`project.start`. An assigned authorized manager starts one project per opportunity with an active customer site, customer-approved design revision/evidence, dates, reason and eligible team. An approved matching BOQ is optional. Project-start idempotency returns the original for an exact retry and conflicts on changed payload; the database uniqueness constraint blocks a second project. Project lists/details require both permission and explicit membership. Later quotation acceptance attaches a commercial baseline and notifies members without rewriting start/design history. The shadcn UI adds the server-backed Projects directory, scoped detail hub and start dialog. Migration 0013 and Drizzle metadata validation passed locally; the loopback seed now includes `DEMO-PRJ-001`, deliberately `Unawarded`, with four explicit members, one design baseline and no fabricated commercial baseline. `npm run check` passed both typechecks/lints, 47 fast tests and both production builds. `INTEGRATION_DATABASE_URL` remains unconfigured, so the isolated PostgreSQL integration suite was not run. Optional survey revisions remain the next P3 task.

P3 customer-tax and item-make update (2026-10-25): migration `0014_sparkling_gauntlet.sql` adds customer type, optional validated/unique-per-company GSTIN, optional PAN, reusable brand/make masters, many-to-many item assignments and quotation-line make snapshots. Customer creation and imports now capture billing/tax identity. The shadcn masters UI manages brands and item assignments; quotation editors expose only active item-assigned makes and backend submission revalidates every selection before freezing it into the revision/PDF. The local migration, Drizzle metadata check and refreshed seed passed with three tax profiles, three active makes, nine item/make assignments and two seeded quotation snapshots. `npm run check` passed both typechecks/lints, 49 fast tests and both production builds. `INTEGRATION_DATABASE_URL` was not configured, so the isolated PostgreSQL integration suites were not run. Optional survey revisions remain next.

P3 optional survey revisions and local closure (2026-10-26): migration `0015_graceful_nico_minoru.sql` adds per-design-job numbered survey drafts/finalized revisions and private checksummed files. The assigned designer alone can create a dated revision, upload up to 25 PDF/JPG/PNG/WebP files of 20 MiB each and finalize after at least one file; row locks and optimistic versions prevent upload/finalize races, finalized revisions are immutable, and corrections require the next number. All scoped job members can preview/download only after API scope checks; storage names remain absent from DTOs. Finalization creates a transactional audit event and deduplicated design-head notification without changing CAD/design status. The shadcn workspace adds optional-survey history, empty/actionable states, multi-file input, finalize confirmation and Sonner feedback. Migration and Drizzle consistency checks passed on configured localhost; the idempotent seed adds one metadata-only S1 draft on `DEMO-LEAD-007`. `npm run check` passed both typechecks/lints, 50 fast tests and both production builds. A focused PostgreSQL integration scenario was added for scope, checksum, one-draft enforcement, finalization immutability and S2 creation, but was not executed because `INTEGRATION_DATABASE_URL` is not configured. P3 is complete locally; P4 vendor RFQ/offer comparison is next.

P2 checkpoint 3 (2026-10-11): migration `0006_p2_crm_imports.sql` adds creator-scoped import batches and row results. Customer/open-lead `.xlsx` templates and Multer uploads are capped at 5 MiB/500 rows, retained privately with SHA-256, reject formulas, validate server-side and preview errors/duplicate warnings before commit. Per-row record creation and result marking share one transaction; versioned batch claims support safe recovery and reject concurrent/replayed commits. Bulk lead assignment and reminder scheduling accept at most 100 selected scoped/versioned leads; ownership replacement removes the previous owner membership unless another explicit scope exists. The CRM UI now has sticky selectable tables, semantic status badges, a floating bulk bar, import preview/commit dialog and a real permission-scoped dashboard. ExcelJS 4.4.0 is pinned with compatible `uuid` 11.1.1; production audit reports zero vulnerabilities. Both workspace typechecks/lints/builds, 22 fast tests, Drizzle journal validation, the isolated P2 PostgreSQL lifecycle and three focused Edge assertions passed; the Windows preview child again required timeout after reporting browser tests `ok`. Migration `0006` was applied to both isolated and configured localhost development databases. Free-design authorization, minimal vendor/item/unit masters and configured external email remain pending.

P2 checkpoint 4 (2026-10-11): migration `0007_abandoned_vin_gonzales.sql` adds vendors/primary contacts, items/categories/units and a minimal `design_jobs` authorization handoff. New application-defined permissions map sales roles to design authorization, design roles to eligible work/review assignment and purchasing/receiver roles to the appropriate operational masters; system administration still receives no business access. Master APIs and shadcn directories provide allowlisted server search/sort/status/pagination, optimistic updates and audited deactivation; referenced active units/categories are protected. A qualified assigned lead can authorize free design once with different active designer/head employees, optional survey and notes; replay returns the same handoff, unassigned sales cannot read the lead, and commercial state stays `unawarded`. Both configured and isolated databases received the migration. Repository check passed 25 fast tests and both builds; all three PostgreSQL integration files passed 4 scenarios. The new focused Masters/design Edge scenario reported `ok`, alongside the existing three P2 scenarios; the known Windows preview teardown timeout remains. External email provider configuration is the remaining P2 dependency; no P3 revision/review workflow is claimed.

P2 checkpoint 5 (2026-10-11): pinned Nodemailer 10.1.0 and added one mail adapter for disabled, private local-file and SMTP delivery. Password-reset and assigned due-reminder jobs use conditional startup-validated SMTP settings, disable message file/URL access, require server acceptance of the intended recipient and use a stable outbox-derived Message-ID. Reminder recurrence is materialized transactionally before the network call, so rejected/retried email cannot break the series; external exactly-once or mailbox delivery is not claimed. Server typecheck/lint passed, 29 fast tests passed, all three isolated PostgreSQL integration files passed 4 scenarios including rejected-send retry/recurrence deduplication and assignee targeting, and the production dependency audit reported zero vulnerabilities. Actual provider credentials, approved sender identity and a real provider acceptance test remain the final P2 exit dependency.

Development demo-data foundation (2026-10-11): added the loopback-only, production-refusing `npm run seed:demo` command, eight synthetic role-based accounts, marked CRM/master records and no fake attachment/import metadata. Its original P2 record counts are superseded by the 2026-10-18 workflow-data follow-up above; the documented demo-administrator credentials were accepted by the running API with HTTP 200.

Administration follow-up: migrations `0003_hesitant_captain_stacy.sql` and `0004_reconcile_crm_role_permissions.sql` add optimistic role versions and idempotently repair CRM permission mappings on upgraded databases. Administrators can create/update/deactivate unassigned custom roles, configure application-defined permissions, and assign multiple active roles to employees. System roles cannot be renamed/deactivated; core system-admin permissions cannot be removed; an administrator cannot remove their own existing roles. Access changes are audited, bump the employee access version and revoke affected sessions. The PostgreSQL lifecycle and three Edge admin/CRM checks passed. Arbitrary permission-code creation is intentionally unsupported because unenforced permissions would be misleading.

UI standardization follow-up (2026-10-10): corrected `client/components.json` to the confirmed Radix `radix-nova` base and fixed solution-level `@/` alias resolution, then generated the repository-owned shadcn alert, badge, button, card, checkbox, dialog, input, label, select, separator, sheet, skeleton, table, textarea and tooltip primitives. `radix-ui@1.7.0` is pinned. Implemented pages now use those primitives; mobile navigation uses a focus-managed sheet, modals use dialogs, status/error/loading states use badges/alerts/skeletons, the lead-lost reason no longer uses a browser prompt, and applicable raw button/input/select/textarea markup remains only inside the owned primitive implementations. `npm run check` passed both typechecks/lints, 17 server tests and both production builds. Focused Edge assertions passed for role administration, desktop lead details/create dialog and mobile CRM navigation; the Playwright preview subprocess remained alive after reporting results in this Windows tool session and was terminated by the command timeout.

Dependency audit: `npm audit` reports four moderate development-only transitive findings through the current `drizzle-kit` loader dependency, with no high or critical findings. The offered forced fix is a breaking downgrade to `drizzle-kit@0.18.1`, so it was not applied.

## 2. Confirmed decisions

| ID  | Decision                                                                                                                                                           | Source / date                                                         |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------- |
| D01 | One company, internal employees only; existing work uses paper and Tally                                                                                           | Answers 2, 4, 6 / 2026-10-08                                          |
| D02 | Assigned-project access; employees may belong to several branches/projects                                                                                         | Answer 10                                                             |
| D03 | Admin-created accounts, password reset and immediate removal when employee leaves                                                                                  | Answer 14                                                             |
| D04 | No self-approval                                                                                                                                                   | Answer 13                                                             |
| D05 | CRM, engineering, procurement are initial scope; solo developer                                                                                                    | Answers 5, 7                                                          |
| D06 | Leads additionally need lead source and attachments; recurring reminders with in-app/email/WhatsApp/SMS requested                                                  | Answers 15, 18                                                        |
| D07 | Free CAD design starts after lead confirmation; survey optional                                                                                                    | Answer 19                                                             |
| D08 | Sales head assigns design head; design head assigns engineer; designer package → design-head review → sales/customer evidence. Multiple CAD/PDF files are allowed. | Superseded by explicit user update 2026-10-21                         |
| D09 | Preserve original CAD plus PDF previews; no initial browser CAD editor requirement                                                                                 | Answer 21                                                             |
| D10 | Compare multiple vendor offers; lowest-price supplier need not win                                                                                                 | Answer 26                                                             |
| D11 | Support partial/excess delivery requests, substitutions, rejection, returns and direct-to-site cases                                                               | Answer 28; approval restrictions are delegated defaults               |
| D12 | Tasks/milestones/dependencies/manpower and equipment tracking desired later                                                                                        | Answer 35                                                             |
| D13 | Daily report fields: completed work, installed quantities, manpower, hours, consumption, photos, expenses, blockers, next-day plan; not mandatory every day        | Answers 36, 37                                                        |
| D14 | Delay reason, responsible party, revised date, approval and escalation                                                                                             | Answer 37                                                             |
| D15 | Three completion documents mandatory: clearance certificate, NOC, completion document; exact details unknown                                                       | Answer 40                                                             |
| D16 | Desktop and mobile, dark mode, exact supplied shadcn preset/theme                                                                                                  | Answer 46                                                             |
| D17 | Global search, bulk actions, Excel imports, printable documents and approval queues                                                                                | Answer 47                                                             |
| D18 | Fresh repo using improved Prem starter; React 19/current query APIs when useful                                                                                    | Answers 50, 52                                                        |
| D19 | Implement modules one by one; concise memory updated after each phase with contributor instructions                                                                | Answers 53, 54                                                        |
| D20 | **Full technical BOQ + cash/non-cash payment split against full commercial value**                                                                                 | Follow-up selection `cash_boq`: Full BOQ + payment split              |
| D21 | **Project can start after design approval alone; no mandatory commercial award gate**                                                                              | Answer 38 and follow-up `project_start`: Design approval only         |
| D22 | **Diwali means core pilot, not complete ERP**                                                                                                                      | Follow-up `launch_deadline`: Core pilot; no date given                |
| D23 | **Use Multer with private files stored on the application server**                                                                                                 | User / 2026-10-08; durable production mount and backup still required |
| D24 | **Use repository-local, Radix-backed shadcn components for every applicable current and future UI surface**                                                        | User / 2026-10-10                                                     |

## 3. Superseded interpretations

- Answer 22 initially described BOQ based on the non-cash payment. D20 explicitly resolves this: keep the entire physical BOQ; record both payment methods and complete value. Never omit cash receipts or shrink materials to a payment percentage.
- Earlier blueprint suggested award/customer PO before project creation. D21 supersedes it. Required design baseline and commercial baseline are separate; an unawarded project may start and purchase materials under authorized review.
- Earlier broad ERP delivery does not define the Diwali deadline. D22 limits that target to a core pilot.

## 4. Delegated implementation defaults

Defaults below were chosen because the user asked to handle unknowns. They are implementable choices, not verified company policies:

- React 19/Vite/TypeScript, Express/TypeScript/ESM, PostgreSQL/pg/Drizzle, TanStack Query v5 typed query factories, Jotai UI state, Axios, React Router, shadcn/Radix/Tailwind, React Hook Form/Zod. Modular monolith API plus separately supervised PostgreSQL-job worker.
- Single editable branch initially; optional multiple branches. Opportunity/design membership handles pre-project access. Management company visibility and finance access are explicit grants.
- Role catalogue: admin, management, sales executive/manager, designer/head, purchase executive/manager, receiver/storekeeper, later project/quality/accounting staff. Actual people/assignments unknown.
- All quotations/POs reviewed by configured sales/purchase managers; no fabricated amount thresholds. Submitted exact revisions/policy snapshots, no self-approval, bounded recorded delegation.
- Default two valid vendor offers; single-source exception requires manager reason. Default one project per opportunity and one vendor/project per PO; source uniqueness makes start/receipt retries safe.
- Original CAD download plus uploaded PDF previews. Private revisioned bytes, safe limits, immutable issued snapshots and auditable changes.
- INR/Asia-Kolkata, English, 30-day quotation validity; production tax/rounding/template/numbering and payment-plan basis remain open. Default demo format FS-TYPE-YYYY-000001.
- In-app/email first; WhatsApp/SMS adapter boundaries prepared, real delivery waits for configured/verified providers. No claim all requested channels are live.
- Responsive online web first. Connectivity answer was ambiguous; native/PWA/offline sync is not committed.
- Receipt tracking in procurement pilot, stock ledger/reservations/consumption later. Negative stock blocked by default when inventory exists; valuation/cutover unknown.
- Full accounting was tentative (“I guess”); preserve it as future scope requiring explicit Tally integration vs standalone ledger decision. Tally remains accounting source during pilot.
- No automatic attached-business-record deletion pending retention policy; provisional abandoned staging cleanup after seven days.

## 5. Open items and when they matter

| ID  | Missing input                                                                                | Affected gate / next owner                                  |
| --- | -------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| O01 | Exact Diwali date, available daily effort, pilot staff/sponsor                               | Schedule commitment; Darshan + company sponsor              |
| O02 | Actual services, branches, warehouses, volume/concurrency                                    | Company discovery, measured capacity; sponsor               |
| O03 | Actual roles/approver identities, delegated authority and visibility policy                  | Real-user pilot configuration; department leads             |
| O04 | Quote/PO/receipt examples, fields/terms/templates                                            | Official commercial document issue; sales/purchase leads    |
| O05 | Payment-plan basis, cash receipt controls, tax/rounding/numbering/retention, Tally interface | Production financial settings and P9; accountant            |
| O06 | Warehouse/units/valuation/serial/batch and opening-stock cutover                             | P6 inventory posting; store/finance                         |
| O07 | Exact mandatory certificate titles/issuers, checklist/tests, closure exceptions              | P8 handover; design/quality/project head                    |
| O08 | Hosting/domain, budget, storage/email/WhatsApp/SMS, RPO/RTO                                  | Production deployment/channel enablement; Darshan + sponsor |
| O09 | Native/PWA/offline necessity and language needs                                              | Later product expansion; site users                         |

Do not repeat the entire questionnaire. Proceed with delegated defaults and ask only the affected owner for a material unresolved gate.

## 6. Phase status

| Phase                 | Status                                                                                 | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P0 planning           | Technical planning and source audit prepared; company validation pending               | Eight planning/handoff artifacts; Prem source audit completed read-only                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| P1 foundation         | Complete locally (2026-10-09); role administration and shadcn follow-ups 2026-10-10    | Empty migration/bootstrap; revocable cookie sessions/CSRF/reset/admin lifecycle; audited role/permission/employee-role UI; scoped roles; Radix-backed shadcn shell/auth/admin UI; durable worker/local mailbox; DB integration and Edge checks; builds and three-process smoke pass                                                                                                                                                                                                                                 |
| P2 CRM                | In progress; checkpoints 1–5 complete locally (2026-10-11)                             | Scoped CRM; activities/reminders/private attachments; staged imports and bulk actions; vendor/item/category/unit masters; free-design handoff; scoped dashboard; SMTP adapter; database + focused Edge assertions                                                                                                                                                                                                                                                                                                   |
| P3 engineering        | Complete locally (2026-10-26)                                                          | Migrations 0008–0015; classified leads; head-led assignment; clocks/buffers; optional immutable survey revisions; private notifications; multi-file packages; sector BOQ templates; split BOQ review; quotation revisions/makes; project start before award; immutable design/commercial baselines; local migrations and seed                                                                                                                                                                                       |
| P4 procurement        | Complete locally (2026-11-11; lifecycle completion 2026-11-28)                         | Migrations `0016`, `0024`, `0025`, `0033`; approved-BOQ & SRR requisitions; RFQs; vendor price inquiries & idempotent offer conversion; whole-offer & split-line vendor awards; multi-PO generation; PO revisions (R00/R01), PDF issuance & Email/WhatsApp vendor dispatch; PO short-close; GRNs with manager overdelivery exceptions; RTV supplier returns with Challan PDF & replacement/credit settlement; Excel bulk import                                                                                     |
| P5 pilot              | Complete locally (2026-11-11)                                                          | Overhauled operations & executive dashboard (`DashboardPage.tsx`) covering CRM, CAD design, commercial quotations, projects, PO approvals, and in-transit shipments; PM2 ecosystem configuration (`ecosystem.config.cjs`)                                                                                                                                                                                                                                                                                           |
| P6 inventory          | Complete locally (2026-11-11; expanded M1–M6 2026-11-27)                               | Migrations `0026_glossy_flatman.sql` & `0032_glorious_stone_men.sql`; brand/make-exact balances & ledger; `MAIN`/`IN_TRANSIT`/`SITE` locations; Min/Max thresholds & deduplicated low-stock outbox alerts; `SRR-*` replenishment requests; `MIR-*` -> `DC-*` PDF dispatch -> mandatory photo POD & discrepancy resolution; `RTN-*` site returns; Split-PO & direct-to-site GRN posting; `/procurement/fulfillment` planner & `InventoryStockPage.tsx`/`ProjectPage.tsx` UI                                          |
| P7 execution          | Complete locally (2026-11-11; ERP integration completed 2026-11-28)                    | Migrations `0027`, `0034`, `0035`; milestones with billing readiness (`ready_for_invoicing`); dependent tasks (`depends_on_task_id`); DPR atomic site-stock deduction (`site_consumption`) & return reversals (`site_consumption_reversal`); delay schedule cascading; customer-approved variations updating `project_commercial_baselines.revised_contract_value` & triggering Store MIR + Procurement Requisition splits; Project Execution UI tabs; `execution.service.test.ts` & `executionIntegration.test.ts` |
| P8 handover           | Complete locally (2026-11-28)                                                          | Migrations `0028`, `0034`; inspections & protocol test reports; failure-to-punch snag linkage & mandatory independent re-inspection/re-test verification for critical/major closure; mandatory 3-doc operational completion gate (Invariant 10); worker `processNocExpiryAlerts` & `quality.noc_expiry_alert` outbox 60d/30d alerts; pre-closure PO/DC/site-stock reconciliation & audited exception closure; Project Quality/Handover UI tabs; `quality.service.test.ts` & `qualityIntegration.test.ts`            |
| P9 finance/accounting | Complete locally (2026-11-29); company statutory tax/template/Tally policy review open | Migration `0036_last_lake.sql`; `invoices`/`credit_notes` with immutable demo PDFs; `receipts`/`receipt_allocations` (`cash` vs `non_cash`); `vendor_bills` 3-way PO/GRN match & `vendor_payments`; `decimal.js` Project P&L & Payment Plan vs. Actuals; `accounting_export_runs` Tally Export Bridge (`xlsx`/`csv`/`tally_xml`); P8 commercial closure unpaid invoice/bill hook; Finance UI directories & Project Finance tab                                                                                      |
| P10 expansion         | Optional / not committed                                                               | —                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

## 7. Update instructions for Darshan/Codex

After each completed phase:

1. Set actual phase status and completion date; retain incomplete items as pending.
2. Record delivered screens/APIs/migrations and relevant commit/file references.
3. Record checks actually executed and results; state provider/host checks not performed.
4. Add new confirmed decisions with source/date, mark superseded entries and update canonical docs.
5. Close only resolved open items; list remaining blockers and the next concrete task.

Keep this file a decision/status log, not a transcript or dump of code. Never include credentials, production personal data or sensitive URLs. Do not mark implementation complete based on generated documentation or directory scaffolding.
