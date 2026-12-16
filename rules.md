# Fire Safety — Business and Engineering Rules

> Canonical core invariants. Detailed module specs live under [`docs/modules/`](docs/modules/):
> [Multi-Company Silos](docs/modules/multi-company.md) · [Excel Data Exchange](docs/modules/data-exchange.md) · [Storage & Workers](docs/modules/storage-workers.md) · [Inventory & Procurement](docs/modules/inventory-procurement.md) · [Security & Admin Controls](docs/modules/security-admin.md) · [HR Phases 1–4](docs/modules/hr.md)

## 1. Read & Work Priority

- **Source order:** Latest explicit user decision -> confirmed requirements -> delegated defaults -> older planning notes.
- **Specifications vs. reality:** [memory.md](memory.md), [prd.md](prd.md), [phase.md](phase.md), [architechture.md](architechture.md), and [design.md](design.md) define intent; inspect live code before claiming behavior.
- **Vertical delivery:** Implement assigned modules end-to-end (`database -> API -> UI -> verification`) without mocking dashboards or leaving empty stubs.

## 2. Core Business Invariants

- **B-01:** Multi-company single-repo silo deployment (`fire_relief`, `kanha_fire_safety`): each instance runs against an isolated DB and `UPLOAD_ROOT`. Branch/project membership never crosses silos or exposes unrelated branch projects.
- **B-02:** Employees access only explicitly assigned projects, opportunities, design jobs, or warehouses unless granted explicit audited management/finance scope.
- **B-03:** Admin creates/disables accounts and resets passwords; new/reset passwords require 6–8 chars (upper, lower, digit). Offboarding/disabling or role/email changes immediately revoke sessions and effective access.
- **B-04:** Lead confirmation authorizes free CAD work only; survey is optional and never blocks design.
- **B-05:** Design package release requires Design Head internal review plus sales-recorded customer approval naming the exact revision and evidence.
- **B-06:** *(2026-11-26, supersedes D21)* Both a customer-approved design AND an **Accepted** quotation revision are mandatory before starting a project (`409 Conflict` otherwise).
- **B-07:** Design, procurement, execution, and finance maintain independent state machines bound at project start via immutable design and commercial baselines.
- **B-08:** Technical BOQs preserve 100% of physical scope. Full contract value and the 100%-reconciled cash/non-cash payment plan stay separate; cash receipts are never omitted or disguised.
- **B-09:** Non-administrators cannot self-approve (including delegation). System administrators have company-wide access and audited overrides, subject to append-only `audit_events` triggers, real-time management alerts, monthly reports, and dual-approval countersignatures above threshold or on sensitive admin identity actions.
- **B-10:** Sourcing compares >= 2 valid vendor offers by default; fewer require a recorded purchase-manager exception. Lowest price is not mandatory; selection requires a reason.
- **B-11:** *(2026-11-03)* Technical reviews do not block offer selection; purchase cannot silently alter approved BOQ specs or quantities.
- **B-12:** Goods receipts reference exact PO lines (`delivered`, `accepted`, `rejected`, `returned`, `outstanding`); overdelivery requires authorized approval (`OVERDELIVERY_REQUIRES_APPROVAL`).
- **B-13:** Submitted/issued revisions are immutable; corrections create new revisions, amendments, or reversals. Customer POs and vendor POs remain separate records.
- **B-14:** Statutory clearance certificate, Fire NOC, and practical completion evidence remain mandatory handover documents (accepted evidence, no silent waiver).
- **B-15:** Daily progress reports support the specified fields but are not mandatory daily; stock consumption posts once per approved posting step.
- **B-16:** Tally remains the external accounting system during pilot (`finance.export.execute`); full double-entry GL awaits later scope.
- **B-17:** Never fabricate customer legal/tax/bank facts or unverified provider credentials as production truths.
- **B-18:** *(2026-12-16)* Market sectors and optional lead purposes organize versioned technical BOQ templates (`boq_templates` / `boq_template_items`, supporting section grouping, line ordering, `default_quantity`, notes, and draft cloning — strictly technical, zero rates).
- **B-19:** *(2026-12-16)* Sales management assigns the Design Head; the Design Head assigns the Design Engineer (including self-assignment, while non-admin anti-self-approval `B-09` routes self-submitted design revisions and BOQs to another `engineering.design.review` user). Packages accept multiple CAD originals and PDF previews.
- **B-20:** Design assignment starts a 2-day first-submission clock (up to three 3-day reasoned extensions); clocks pause on first submission.
- **B-21:** Notifications are strictly recipient-scoped, transactional, and deduplicated (`dedup_key`).
- **B-22:** Project start is idempotent (`1` project per opportunity) binding immutable design + Accepted quotation baselines, site, and explicit members.
- **B-23:** Catalogue items maintain brand/model offerings and effective-dated immutable rates (`item_rate_versions`). Quotation lines snapshot make/SKU/rates.
- **B-24:** Site surveys use numbered immutable finalized revisions with private checksummed files.
- **B-25:** *(2026-11-29)* BOQs are technical-only under Design Head approval; commercial costing (`supply`, `labour`, `misc`, `markup %`) lives in Quotations.
- **B-26:** Sourcing requisitions bind to Accepted Quotations or `SRR`s, preview `(warehouse, item, brand)` availability, and support per-line split awards.
- **B-27:** Costing formula: `markup = (supply + labour) × % / 100`, `quotedUnit = supply + labour + markup + misc`, rounded half-up. Misc is excluded from markup base.
- **B-28:** Vendor price inquiries (`PRI-000001`) support public tokens/MSG91 and feed price comparisons.
- **B-29:** *(2026-12-16)* Raw Leads disable file uploads (`409 LEAD_ATTACHMENTS_DISABLED`); Leads support multiple ordered services (`lead_service_categories`), and files attach on Lead -> Opportunity conversion / Opportunities (including `.dwg`/`.dxf` reference CAD files up to `100 MiB` with forced attachment download, alongside `20 MiB` PDFs/images). Leave handover, abandonment, lead hold/lost, and quotation decline stay transactionally synced.
- **B-30:** *(2026-11-26)* Customer Quotation PDFs (`boq-reference-v6-customer`) redact all internal cost/markup columns; internal UI/Excel retain them for authorized roles.
- **B-31 – B-32:** See [Inventory & Procurement Invariants](docs/modules/inventory-procurement.md) (Store/Purchase RBAC boundaries, `MAIN`-only low-stock alert episodes, DC/POD/discrepancy, short-close, PO dispatches, overdelivery, RTV).
- **B-33 – B-34:** Platform finalization (global search & approvals inbox scoping, soft customer merge, offboarding workload handover, last-branch protection, hierarchical `<entity_slug>/<subfolder>/<uuid>.<ext>` storage, `nextStepReadiness`).
- **B-35:** See [Multi-Company Silos](docs/modules/multi-company.md).
- **B-36:** See [Excel Data Exchange](docs/modules/data-exchange.md).
- **B-37:** See [Storage & Workers](docs/modules/storage-workers.md).
- **HR Phases 1–4 & Payroll Governance (`0049`–`0053`):** See [HR Phases 1–4](docs/modules/hr.md). Includes `hr_manager` vs finance/management segregation (`bank.verify`, `attendance.unlock`, `payroll.approve`, `advance.approve`, `payroll.mark_paid`, `payroll.payout.export`, `payroll.tally.export`), `mark-paid` exclusion of run preparer/submitter/approver, live-verified-bank NEFT checks, snapshot-based payslips with cross-person PAN masking, audited open-advance exit acknowledgment, and sorted Global Lock Ordering.
- **Security & Admin Governance:** See [Security & Admin Controls](docs/modules/security-admin.md).

