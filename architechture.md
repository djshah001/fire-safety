# Fire Safety — Architecture

## Technical BOQ, Master-Default Quotation & Hierarchical Storage — 2026-11-29

- Migration `0039_bent_king_cobra.sql` adds `'design_head_review'` to `boq_revision_status`, widens `storage_name` to `varchar(255)` across upload/document tables, makes BOQ template approvers optional, and adds `default_rate_version_id`, `default_supply_rate`, `default_labour_rate`, `default_misc_rate`, and `is_rate_overridden` on `quotation_lines`.
- `BoqService` executes `draft -> design_head_review -> approved` (`POST /boqs/:id/submit`, `POST /boqs/:id/design-head-review`) with zero pricing exposure; `QuotationService` merges active master `item_brand_offerings` + latest effective `item_rate_versions` (preserving legacy `estimate_cost_lines` snapshots when present), supports `PATCH /api/v1/quotations/:id/bulk-markup`, and computes `nextStepReadiness`.
- `server/src/infrastructure/storage/folderResolver.ts` & `localFileStorage.ts` store and validate `<entity_slug>/<subfolder>/<uuid>.<ext>` while keeping legacy flat keys downloadable; `DocumentTreeService` (`GET /api/v1/projects/:id/documents-tree`, `GET /api/v1/crm/customers/:id/documents-tree`) aggregates permission-filtered module folders across all 11 lifecycle directories.

## Platform Finalization & Company Commercial Branding — 2026-11-29

`server/src/modules/platform/` exposes `/api/v1/search`, `/api/v1/approvals/pending`, `/api/v1/dashboard/summary`, and `/api/v1/webhooks/messaging/:provider`. Background worker (`server/src/worker.ts`) runs `processApprovalEscalations` (1-business-day reminder + 2-business-day supervisor escalation recorded in `approval_escalation_logs`) and `cleanupAbandonedStagingFiles` (7-day purge cross-checking all DB storage references). `infrastructure/documents/commercialBranding.ts` resolves `company_commercial_settings` (corporate tax details, bank JSONB, uploaded private logo, and `is_production_commercial_enabled`) into Puppeteer PDF generators (`quotation.pdf.ts`, `invoice.pdf.ts`, `purchaseOrder.pdf.ts`, `deliveryChallan.pdf.ts`, `amcReport.pdf.ts`) while leaving immutable stored historical PDFs untouched.

## Puppeteer PDF rendering — 2026-10-31

`quotation.template.ts` builds escaped, CSP-restricted HTML from explicit authorized DTOs; `quotation.pdf.ts` loads an optional bounded PNG/JPEG from trusted server configuration and invokes `infrastructure/documents/pdfBrowser.ts`. Quotation preview/issue and BOQ exports are asynchronous. A per-process browser is reused with a fresh browser context for each document, JavaScript disabled and all network/local-file fetches blocked. Configuration bounds concurrent pages (default 2, maximum 4), eight queued requests and render/wait timeouts; idle/shutdown cleanup closes Chrome. Queue waits are request-local resource controls, not persisted worker jobs or a claim of durable document delivery. Browser work remains outside database locks; optimistic issue, audit and checksum/private-file metadata commit afterward, with failed issue storage cleanup preserved.

New customer PDF template version is `boq-reference-v6-customer` (2026-11-26, superseding `boq-reference-v5-columns`). It renders 7 customer-facing columns (Sr. No., Description/Specification, Make/Model, Unit, Qty, all-inclusive Unit Rate, Amount) and redacts Supply, Installation, Markup, and Miscellaneous breakdowns from customer PDF HTML/notes. Old stored PDFs are downloaded unchanged. `document_details` adds optional tagline and recipient contact/phone without a schema migration; strict validation rejects client asset paths. No production/company branding or tax policy is inferred from the screenshot. `PDF_LOGO_PATH`, `PUPPETEER_EXECUTABLE_PATH`, `PDF_RENDER_CONCURRENCY` and `PDF_RENDER_TIMEOUT_MS` are validated server settings.

The quotation service supplies one explicit document DTO to both exporters; lines on BOQ and Quotation revisions are ordered deterministically by persisted `sort_order ASC, id ASC` (migration `0031_nice_menace.sql`). Shared `quotation.layout.ts` performs presentation-only common-scope grouping and term ordering; it does not introduce persisted technical-group semantics or modify approved line identities. ExcelJS remains the internal workbook renderer: the main sheet retains all eleven columns while the visible Markup inputs sheet owns per-line percentages/discounts. INDEX/MATCH by immutable revision line number protects input ownership during sorting. Formulas implement four-decimal markup/rate and two-decimal line rounding, cached results, section totals and explicit document adjustments; unrepresentable Excel numeric values produce an actionable precision error. Artifact Tool recalculation/rendering is verification tooling, not a new production dependency.

Administrator clarification (2026-10-30): `isAdministrator` authorizes reviews of the administrator's own contributed work for quotation, BOQ, design and procurement. Review audit metadata records `administratorOverride`; ordinary contributor restrictions remain. Quotation capabilities include `canOverrideApprovals` and the UI uses it for review controls. Company isolation, session revocation, optimistic versions and historical document bytes remain enforced.

