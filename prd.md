# Fire Safety — Product Requirements Document

Current Implementation Baseline · Owner: Darshan Shah · Authoritative Product Specification

> Canonical companion specifications: [architechture.md](architechture.md), [rules.md](rules.md), [phase.md](phase.md), [design.md](design.md), [memory.md](memory.md), and module specifications under `docs/modules/`. Chronological release history lives in `docs/changelog/`.

## 1. Purpose and Authority

Fire Safety is an internal ERP platform replacing scattered paper workflows and spreadsheets while keeping Tally as the external accounting source during pilot (`B-16`). One shared codebase/`main` branch runs isolated single-company silo deployments (`fire_relief` and `kanha_fire_safety`), each with dedicated `.env`, PostgreSQL database, PM2 API+worker processes, absolute `UPLOAD_ROOT`, domain, and cookies (`B-35`; see [docs/modules/multi-company.md](docs/modules/multi-company.md)).

Implemented ERP coverage includes P1–P10 core and extended modules (Identity/RBAC, CRM, Free CAD Design & Technical BOQ, Quotations, Projects, Sourcing & PO/GRN/RTV Procurement, Store Inventory/DC/POD, Site Execution/DPR/Variations, Quality & Statutory Handover, Commercial Finance/Tally Exports, AMC Contracts/Visits/Tickets), Generic Excel Data Exchange (Runs 1–3), Workstreams A/B/C security/storage/worker hardening, Administrator Compensating Controls, and the Per-Silo Schema-Version Guard.

Requirement labels:
- **Confirmed:** Explicitly selected or specified by the user.
- **Default:** Implemented configurable choice within delegated scope, not an invented claim about company-specific policy.
- **Open:** External company, finance-owner, or provider rollout input tracked in Section 11.

Both a **customer-approved CAD design revision** AND a formally **Accepted quotation revision** are mandatory before starting a project (`409 Conflict` otherwise, superseding older `D21` notes).

## 2. Capabilities and Scope Summary

- **CRM & Masters:** Searchable customers, multiple contacts/addresses/sites, validated optional GSTIN/PAN, duplicate customer merge (`crm.customer.merge`), leads, opportunity conversion & attachments, call/meeting activities, recurring outbox reminders, and deactivated-never-deleted vendor, unit, category, item family, brand/offering, and rate-version masters.
- **Engineering, BOQ & Quotations:** Assignment-scoped free CAD package revisions (DWG/DXF + PDF preview), optional numbered survey revisions, 2-day design clocks with reasoned extensions, Technical-Only BOQs (`draft -> design_head_review -> approved`, zero pricing visibility), editable master-default Quotations (11-column internal view/Excel, 7-column redacted customer PDF `boq-reference-v6-customer`, bulk markup, `nextStepReadiness`, cash/non-cash plans post-acceptance).
- **Projects & Procurement:** Idempotent project creation from Accepted Quotations + approved Design (`project_design_baselines`, `project_commercial_baselines`), Accepted-quotation/SRR requisitions with brand-exact live Store availability preview, multi-vendor RFQs/price inquiries (`PRI-*`), reasoned comparisons (`>= 2` offers default or exception), per-line split awards, PO revisions/short-close/Email+MSG91+WhatsApp dispatch, GRNs (with manager overdelivery approval), and RTV supplier returns.
- **Store Inventory & Site Execution/Quality:** Warehouse balances and ledgers across `MAIN`, `IN_TRANSIT`, and `SITE` locations; `MAIN`-only low-stock Min/Max alerts; `SRR`, `MIR`, `DC` PDFs, photo-required `POD`, discrepancies, and `RTN` site returns; project tasks/milestones, optional daily DPRs (reversing stock on return/revision), delay cascading, approved scope variations, quality checklists, punch-list retests, and mandatory Clearance Certificate + Fire NOC + Completion handover evidence.
- **Commercial Finance & AMC:** Customer invoices (`FS-INV-*`), credit notes (`FS-CN-*`), cash/non-cash receipts (`FS-RCP-*`), 3-way PO/GRN vendor bills (`FS-VB-*`) and payments, Project P&L, Tally export (`xlsx`/`csv`/`tally_xml`), AMC contracts (`AMC-*`), installed site assets, preventive maintenance reports (`AMCV-*`), breakdown tickets, and spare consumption.
- **Data Exchange, Platform & Governance:** Generic Excel `.xlsx` templates/imports/exports across `items`, `clients`, `vendors`, `employees`, `opening-stock`, and `active-amcs`; scoped global search (`Cmd+K`); unified `/approvals` inbox + escalation worker; P6–P10 operational dashboard; immutable `audit_events`; admin override alerts/monthly reports/dual-approval countersigns; and startup schema guards.
- **Out of Committed Pilot Scope:** Full standalone double-entry general ledger replacing Tally, HR/payroll, external customer self-service portals, e-commerce, and native offline mobile apps. External WhatsApp (`MSG91`) and SMS adapters are implemented cleanly, with live external delivery gated on provider credentials and verified recipients.