## 3. Authorization & Privacy

- Enforce authentication, CSRF, module gate (`requireEnabledModule`), action permission, record scope, workflow state, and field redaction in backend services—never rely on UI hiding.
- Validate linked IDs across queries, counts, searches, PDFs, downloads, exports, imports, bulk actions, notifications, and jobs.
- Revocation increments `access_version` and invalidates `auth_sessions` immediately; client clears sensitive TanStack queries on identity/logout change.

## 4. Backend Contracts & Numeric Precision

- Strict ESM TypeScript (`any` forbidden). Routes validate with Zod, services own policies/transactions (`db.transaction`), repositories accept `tx` executor.
- Use `decimal.js` + `numeric(18, 2/4)` and decimal strings for all monetary/quantity math; backend always recalculates client totals.
- Document numbering uses atomic PostgreSQL counters (`document_counters`); optimistic concurrency uses `row_version` (`409 Conflict`).
- Side effects (audit, outbox, notifications, idempotency) commit atomically; external SMTP/MSG91/Puppeteer/disk writes stay outside DB locks.

## 5. Frontend Architecture & UI Standards

- Use React 19 + Vite + TypeScript + repository-owned Radix shadcn primitives in `client/src/components/ui` (`design.md` tokens + preset `b2pkVETXH`).
- Server state via TanStack Query v5 `queryOptions` + Axios (`AbortSignal`); UI state via Jotai; dirty forms via React Hook Form + Zod; filters via URL params + shadcn `ServerDataTable`/`ListToolbar`/`Sheet`; feedback via Sonner & `Alert`.

## 6. Verification & Change Recording

- Required checks before closing work: `npm run docs:check`, `npm run db:check --workspace @fire-safety/server`, `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:client`, `npm run test:integration` (against isolated `_test` DB), `npm run test:all`, `npm run test:e2e`, and `npm run build`.
- Update `memory.md` (< 8 KB) + `docs/changelog/YYYY-MM.md` after completed work, and regenerate `docs/p0-permission-matrix.md` & `docs/p0-erd.md` via `npm run docs:generate` whenever permissions or Drizzle schemas change.