## Quotation/access update (2026-10-30)

`quotation_revisions.document_details` is validated JSONB holding editable draft document snapshots. Its dedicated patch uses the draft-state/row-version predicate and contributor/audit transaction. Preview and issue share one payload renderer; previews have no issue side effects, use no-store caching and visibly say not issued. BOQ PDF mapping lives in BoqService and resolves customer/company only after workspace authorization. Private issued downloads allow configured dot-directory roots only after exact-record authorization. The isolated quotation integration database uses a dedicated `_test` suffix, enforced by its test configuration.

Active system_admin role assignments resolve to the full permission catalogue on every authenticated request. Repository scope predicates check the current active administrator assignment to permit company-wide reads without joining all memberships or duplicating totals. Ordinary employee scope is unchanged. Purchase quotation queues include BOQs naming that employee as coster or purchase head. Migration 0020 synchronizes system role permissions. Payment-plan updates use an accepted-status and optimistic-version predicate and can write only cash/non-cash fields; draft submission does not require a plan. Editable term defaults come from quotation.defaults.ts. The portrait PDF renderer handles sectioned item tables, independent section totals, repeated headers and wrapped terms. BOQ export calls the authorized workspace service and does not return restricted prices.

Version: 1.0 · 2026-10-08 · Status: design, not a source-code audit or installed repository

## 1. Architecture decision

Create a fresh `fire-safety` repository using reviewed Prem Electronics starter patterns and improved permissions, audit, revisions and worker reliability. No starter source/package lockfile has been inspected in this task. Copy infrastructure selectively; never copy its data, secrets, product semantics or broad admin/customer permissions.

Use a modular monolith: React SPA, one feature-organized Express API, one PostgreSQL database, private file storage, and one separately supervised worker from the backend codebase. Single company; branch/project membership is authorization scope, not SaaS tenancy. No microservices, Kubernetes, Redis or independent search service initially.

```mermaid
flowchart TD
  Web["React ERP"] --> Edge["HTTPS edge"]
  Edge --> API["Express API"]
  API --> DB["PostgreSQL"]
  API --> Files["Private files"]
  Worker["Backend worker"] --> DB
  Worker --> Files
  Worker --> Providers["Notification providers"]
```

API and worker run the same domain services. Provider calls happen after database commit via durable jobs. API/worker/storage are adapter boundaries, not additional business modules.

## 2. Stack and compatibility

| Layer                   | Choice                                                                          | Usage                                                                    |
| ----------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| Frontend                | React 19.x, Vite, strict TypeScript                                             | Client-rendered ERP; pin supported compatible patch versions at setup    |
| Router                  | React Router                                                                    | Authenticated layouts, lazy feature routes, URL filters                  |
| Server state            | TanStack Query v5 object API                                                    | Typed `queryOptions`, `useQuery`, `useMutation`, precise invalidation    |
| UI state                | Jotai                                                                           | Theme/sidebar/UI preferences; no duplicated business cache               |
| HTTP                    | Axios                                                                           | Shared credentialled client, AbortSignal, bounded refresh/error handling |
| Forms                   | React Hook Form, Zod resolver                                                   | Conditional forms and line-item editors                                  |
| Components              | shadcn/ui, Radix base, Tailwind                                                 | User preset and exact tokens in design.md                                |
| Icons / tables / charts | Preset icon library, TanStack Table, Recharts when needed                       | Keep preset choices; server tables; real scoped metrics                  |
| API runtime             | Supported Node LTS, Express, TypeScript, ESM                                    | Pin runtime after compatibility check; no claim of installed versions    |
| Persistence             | PostgreSQL, pg, Drizzle, drizzle-kit                                            | Typed SQL, pooling, reviewed versioned migrations                        |
| Validation / decimals   | Zod, decimal.js or reviewed equivalent                                          | Request/env/job contracts, exact quantities/currency                     |
| Sessions                | Reviewed JWT/cookie pattern, bcrypt                                             | Revocable database sessions, secure cookie and CSRF/origin controls      |
| Middleware              | Helmet, CORS, rate limiting, cookie parser                                      | Deliberate HTTP and authentication configuration                         |
| Files                   | Multer + private object-storage adapter                                         | Controlled upload transport; durable storage separate                    |
| Notifications           | Nodemailer + React Email; provider adapters for WhatsApp/SMS                    | Versioned internal notification templates and job delivery               |
| Jobs                    | PostgreSQL outbox/jobs + worker process                                         | Recurrence, retries, leases and visible failures                         |
| Documents               | Controlled HTML-to-PDF renderer selected at setup                               | Evaluate on target host; fixed snapshots/templates                       |
| Imports                 | Maintained XLSX reader selected after package review                            | Stream/stage/limit workbook data; CSV can be supported too               |
| Quality                 | Existing compatible lint/test tools; Vitest, Supertest, Playwright where absent | Critical domain/API/browser journeys                                     |