## 3. Organization, Roles and Access

Accounts are admin-created with 6–8 character passwords (upper, lower, digit; legacy hashes remain valid on login), password reset tokens, workload handover checks on leave/offboarding, and immediate `access_version` + `auth_sessions` revocation on disable or role/email change. Employees may belong to multiple branches and projects, but branch membership never exposes unrelated branch projects.

Implemented role templates (`server/src/core/security/permissions.ts`):
- **`system_admin`:** Holds all permissions and company-wide record access plus audited self-approval overrides, constrained by compensating controls: unconditional append-only `audit_events` DB triggers, real-time management alerts (`security.admin_override_alert` / `platform.admin_override_alert`), monthly IST override reports, and mandatory second-approver countersignature (`409 DUAL_APPROVAL_REQUIRED`) at/above the configurable monetary threshold (default `500000.00` INR) as well as unconditionally on self-role updates and disabling another active `system_admin`.
- **`management`:** Company-scoped oversight, project start/closure exceptions, financial approvals, and dual-approval countersigning/monthly override governance reports.
- **`sales_executive` / `sales_manager`:** Assigned leads, customer/site masters, design authorization (manager assigns Design Head), quotation preparation/approval/issue, post-acceptance payment plans, project start (`sales_manager`), and customer decision evidence.
- **`design_engineer` / `design_head`:** Assigned CAD/survey revisions, Technical-Only BOQs (`design_head` approves/returns BOQs and design packages, assigns engineers, and performs advisory substitution/quality reviews).
- **`purchase_executive` / `purchase_manager`:** Vendor/item masters, effective item rate versions (`purchase_manager`), quotations (purchase staff may prepare quotations where permitted), requisitions, RFQs, price inquiries, vendor comparisons/split selections, and PO creation/approval/issue/amendment/short-close/RTV settlement (`purchase_manager`).
- **`receiver` / `storekeeper`:** Assigned warehouse operations, GRN recording/inspection, stock adjustments/transfers, Min/Max thresholds, `SRR` submissions, `MIR` dispatch (`DC`), discrepancy handling, and opening-stock Data Exchange.
- **`site_engineer` / `project_manager`:** Assigned project schedules, DPRs, POD verification, site returns, delays/variations, quality inspections/handover, and AMC visits/tickets.
- **`accountant`:** Company/portfolio finance operations (invoices, credit notes, cash/non-cash receipts, vendor bills/payments, Project P&L, and Tally exports).

Field DTO redaction: technical/store roles never receive selling margins, customer cash splits, or unpermitted vendor bank details; public links never auto-verify vendor bank defaults (`POST /api/v1/masters/vendors/:id/bank-accounts/:bankAccountId/verify` requires `procurement.vendor.manage`). Non-administrators are strictly blocked from self-approval across all workflows and delegations. Pending approval aging and 1-business-day reminder / 2-business-day supervisor escalation share `countBusinessDaysBetween` (`Asia/Kolkata`, configurable `workWeekDays` per company profile).

## 4. Primary End-to-End Lifecycle