React modern features are optional tools, not migration goals. `useActionState` may simplify a small form action; complex BOQ/PO forms stay in React Hook Form. Pick one mutation owner: an action can call `mutateAsync`, but do not duplicate pending/error state machines. `Activity` is optional for measured benefit preserving tabs; require installed React support (introduced in 19.2), disable unnecessary hidden queries and keep authorization outside component visibility. Hidden content is not an access boundary. `useTransition`/deferred rendering may improve expensive filters. The SPA does not acquire Server Functions merely by adopting React 19; no React Server Components architecture is required.

Use supported current APIs verified against pinned dependencies. Do not replace TanStack Query with React effects, `use`, or a new framework solely because it is newer. No dependency version, build success or feature implementation is asserted by this documentation.

## 3. Repository layout

```text
fire-safety/
  prd.md
  architechture.md
  rules.md
  phase.md
  design.md
  memory.md
  client/
    src/app/                   providers, routes, bootstrap
    src/api/                   Axios, errors, API contracts
    src/features/              identity, crm, engineering, projects, procurement...
    src/components/ui/         generated shadcn components
    src/components/shared/     server table, line editor, files, approval panel
    src/components/layout/     shell, desktop sidebar, mobile drawer
    src/store/                 local UI atoms
    src/styles/                theme and print styles
  server/
    src/app.ts                 configure Express, no listener
    src/server.ts              startup and graceful shutdown
    src/worker.ts              real supervised job runner
    src/config/                validated environment
    src/core/                  errors, actor context, guards, logging
    src/infrastructure/        database, storage, mail, jobs, PDF, providers
    src/modules/               feature domain modules
    drizzle/                   migrations and metadata
    tests/                     isolated PostgreSQL integration fixtures
  docs/                        ERD, policy matrix, API and runbooks
  scripts/                     non-destructive seeds and maintenance
```

Root npm workspaces may coordinate `client`/`server`; keep the familiar structure. A shared contracts package is optional after real duplication appears. No empty future modules/routes pretending to be implemented.

Within a nontrivial module use `*.routes.ts`, `*.controller.ts`, `*.service.ts`, `*.repository.ts`, `*.schema.ts`, `*.policy.ts`. Routes apply middleware; controllers map validated HTTP input/output; services enforce scope/workflow/transactions; repositories own SQL and accept `db` or `tx`; policy helpers decide authorized actions. Cross-module orchestration invokes explicit services and avoids cycles. Jobs reuse those services.

## 4. Modules and boundaries

| Module                        | Owned records / boundary                                                                                                                                                                                                                                                                                   |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Identity / organization       | Users, sessions, permissions, roles, branches, assignments                                                                                                                                                                                                                                                 |
| Masters                       | Customers/contacts/sites, vendors, items/categories/units, later warehouses                                                                                                                                                                                                                                |
| CRM                           | Leads, opportunities, activities, membership and recurrence rules                                                                                                                                                                                                                                          |
| Engineering                   | Design jobs/packages, drawings, revisions, BOQ, estimate, pilot quotation workflow                                                                                                                                                                                                                         |
| Projects                      | Minimal register/membership/baselines in pilot; planning/execution later                                                                                                                                                                                                                                   |
| Procurement                   | Requisitions, RFQ/offers, inquiry-to-offer import, split-award comparisons, multi-PO generation, PO short-close, deliberate Email/WhatsApp vendor dispatch, GRNs with manager overdelivery exceptions, RTV supplier returns (`RTV-YYYY-XXXXX`), quotation fulfillment planner, SRR->requisition conversion |
| Documents / approvals / audit | Private versioned bytes/links, policy versions, decisions, append-only events                                                                                                                                                                                                                              |
| Notifications                 | Durable outbox/jobs, in-app delivery and external delivery records                                                                                                                                                                                                                                         |
| Inventory                     | Authoritative stock documents/ledger, brand-exact balances, Min/Max thresholds, SRR/MIR/DC/POD/Site-Return workflows, and project reservations                                                                                                                                                             |
| Quality / handover / finance  | Later tests/evidence and commercial accounting records                                                                                                                                                                                                                                                     |
| Reporting / import            | Scoped read models and staged import runs; no direct bypass writes                                                                                                                                                                                                                                         |

Engineering decides specification approval; purchasing cannot silently substitute approved items. Procurement owns receipt quantities. Later inventory posting references a stable receipt line and posts exactly once; purchasing does not directly edit arbitrary stock balances. Finance does not change technical BOQ quantities to match payment methods.