1. **Lead & Opportunity Conversion:** Sales qualifies an assigned lead; Lead -> Opportunity conversion uses a pre-filled Customer/Contact/Site modal and uploads Opportunity documents readable by assigned Design Heads and Engineers (raw Lead uploads are disabled).
2. **Free CAD Design & Optional Survey:** Design authorization assigns a Design Head, who assigns an eligible Design Engineer (starting a 2-calendar-day submission clock, extendable up to three 3-day reasoned extensions). Optional numbered survey revisions freeze private evidence without blocking CAD.
3. **Design Approval & Technical-Only BOQ:** Design Head internally approves CAD; Sales records exact-revision customer approval, change requests, or design abandonment (syncing CRM Lost/Hold state). Engineers prepare Technical-Only BOQs from sector templates with zero pricing (`draft -> design_head_review -> approved`).
4. **Master-Default Quotation & Acceptance:** Quotations auto-fetch active `item_brand_offerings` and `item_rate_versions` (`is_rate_overridden`, `PATCH /bulk-markup`, 7-day default validity), redact internal cost columns on customer PDFs (`boq-reference-v6-customer`), require independent approval before issue, and record customer Acceptance or Decline (`keep_negotiating`, `mark_lost`, `put_on_hold`).
5. **Project Start & Sourcing Fulfillment:** Only after both **Accepted** quotation and **customer-approved design** baselines exist, an authorized manager starts the project (`409 Conflict` otherwise). Purchase or `/procurement/fulfillment` checks `(warehouse_id, item_id, brand_offering_id)`-exact free Store stock, raises `MIR` for available stock, and binds Procurement Requisitions to Accepted Quotation lines (or `SRR`s).
6. **Vendor Comparison, Split POs, GRN & Store Delivery:** Purchase collects `>= 2` offers (or `PRI-*` responses) and awards whole offers or individual lines across winning vendors, issuing immutable PO PDFs (`R00`/`R01` amendments, `short_closed`, deliberate Email/MSG91/WhatsApp dispatch). Store/Receivers log GRNs (`MAIN` reserved for `project_allocation_qty` vs free replenishment, or `direct_to_site`), handle overdelivery/RTV returns, and dispatch `MIR -> DC` with mandatory photo POD.
7. **Execution, Quality, Finance & AMC:** Teams track milestones/tasks, optional DPRs (atomic `SITE` stock deduction/reversal), delays, variations, quality punch-list retests, and mandatory Clearance Certificate + Fire NOC + Completion handover. Finance issues invoices/credit notes, reconciles cash & non-cash receipts against full commercial basis, performs 3-way vendor bill matching, and exports to Tally. Completed projects convert cleanly to AMC contracts (`amc_*`) with PM visits and service billing.

Cardinality invariants: one opportunity maps to at most one active design package and one idempotent project; an opportunity may hold multiple quotation revisions; customers hold multiple contacts, addresses, and sites.

## 5. CRM Requirements

- **CRM-01:** Capture inquiry name, contact/company identity, phone, email, address, service required, configurable `lead_purpose` and `market_sector`, source, owner, call notes, and reminders (name plus at least one contact method required; optional unknown details remain blank). Raw Lead uploads are disabled (`409 LEAD_ATTACHMENTS_DISABLED`); initial files attach during Lead -> Opportunity conversion or on Opportunities.
- **CRM-02:** Lead stages: `New`, `Contacted`, `Qualified`, `Design authorized`, `Commercial negotiation`, `Won`, `Lost`, `On hold`. Transitions audit actor/timestamp; `Lost` records reason; `Won` aligns with commercial acceptance rather than design authorization alone.
- **CRM-03:** Qualification/conversion atomically links or creates customer, primary contact, and optional site while preserving lead history. An active site is mandatory before project start.
- **CRM-04:** Normalize phones/emails and surface duplicate warnings; never auto-merge customers. Duplicate merges require `crm.customer.merge`, preview, and atomic child/commercial re-linking (`merged_into_customer_id`).
- **CRM-05:** Customer creation captures customer type (`corporate`/`individual` etc.), legal/display identity, optional unique-per-company validated GSTIN/PAN, primary contact, billing address, and optional project sites.
- **CRM-06:** Record call/meeting/note activity timelines and recurring follow-up rules/occurrences (`daily`/`weekly`/`monthly`) assigned with explicit user, timezone, due date, and completion tracking.
- **CRM-07:** Support multiple customer contacts, addresses, and sites while separating legal entity name from display/contact names; editable service categories remain company masters.