Implemented P4 & Procurement Lifecycle completion (updated 2026-11-30, migrations `0033_concerned_multiple_man.sql` & `0040_wide_sharon_ventura.sql`): project `procurement_requisitions` and `procurement_requisition_lines` bind to formally **Accepted** `quotation_revisions` / `quotation_lines` (`brand_offering_id`, `brand_name_snapshot`, `model_sku_snapshot`, `project_allocation_qty`, `store_replenishment_qty`) rather than raw BOQs, with `GET /api/v1/procurement/requisitions/options?projectId=...&warehouseId=...` computing `(warehouse_id, item_id, brand_offering_id)`-exact live Store availability (`Free Available`, `Reserved`, `Incoming Open PO`, `Min/Max`) and net suggested order quantities alongside `procurement_rfqs`, `procurement_rfq_lines`, `vendor_offers` (`source_price_inquiry_response_id` for idempotent one-click conversion from `vendor_price_inquiry_responses`), `vendor_offer_lines`, versioned `purchase_comparisons`, `procurement_selection_decisions`, and `procurement_selection_line_awards` (`1` PO generated per winning vendor). Buyer and purchase manager must differ for non-administrators; technical substitution reviews on alternative makes are advisory (`B-11` / `B-26`) and do not block selection. Issued POs support PDF streaming, Email PDF / MSG91 / manual `wa.me` vendor dispatch (`purchase_order_dispatches`), PO short-close (`short_closed` with `short_closed_quantity` and open-PO threshold re-evaluation), GRN overdelivery exceptions (`goods_receipt_lines.excess_*`, requiring `procurement.purchase_order.approve` with non-admin no-self-approval checks), and full Supplier Return (`supplier_returns`, `supplier_return_lines`) Challan PDF generation and replacement/credit settlement.

Implemented Vendor Price Inquiry subsystem (2026-11-03): enables purchasing staff to snapshot PO requisition lines or catalogue items into `vendor_price_inquiries` (`PRI-000001`), dispatch tokenized WhatsApp invitations via MSG91 or manual `wa.me` links (`vendor_price_inquiry_invitations`), collect rates through a public token-secured portal mounted at `/vendor-price/:token`, persist submitted rates in `vendor_price_inquiry_responses` and synchronize them into `vendor_price_lists`, and review comparisons in `PriceComparisonSheet` with historical rate deltas. Form interaction is standardized on slide-out Shadcn Sheets, React Hook Form + Zod inline validation, two-tier item rows, Framer Motion animations, and `cmdk` Combobox lookups.

## 5. Persistence model

| Phase                                                                                   | Tables (logical names; finalize in ERD)                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Foundation                                                                              | companies, branches, users, employees, auth_sessions, roles, permissions, role_permissions, user_role_assignments, scoped_grants, document_counters                                                                                                                                                                                                                                                                                                        |
| Foundation shared                                                                       | documents, document_versions, explicit_document_links, approval_policy_versions, approval_requests, approval_steps, approval_actions, audit_logs, outbox_jobs, notifications, notification_deliveries, idempotency_records, import_runs, import_rows                                                                                                                                                                                                       |
| Masters / CRM                                                                           | customers, customer_contacts, customer_addresses, sites, vendors, vendor_contacts, items, item_categories, brands, item_brands, units, leads, opportunities, opportunity_members, activities, reminder_rules, reminder_occurrences                                                                                                                                                                                                                         |
| Engineering                                                                             | design_jobs, design_job_members, survey_revisions, survey_revision_files, design_packages, design_package_revisions, drawings, drawing_revisions, design_customer_decisions, boq_revisions, boq_lines, estimate_revisions, estimate_lines, quotations, quotation_revisions, quotation_lines, customer_orders                                                                                                                                               |
| Project pilot                                                                           | projects, project_members, project_design_baselines, project_commercial_baselines, project_payment_plans                                                                                                                                                                                                                                                                                                                                                   |
| Purchasing                                                                              | requisitions, requisition_lines, rfqs, rfq_lines, vendor_offers, vendor_offer_lines, purchase_comparisons, selection_decisions, procurement_selection_line_awards, purchase_orders, purchase_order_revisions, purchase_order_lines, purchase_order_dispatches, goods_receipts, goods_receipt_lines, receipt_inspections, supplier_returns, supplier_return_lines, vendor_price_inquiries, vendor_price_inquiry_invitations, vendor_price_inquiry_responses |
| Inventory (implemented M1–M6, 2026-11-27)                                               | warehouses, stock_locations, stock_documents, stock_document_lines, stock_ledger_entries, stock_balances, stock_reservations, stock_transfers, stock_transfer_lines, warehouse_item_thresholds, store_replenishment_requests, material_issue_requests, material_issue_request_lines, delivery_challans, delivery_challan_lines, site_returns, site_return_lines (future: item_batches, item_serials)                                                       |
| Execution later                                                                         | project_tasks, milestones, daily_reports, report_revisions, material_consumption_links, delays, variations, expenses                                                                                                                                                                                                                                                                                                                                       |
| Quality later                                                                           | checklist_templates, inspections, test_reports, punch_items, handover_requirements, handover_evidence                                                                                                                                                                                                                                                                                                                                                      |
| Finance (implemented P9, 2026-11-29, migration `0036_last_lake.sql`)                    | invoices, invoice_lines, credit_notes, receipts, receipt_allocations, vendor_bills, vendor_bill_lines, vendor_payments, accounting_export_runs (Tally remains accounting ledger; no standalone GL)                                                                                                                                                                                                                                                         |
| AMC & Service (implemented P10, 2026-11-29, migration `0037_condemned_nico_minoru.sql`) | amc_contracts, amc_installed_assets, amc_billing_schedules, amc_visits, amc_service_tickets, amc_spare_consumptions (connects to inventory stock_ledger_entries `amc_spare_issue`, Finance invoices, CRM renewal leads & daily worker alerts)                                                                                                                                                                                                              |