## 6. Engineering, BOQ and Quotation Requirements

- **ENG-01:** Sales management assigns only an active Design Head; that head selects an active Design Engineer. Optional numbered `survey_revisions` preserve survey dates, summaries, and up to 25 PDF/JPG/PNG/WebP evidence files (`20 MiB` max each).
- **ENG-02:** Each `design_package_revisions` entry accepts multiple DWG/DXF CAD files (`100 MiB` max) and separate PDF previews (`20 MiB` max). Finalizing a package or survey locks its exact file set (`415`/`409` guards on invalid/duplicate uploads).
- **ENG-03:** Design flow: `Draft -> Submitted -> Internally Approved / Returned -> Sent -> Customer Approved / Changes Requested / Abandoned`. Submission freezes bytes; revisions increment cleanly on return.
- **ENG-04:** Technical-Only BOQs instantiate sector templates (`boq_templates`) as editable ordered scope/quantities with zero pricing or internal cost visibility (`draft -> design_head_review -> approved` or `returned`), with Design Head anti-self-approval (`engineering.design.review`). Families own typed specifications and category inheritance; items own generic attributes/units and branded/unbranded `item_brand_offerings` with effective-dated `item_rate_versions`.
- **ENG-05:** Project start (`POST /api/v1/projects/from-design/:jobId`) requires **both** a customer-approved design revision/evidence baseline **and** a formally **Accepted** quotation revision (`409 Conflict` otherwise), recording start dates, reason, site, and explicit members without retroactive baseline mutation.
- **ENG-06:** Quotations auto-populate from Approved BOQs and effective master `item_brand_offerings` / `item_rate_versions` (`default_supply_rate`, `default_labour_rate`, `default_misc_rate`), allow draft rate edits (`is_rate_overridden`) and `PATCH /bulk-markup` without mutating Master Data, and compute `markup = (supply + labour) × % / 100` (excluding `miscellaneous` from markup base). Defaults: INR, **7-day validity** (`quotation.defaults.ts`), editable terms/bank details, full 11-column internal view/Excel (`INDEX/MATCH` input sheet), and redacted 7-column customer PDF (`boq-reference-v6-customer`).
- **ENG-07:** Independent approval (`engineering.quotation.approve`, blocking non-admin contributors) precedes external issue; customer decisions record exact-revision Acceptance or Decline (`keep_negotiating`, `mark_lost`, `put_on_hold`).
- **ENG-08:** Accepted quotations attach an immutable commercial baseline at project start and unlock project-linked Store MIRs and Procurement Requisitions; later quotation revisions/variations follow explicit amendment paths.
- **ENG-09:** Every submitted quotation line binds to one `item_brand_offerings` selection (including explicit unbranded services) and freezes brand/model/SKU/rate/markup snapshots so later master changes never alter issued quotations.

### Cash and Non-Cash Payment Clarification (`B-08` / `D20`)
Technical BOQs always preserve 100% of physical quantities regardless of payment mix. After customer quotation acceptance, authorized sales management configures a cash/non-cash payment split totaling 100% against the full commercial value (`B-08`). A payment plan is a forecast only, never proof of payment: actual cash and non-cash receipts are recorded separately (`receipts`), verified independently, and included in Project P&L and Tally reconciliation without hidden ledgers or omitted cash receipts.

## 7. Procurement and Store Requirements