Pilot project creation has nullable customer order/accepted quotation. A required immutable design baseline references exact customer-approved package/BOQ. Commercial baseline is recorded independently when accepted later. A design authorization date, actual start date and commercial acceptance date are separate fields.

Customer tax identity keeps the legacy generic tax identifier separate from optional validated GSTIN/PAN. Items and brands/makes are company-scoped many-to-many masters. Quotation lines accept only a currently active make assigned to their BOQ item, then preserve both its ID and immutable name snapshot; submission rejects missing or withdrawn selections.

Optional site surveys are separate from CAD package approval state. `survey_revisions` provides a per-job numbered draft/finalized chain; each revision records its survey date and change summary and owns private checksummed PDF/image files. Only the assigned designer creates, uploads and finalizes, while every read/download repeats normal design-job scope. Finalization requires at least one file and freezes the revision; it does not advance or block the design job.

Use UUID IDs and separate human-readable counters, unique per company/type/period. Default display format `FS-<TYPE>-<YYYY>-<000001>`; provisional calendar-year numbering, official production format remains open. Revisions append `R02`; atomic sequence/counter allocation, never `MAX()+1`. Cancelled numbers are retained.

FKs ensure valid line/document/project relationships. Explicit attachment link tables protect critical references; generic entity-type/ID pairs alone do not provide relational integrity. JSONB is suitable for snapshots/checklist answers, not primary quote/PO line or receipt allocation storage.

Timestamps for instants are timezone-aware and stored in UTC; business date fields and reminder timezone are explicit. Default timezone Asia/Kolkata. Default INR is configurable, never infer taxes. Use NUMERIC(18,2) for final money and NUMERIC(18,4) or appropriate precision for rates/quantities; exact intermediate decimal calculations and configured rounding. API decimals are strings. Payment plans reference full commercial basis, cash percentage and remainder; actual receipts are later separate records, not an assumed percentage-derived cash balance.

Editable aggregates have `row_version`, actor and timestamps. Submitted/issued revisions freeze their rows and snapshots. Deactivate referenced masters, restrict deletion, reverse posted records. Index scope+status+date, FKs, normalized contact search and document number. Measure before adding specialized infrastructure.

## 6. Transactions and concurrency

Create project under a transaction with design approval checks, permitted actor, unique opportunity/project rule, membership, exact design baseline, audit and idempotency result. It must work with quotation still pending. An idempotency retry returns the original project; a conflicting payload returns 409.

Submit/approve reads and compares the exact revision, `expectedVersion`, actor assignment, policy snapshot and active approval step within a transaction. No self-approval, including delegation. If the approval queue has no valid approver, fail with configuration requirement.

Receipt creation locks relevant PO-line aggregates, validates outstanding received quantities and approved excess/substitutions, writes lines/inspection/audit/outbox and idempotency in one transaction. Separate delivered, accepted, rejected and returned quantities avoid treating rejected deliveries as usable stock. Changing inspection does not create another receipt.

Later stock posting locks balance/reservation/source rows in consistent order; eligibility check is in transaction, not a prior unlocked read. Unique source-line posting keys prevent pilot receipts from being posted twice during inventory rollout. Choose an explicit cutover: post only eligible verified historical receipts or establish opening balances; never both for the same stock.

Repositories must use the transaction connection throughout. Short transactions exclude email/PDF/storage network calls. Handle stale edits with 409, bounded retries for recognized database concurrency errors, and operation-level idempotency for irreversible effects.

## 7. API contracts

REST `/api/v1` remains the default; no new query protocol is necessary. Representative routes:

| Method/path                                                                                                       | Purpose                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /auth/me                                                                                                      | Current user, effective permissions/scopes                                                                                                         |
| POST /auth/login, /auth/logout, /auth/refresh                                                                     | Revocable sessions and rotation                                                                                                                    |
| POST /auth/password-reset/request, /confirm                                                                       | Rate-limited token reset                                                                                                                           |
| GET/POST /crm/leads/:leadId/activities                                                                            | Scoped immutable call/meeting/note timeline                                                                                                        |
| GET/POST /crm/leads/:leadId/reminders                                                                             | Scoped reminder rule and first occurrence                                                                                                          |
| GET /crm/reminders; POST /crm/reminders/:id/complete                                                              | Current-assignee queue and versioned completion                                                                                                    |
| GET/POST /crm/leads/:leadId/attachments                                                                           | Scoped private attachment metadata/upload                                                                                                          |
| GET /crm/leads/:leadId/attachments/:attachmentId/download                                                         | Reauthorize lead scope before private streaming                                                                                                    |
| GET /crm/design-assignees; POST /crm/leads/:id/authorize-design                                                   | Eligible design assignments and replay-safe free-design handoff, not award                                                                         |
| POST /design-package-revisions/:id/submit                                                                         | Freeze/review exact package                                                                                                                        |
| POST /design-package-revisions/:id/customer-decisions                                                             | Sales records evidence and customer decision                                                                                                       |
| GET /projects; GET /projects/:id                                                                                  | Membership-scoped project register and immutable baseline detail                                                                                   |
| GET /projects/start-options/:jobId; POST /projects/from-design/:jobId                                             | Idempotent project creation from approved design; commercial award optional                                                                        |
| GET /procurement/requisitions/options; GET/POST /procurement/requisitions; GET /procurement/requisitions/:id      | Accepted-quotation & live Store-stock requisition preview, assigned sourcing directory, quotation-bound demand creation and normalized workspace   |
| POST /procurement/requisitions/:id/rfq, /offers, /select                                                          | Internal RFQ creation, complete offer capture and reasoned manager selection                                                                       |
| GET /procurement/substitution-reviews; GET /procurement/substitution-reviews/:id                                  | Assigned design-head queue and commercial-redacted technical comparison                                                                            |
| POST /procurement/substitution-reviews/:id/lines/:lineId/decision                                                 | Immutable exact-line engineering approve/reject reason                                                                                             |
| POST /quotation-revisions/:id/submit, /issue, /accept                                                             | Explicit commercial transitions                                                                                                                    |
| POST /approval-requests/:id/approve, /return, /reject                                                             | Authorized revision-bound decisions                                                                                                                |
| POST /purchase-comparisons/:id/select                                                                             | Supplier choice + justified exceptions                                                                                                             |
| POST /purchase-order-revisions/:id/submit, /issue                                                                 | Purchase review and immutable issue                                                                                                                |
| POST /purchase-orders/:id/goods-receipts                                                                          | Partial delivery with PO-line references                                                                                                           |
| POST /goods-receipts/:id/inspect                                                                                  | Acceptance/rejection by assigned reviewer                                                                                                          |
| POST /execution/projects/:projectId/variations/:variationId/trigger-material-plan                                 | Allocate Store stock MIR and/or supplementary procurement requisition for customer-approved variation extras                                       |
| GET /quality/projects/:projectId/handover/closure-readiness                                                       | Live commercial closure reconciliation of open POs, unverified DCs, leftover project site stock, unpaid customer invoices, and unpaid vendor bills |
| POST /quality/projects/:projectId/punch-items/from-quality-failure                                                | Spawn a punch item linked to a failed quality inspection or rejected protocol test report                                                          |
| GET/POST /finance/invoices, /invoices/from-milestone/:milestoneId, /invoices/:id/approve-and-issue, /credit-notes | Milestone/direct customer billing, anti-self-approval, immutable demo PDFs, and credit notes                                                       |
| GET/POST /finance/receipts, /receipts/:id/verify, /receipts/:id/allocate, /receipts/:id/reverse                   | Cash/non-cash receipts, independent verification, idempotent invoice allocation, and reversals                                                     |
| GET/POST /finance/vendor-bills, /vendor-bills/:id/approve, /vendor-payments, /vendor-payments/:id/verify          | 3-way PO/GRN bill matching, variance approvals, and vendor payment verification                                                                    |
| GET /finance/projects/:projectId/pnl; GET/POST /finance/exports/tally                                             | Exact decimal Project P&L + Cash/Non-Cash Plan vs. Actuals and audited Tally exports                                                               |
| GET /search                                                                                                       | Scope and field-filtered metadata search                                                                                                           |
| GET /crm/imports/:type/template; POST /crm/imports/:type/stage                                                    | Controlled customer/open-lead workbook and server-side staging                                                                                     |
| GET /crm/imports/:id; POST /crm/imports/:id/commit                                                                | Creator-scoped preview and restart-safe row-result commit                                                                                          |
| POST /crm/leads/bulk/assign; POST /crm/leads/bulk/reminders                                                       | Versioned, scope-checked permitted bulk actions (maximum 100 selected leads)                                                                       |
| GET/POST/PUT /masters/vendors, /items, /item-categories, /units                                                   | Permissioned operational masters with allowlisted lists and versioned updates                                                                      |
| POST /masters/:resource/:id/deactivate                                                                            | Audited deactivation; no destructive master deletion                                                                                               |
| GET /documents/:id/download                                                                                       | Authorization followed by expiring file access                                                                                                     |

Collections use bounded page/limit, filter and sort allowlists, stable tie-breaking ID and matching scoped total queries. Default page size 20, limit cap 100. Query keys include identity/scope/filter/pagination. Service derives actor/company from authenticated context, not user-supplied ownership.

The `design_jobs` handoff records the exact lead/opportunity and sales-assigned design head first; `designer_user_id` remains nullable with `awaiting_designer` status until that head assigns an eligible engineer. Optional survey, notes, actor and time remain separate. Package revisions allow multiple private CAD originals and PDF previews.

Lead purpose and market sector are company-scoped configurable masters. A sector has versioned technical BOQ templates (`boq_templates`) containing ordered active generic items (with legacy template approvers optional/nullable). Category is inherited through the item family; families hold reusable scope and typed specification definitions, and stable item rows hold generic variant values and unit. Technical BOQ revisions follow `draft` → `design_head_review` → `approved` (or `returned`) under non-admin anti-self-approval. Commercial pricing moves directly to Quotation preparation, where `item_brand_offerings` and immutable effective-dated `item_rate_versions` supply auto-fetched defaults (`default_supply_rate`, `default_labour_rate`, `default_misc_rate`) alongside draft-level overrides (`is_rate_overridden`), bulk markup %, and `nextStepReadiness` checks while keeping issued snapshots immutable.