- **PUR-01:** Vendor masters capture legal/display identity, vendor type, contacts, multi-addresses, optional tax/verified bank accounts (`procurement.vendor.manage`), and document vault attachments. Public onboarding tokens never auto-verify payable bank accounts.
- **PUR-02:** Project requisitions bind to **Accepted Quotation** revision lines (or open Store `SRR`s), preview `(warehouse_id, item_id, brand_offering_id)`-exact `MAIN` free Store stock (`MainFree`), active MIRs, open POs, and net suggested PO quantities, while retaining justification on extra requests.
- **PUR-03:** RFQs/Price Inquiries (`PRI-*`) compare normalized vendor offers (default `>= 2` valid offers per awarded scope; fewer requires recorded purchase-manager exception). Whole-offer or per-line split awards generate separate draft POs per winning vendor.
- **PUR-04:** Comparisons normalize currency, unit, tax basis, freight, lead time, make/spec, payment terms, and warranty. Lowest price is optional with mandatory selection reason; engineering technical substitution reviews (`procurement.substitution.review`) are optional/advisory and never block selection or PO generation (`B-11` / `B-26`).
- **PUR-05:** Draft/submitted/approved/issued POs link vendor, project/requisition lines, delivery terms/location, and tax breakdowns. Deliberate vendor dispatch sends issued PO PDFs via Email, `MSG91`, or manual `wa.me` with logged `purchase_order_dispatches` state.
- **PUR-06:** Every PO revision requires purchase-manager approval (`procurement.purchase_order.approve`); admin self-approvals at/above the dual-approval threshold (`500000.00` INR default) require second-approver countersignature.
- **PUR-07:** Goods receipts reference exact PO lines (`delivered`, `accepted`, `rejected`, `returned`), block excess receipts (`422 OVERDELIVERY_REQUIRES_APPROVAL`) absent `procurement.purchase_order.approve`, support direct-to-site or warehouse receipts, and track Supplier Returns (`RTV-YYYY-XXXXX`) with Challan PDFs and replacement/credit settlement.
- **PUR-08:** Submitted/issued POs are immutable; changes use amendment revisions (`R01`) or `short_closed` closure with mandatory reason, blocking further receipts and releasing unfulfilled open-PO projections for Store Min/Max evaluation.
- **PUR-09:** Verified warehouse GRNs post atomically to brand-exact `stock_balances` & `stock_ledger_entries` (`project_allocation_qty` auto-reserved; `store_replenishment_qty` free in `MAIN`). Low-stock evaluation uses **`Effective = MainFree = max(0, MainOnHand - MainReserved)` strictly at the `MAIN` warehouse location** (excluding outbound `IN_TRANSIT`, `SITE`, and open POs), firing one deduplicated alert episode when `MainFree < min_stock` and resetting only when `MainFree >= min_stock`.

## 8. Execution, Quality, Finance & AMC Requirements

- **Inventory & Fulfillment:** Store (`MAIN`, `IN_TRANSIT`, `SITE`), `SRR` -> Purchase, Purchase `MIR` -> `DC-YYYY-XXXXX` PDF -> photo-required Site `POD` (`discrepancy_pending` lock + reconciliation) -> `RTN-YYYY-XXXXX` site returns; non-negative stock enforced. Stock valuation method & serial/batch tracking remain open policy choices (`Section 11`).
- **Execution & DPRs:** Tasks with predecessor dependencies, milestone billing triggers (`ready_for_invoicing`), optional daily DPRs (deducting `SITE` stock once upon approval and reversing cleanly on return/revision), delay cascading, site variations updating revised baselines & triggering supplementary material plans, and site petty expenses.
- **Quality & Handover:** Checklist templates, quality inspections, protocol test reports, failure-linked punch items requiring independent passed retests on critical/major snags, and mandatory accepted **Clearance Certificate + Fire NOC + Practical Completion Document** (`60d`/`30d` NOC expiry worker alerts). Final closure runs pre-closure checks across open POs, unverified DCs, site stock, and unpaid invoices/bills (audited Management/Admin exception supported).
- **Finance & AMC:** Invoices (`FS-INV-*`), credit notes (`FS-CN-*`), cash/non-cash receipts (`FS-RCP-*`), 3-way PO/GRN vendor bills (`FS-VB-*`) and payments, Project P&L, Tally exports (`EXP-TALLY-*`), plus AMC contracts (`AMC-*`), assets, PM service PDFs (`AMCV-*`), breakdown tickets, spare consumption, renewal leads, and scheduled billing/expiry/refill alerts. Printed financial/commercial PDFs display `DEMO / NOT FOR PRODUCTION` banners until `is_production_commercial_enabled` is turned on per company.