Implemented CRM reminder recurrence is occurrence-driven: a transaction creates the rule, first occurrence and due outbox job; when a due job is claimed, the worker transactionally inserts the next daily/weekly/monthly occurrence plus its unique deduplicated job before attempting external delivery. The in-app occurrence is the durable baseline, so a disabled or failing provider cannot break recurrence. The worker emails only the active assigned employee, retries transient/rejected sends with a stable outbox-derived Message-ID and marks completion only after SMTP accepts the intended recipient; acceptance is not mailbox delivery and uncertain outcomes can duplicate mail. Implemented lead attachments use Multer disk storage with generated names, PDF/JPEG/PNG allowlisting, a 20 MiB cap and SHA-256 metadata. Storage names remain server-private and every metadata/download request first proves access to the parent lead.

Implemented design deadlines store assignment, current due time, first-submission completion and an immutable three-entry extension ledger. Assignment and each extension enqueue a due outbox job keyed by design job and deadline. The worker compares the payload deadline with the current row, so superseded extension jobs and already-completed work become safe no-ops; a current overdue job inserts recipient-scoped notifications for the designer and design head. The generic notification API always filters by company plus current recipient, supports server search/filter/sort/pagination, and uses optimistic read state.

Proposed envelope: success `{ data, meta?, requestId }`; error `{ error: { code, message, fieldErrors?, missingRequirements? }, requestId }`. Use 400 malformed, 401 unauthenticated, 403 forbidden, 404 undisclosed/unavailable, 409 version/transition/idempotency conflict, 422 validation. Do not leak SQL/stack traces. `allowedActions` improves UI but server rechecks on execution.

### Query API example (illustrative contract)

```ts
import { queryOptions } from "@tanstack/react-query";

export const projectQueries = {
  detail: (sessionKey: string, projectId: string) =>
    queryOptions({
      queryKey: ["session", sessionKey, "projects", "detail", projectId],
      queryFn: async ({ signal }) => {
        const response = await api.get<ProjectEnvelope>(
          `/projects/${projectId}`,
          { signal },
        );
        return response.data.data;
      },
      staleTime: 30_000,
    }),
};
```

`api` and `ProjectEnvelope` represent the shared Axios client and validated DTO. Never use auth tokens in cache keys. Session key is an opaque nonsecret identity/version key. Branch UI filter is not authorization. Mutations explicitly invalidate affected lists/details/queues; financial/stock/approval actions wait for server success. Clear/cancel sensitive queries and unmount preserved tabs on logout/revocation/identity change. Do not persist business caches in browser storage by default.

## 8. Sessions, documents and imports

Secure HttpOnly cookies, HTTPS, intentional SameSite/CSRF/origin policy and bounded refresh retries. Every request checks session revocation and effective permissions, so leaving employees lose access immediately even if their JWT has not expired. Password reset uses hashed short-lived single-use tokens; reset/block revokes affected sessions. Redact credentials, sensitive financial data and private URLs in logs.

Files use private keys per immutable version, metadata/checksum/type/size, uploader, readiness state and explicit record links. Default limits: PDF/image 20 MiB each, CAD 100 MiB each; the implemented P2 customer/open-lead Excel import is capped at 5 MiB and 500 non-empty rows. Validate content and extensions; original name is display-only. CAD is download-only; PDFs are rendered in a constrained preview. No arbitrary active HTML/SVG/archive/executable previews. Signed links are short-lived; immediate revocation stops new links, existing links have bounded expiry. Objects become attached only after authorized finalize; abandoned cleanup checks state before deletion.

The P2 importer stages up to 500 customer or open-lead rows, validates headers/content/references/permissions/duplicates on the server, rejects formulas, previews errors/warnings and commits only valid rows. The original `.xlsx` is retained privately with checksum metadata. Each record creation and its row result commit in the same transaction; a versioned batch claim prevents concurrent commit, completed rows are skipped on recovery, and failed/invalid rows remain visible. The whole workbook is not described as atomic. Future larger imports require measured chunk limits and worker execution. Protect spreadsheet exports against formula injection.

## 9. Jobs and provider boundaries

Outbox/job fields: type/versioned payload, dedup key, due time, attempts, status, lease owner/expiry, safe last error and result timestamps. Worker claims with database locks/leases, recovers expired leases, retries with backoff and presents final failures for authorized retry. Recurring reminders materialize timezone-aware deduplicated occurrences; no process-only timers.

Record in-app notification separately from each channel delivery. Persist queued/sent/delivered/failed/unknown according to provider evidence. The implemented SMTP boundary supports password resets and internal due reminders; its completed job state records SMTP recipient acceptance only, not mailbox delivery. Provider callbacks and a richer per-channel delivery ledger remain future work. Retry policies account for uncertain external sends; no exactly-once promise. Internal notifications go to authorized assignees/approvers. Customer/vendor sends require an explicit user action and resolved recipient, even though those parties have no login.

## 10. Deployment and operations