## 9. Shared Functional Requirements

- **Search & Queues:** Global search (`GET /api/v1/search`) and unified Approvals Inbox (`GET /api/v1/approvals/pending` + dual-approval countersign tab) enforce exact module, record, and field-level permissions before counting or returning DTOs.
- **Data Exchange:** Authoritative `/api/v1/data-exchange` `.xlsx` templates, dry-run validation, atomic advisory-locked imports (max `5 MiB`, `500` rows, formula rejection, numeric-in-text rejection, UTC dates), and formula-neutralized (`neutralizeSpreadsheetCell`) scoped exports across `items`, `clients`, `vendors`, `employees` (admin-only with `?confirmAdminGrant=true`), `opening-stock`, and `active-amcs`.
- **Immutable Prints & Audit:** All PDF renders occur outside database locks and record SHA-256 checksums + immutable private files (`sendPrivateFile`). Every business transition and override writes append-only `audit_events` guarded by DB triggers (`55000`).

## 10. Nonfunctional Requirements and Acceptance Baseline

- Responsive React UI supporting light/dark/system themes, keyboard navigation, Sonner mutation feedback, persistent `Alert` error banners, and dirty-form preservation across background refetches (offline durable sync remains out of scope).
- Security enforcement: `scrypt` password hashing (`N=32768, r=8, p=1`), `HttpOnly` revocable cookie sessions, double-submit CSRF + `originGuard`, IP rate limits, `multer.memoryStorage()` prohibition, magic-byte/PDF-active-content/ZIP-bomb upload checks, `.root-id` silo upload binding, non-superuser PostgreSQL runtime roles, and boot-time `assertSchemaUpToDate()` (`GET /api/v1/health` `200`/`503`).
- Provisional performance fixture: `20` users, `10` concurrent sessions, `10,000` leads, `100` projects, `1,000` vendors targeting `< 2s` scoped directory/search queries on staging hardware.
- Core acceptance journey verified through unit, client, and PostgreSQL integration suites: Lead -> Opportunity -> Free CAD Design -> Customer Design Approval -> Technical BOQ -> Quotation Approval & Customer Acceptance -> Accepted-Quotation Project Start -> Store MIR/DC/POD + Split PO/GRN/RTV -> Execution/Quality Handover -> Finance/Tally & AMC -> Admin Compensating Controls & Schema Guard.

## 11. Open Production Rollout Items

| Open Item | Owner | Applies To |
| --- | --- | --- |
| Live company legal/GST/PAN, bank details, logo, and `is_production_commercial_enabled` sign-off | Company Sponsor / Finance | Official production PDFs & statutory tax/numbering (`O05`) |
| Production `workWeekDays` confirmation & holiday exception calendar (`TODO(holiday-calendar)`) | Operations / Admin | Business-day aging & escalation clocks |
| Inventory valuation method (FIFO/weighted avg) & optional batch/serial tracking | Store / Finance Leads | Future valuation reporting |
| Clearance Certificate / Fire NOC / Completion exact issuer titles & checklist templates | Quality / Project Heads | Handover compliance sign-off |
| Production SMTP credentials (`MAIL_DELIVERY_MODE=smtp`), `SECURITY_ALERT_EMAIL`, `MSG91` live templates, webhook static CIDRs | Darshan + Sponsor | Live external email/WhatsApp/SMS & security routing |
| VPS runtime hardening: non-superuser DB role, `UPLOAD_AV_MODE`, `FILE_CLEANUP_MODE` (`dry_run` -> `quarantine`), EXIF retention vs `sharp` strip, backups & restore drill | Darshan + Hosting | Production cutover & ongoing DR |