Provisional multi-company single-repo VPS topology (`deploy/clients.json`, `ecosystem.config.cjs`, `deploy/nginx/client-site.conf.template`, `deploy/scripts/`): shared code and build artifacts (`server/dist`, `client/dist`, Drizzle migrations) are deployed per client under `/srv/erp/clients/<clientKey>/current`, with isolated `.env` (setting `COMPANY_PROFILE_KEY`, `PORT`, `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, optional `COOKIE_DOMAIN`, `DATABASE_URL`, and absolute `UPLOAD_ROOT`), separate PostgreSQL database, separate Nginx vhost proxying `/api/` to `127.0.0.1:<apiPort>`, and separate PM2 fork pairs (`api-<clientKey>` defaulting to `750M` because only the API spawns headless Chromium for PDF generation, and `worker-<clientKey>` defaulting to `350M`). Pair PM2 memory thresholds (Node RSS only, excluding Chromium children) with systemd/cgroup limits, swap, and `PDF_RENDER_CONCURRENCY=1` on constrained hosts; use AlmaLinux 8 SELinux (`httpd_can_network_connect`, `httpd_sys_content_t` on `client/dist`). Previously: single-instance topology via `ecosystem.config.cjs` fallback when `deploy/clients.json` is absent.

Multi-company runtime boundaries:

- **Profile Registry (`server/src/config/profiles/`):** Zod-validated deployment profiles (`fire_relief`, `kanha_fire_safety`) enforcing module dependency graphs at boot with zero circular imports into `core/`.
- **Module Gate (`server/src/core/http/moduleGate.ts`, `client/src/app/ModuleRoute.tsx`):** Authoritative server `requireEnabledModule(key)` returns `404 MODULE_DISABLED` on disabled feature routers while leaving `/api/v1/health`, `/api/v1/auth`, `/api/v1/notifications`, `/api/v1/admin`, and `/api/v1/platform/*` ungated; React client uses `GET /api/v1/platform/bootstrap` (`useCompanyProfile`, user-scoped `platformBootstrapQuery`) for neutral-until-loaded branding, dynamic runtime `CSRF_COOKIE_NAME`, nav hiding, and route guards.
- **Template Registry (`server/src/infrastructure/documents/templates/registry.ts`):** Lookup table mapping `activeCompanyProfile.templates.*` slots (`boqPdf`, `quotationPdf`, `purchaseOrderPdf`, `deliveryChallanPdf`, `invoicePdf`, `creditNotePdf`, `amcReportPdf`, `supplierReturnPdf`) to concrete PDF renderers without conditional client branching in services.
- **Document Prefixing (`server/src/infrastructure/documents/documentNumberPrefix.ts`):** Generators that historically emitted `FS-` (`CRM`, `QUOTATION`, `PROJECT`, `REQUISITION`/`RFQ`, finance `INV`/`CN`/`RCP`/`VB`/`VP`) resolve `company_commercial_settings.document_number_prefix` within the active transaction (falling back to `activeCompanyProfile.defaults.defaultDocumentPrefix`), leaving bare operational sequences (`PO`, `GRN`, `RTV`, `AMC`, `DC`, `MIR`, `SRR`, `DPR`, `INS`, `TR`, `PCH`, `EXP-TALLY`, `PRI`) untouched.

Current implemented environment contracts include `NODE_ENV`, `PORT`, `COMPANY_PROFILE_KEY` (required in production), `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, optional `COOKIE_DOMAIN`, `DATABASE_URL`, `APP_ORIGIN`, `BUSINESS_TIMEZONE`, `UPLOAD_ROOT` (required absolute path in production), upload/PDF/log/session settings, and mail delivery mode. SMTP mode conditionally requires host and sender, validates port/secure mode and requires username/password as a pair; local-file delivery is forbidden in production. Future storage drivers and additional channel/provider settings follow the same conditional validation rule. `.env.example` has placeholders only; never put secrets in Vite variables.

CI installs lockfiles, typechecks, lints, builds, runs relevant isolated domain/API tests, and checks migrations. One controlled migration job deploys reviewed SQL; no automatic production schema push. Health distinguishes live process from ready database/provider dependencies. Monitor API errors, permission failures, worker lag, failed jobs, storage operations and later stock reconciliation.

Pilot requires database+document backup and an actual restore exercise. RPO/RTO, hosting capacity and retention have no company-approved numbers yet. Demo load is the provisional fixture in prd.md, not a service-level promise. Runbooks document restore, user departure, failed deliveries, import recovery and deployment rollback.

## 11. Verified documentation references

Official references consulted 2026-10-08; installed package compatibility must still be checked during repository setup.

- [React useActionState](https://react.dev/reference/react/useActionState): optional form action state; this design does not require Server Functions.
- [React Activity](https://react.dev/reference/react/Activity): optional visibility/state preservation, not authorization.
- [TanStack queryOptions](https://tanstack.com/query/latest/docs/framework/react/reference/functions/queryOptions): share typed query definitions across hooks and imperative usage.
- [shadcn CLI](https://ui.shadcn.com/docs/cli) and [Vite setup](https://ui.shadcn.com/docs/installation/vite): preserve the supplied preset/base/template and inspect generated files.

Version-dependent decisions are revisited when the starter is available. The architecture and rules above are project decisions, not claims from those references.
