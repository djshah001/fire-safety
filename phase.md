# Fire Safety — Implementation Phases

Current Implementation Ledger · Developer: Darshan Shah

> Chronological implementation notes and test runs are archived in [docs/changelog/2026-10.md](docs/changelog/2026-10.md), [docs/changelog/2026-11.md](docs/changelog/2026-11.md), and [docs/changelog/2026-12.md](docs/changelog/2026-12.md). Current state summary stays in [memory.md](memory.md) (`< 8 KB`).

## 1. Delivery Strategy

Each domain module is built vertically (`PostgreSQL Drizzle migration -> service/policy/repository -> Express API -> React shadcn UI -> unit/integration/client verification`) before advancing. Security invariants, non-admin self-approval locks, immutable revision snapshots, decimal precision, and tenant/silo isolation remain enforced across every deliverable.

## 2. Phase & Milestone Map

| Milestone | Scope Summary | Key Migrations | Current Status |
| --- | --- | --- | --- |
| **P0** | Planning baseline, ERD/permission drafts | Baseline docs | Complete; live matrix & ERD auto-generated (`npm run docs:generate`) |
| **P1** | Auth (`scrypt`), revocable sessions, RBAC, custom roles, shell | `0001`–`0004` | Complete locally; production secrets/hosting rollout pending |
| **P2** | CRM leads/opportunities, activities, recurring reminders, vendor/item/unit masters | `0005`–`0007`, `0014`, `0022` | Complete locally; production SMTP/MSG91 provider credentials pending |
| **P3** | Free CAD packages, design clock, optional surveys, BOQs, quotations, project baselines | `0008`–`0013`, `0015`, `0018`–`0021`, `0029`, `0031` | Complete locally; production commercial PDF/tax sign-off pending |
| **P4** | Price inquiries (`PRI`), RFQs, offer comparison, split POs, PDF dispatch, short-close, GRNs, RTVs | `0016`–`0017`, `0023`–`0025`, `0033` | Complete locally (`PurchaseOrders`, `GoodsReceipts`, `SupplierReturns`, `PriceInquiry`) |
| **P5** | Executive/Operational dashboard (`DashboardPage`), PM2 deployment topology | Config & UI | Complete locally; real company sponsor rollout & Diwali cutover date pending |
| **P6** | Multi-warehouse stock ledger/balances (`MAIN`/`IN_TRANSIT`/`SITE`), Min/Max alerts, `SRR`/`MIR`/`DC`/photo `POD`/discrepancies, `RTN`, fulfillment planner | `0026`, `0032` | Complete locally; warehouse valuation/serial rules remain open |
| **P7** | Project milestones, dependent tasks, DPRs (atomic `SITE` stock deduction/reversal), delay cascades, scope variations, expenses | `0027`, `0034`, `0035` | Complete locally |
| **P8** | Quality templates, inspections, test reports, failure-linked punch items with retests, 3 mandatory handover docs, NOC expiry alerts, closure readiness | `0028` | Complete locally |
| **P9** | Customer invoices, credit notes, cash/non-cash receipts, 3-way vendor bills/payments, Project P&L, Tally export (`EXP-TALLY-*`) | `0036` | Complete locally; company statutory GST/Tally cutover pending |
| **P10** | AMC contracts, site assets, PM schedules/PDF reports, breakdown tickets, warehouse spares, finance/CRM hooks, daily alerts | `0037` | Complete locally |
| **Final** | `Cmd+K` global search, unified `/approvals` + escalation worker, P6–P10 dashboard, CRM merge/reopen, offboarding handover cascade, Admin Branches/Audit/Jobs/Commercial settings, webhooks | `0038` | Complete locally |
| **BOQ/Quotation/Storage** | Technical-Only BOQ (`draft -> design_head_review -> approved`), editable master-default Quotations, `<slug>/<subfolder>/<uuid>` storage, Accepted-quotation-bound requisitions | `0039`–`0041` | Complete locally |
| **Multi-Company Silos** | Single-repo isolated silos (`fire_relief`, `kanha_fire_safety`), profile registry, module gates, bootstrap endpoint, dynamic prefixing | `0041`+ config | Complete locally |
| **Data Exchange** | Generic Excel `.xlsx` templates, dry-runs, atomic imports & scoped exports (`items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`) | `0042`–`0044` | Complete locally |
| **Workstreams A/B/C** | Webhook/CSRF/PO-scope parity, vendor bank verification, `Asia/Kolkata` business-day clocks (`workWeekDays`), upload/staging/quarantine pipeline, `MAIN`-only low-stock fix, ExcelJS XML hardening | `0045`–`0046` | Complete locally |
| **Governance & Schema Guard** | Append-only `audit_events` DB triggers, override alerts, monthly IST override reports, `409 DUAL_APPROVAL_REQUIRED` countersigns, startup `assertSchemaUpToDate` & `/api/v1/health`, company holiday calendar, canonical docs overhaul | `0047`–`0048_company_holiday_calendar` | Complete locally |
| **HR Phases 1–4 (`hr` + `hr-*`)** | Profiles/Shifts/KYC (`HR-1`), Hardware-Agnostic Attendance (`HR-2`), Leave Policies/Balances/Handover (`HR-3`), Statutory/Salary/Advances/Payroll/Payslips/Tally (`HR-4`) & `0053` hardening | `0049`–`0053_hr_phase4_hardening` | Complete locally; per-silo statutory/leave defaults (`O05`) await company sign-off |

## 3. P0 — Planning & Docs Baseline

Initial planning specs (`prd.md`, `architechture.md`, `rules.md`, `phase.md`, `design.md`) and P0 reference docs (`docs/p0-*`) established initial boundaries. `docs/p0-permission-matrix.md` and `docs/p0-erd.md` are now auto-generated directly from live TypeScript permission catalogs and Drizzle schemas via `npm run docs:generate` (`npm run docs:check`).

## 4. P1 — Foundation, Auth & Admin Shell

Complete locally (`0001`–`0004` + hardening). Provides `scrypt` credential hashing, 6–8 char password policy, revocable DB sessions (`access_version`), rate-limited login/reset, audited custom-role/user administration, Radix-backed shadcn UI (`client/src/components/ui`), responsive light/dark shell, and no auth tokens in web storage.

## 5. P2 — CRM & Operational Masters

Complete locally (`0005`–`0007`, `0014`, `0022`, `0029`, `0038`, `0042`). Leads enforce configurable purposes/sectors, raw Lead upload lock (`409 LEAD_ATTACHMENTS_DISABLED`), Lead -> Opportunity conversion with pre-filled Customer/Contact/Site & Opportunity documents, recurring outbox reminders (`crm.reminder_due`), duplicate merge (`crm.customer.merge`), leave handover, and vendor/item/family/brand/offering/rate masters with public WhatsApp vendor onboarding and verified bank accounts (`POST /api/v1/masters/vendors/:id/bank-accounts/:bankAccountId/verify`). External SMTP/MSG91 rollout remains an environment input.

## 6. P3 — Engineering, Technical-Only BOQ & Quotations

Complete locally (`0008`–`0013`, `0015`, `0018`–`0021`, `0029`, `0031`, `0039`).
- **CAD & Surveys:** Multiple DWG/DXF CAD files + PDF previews per `design_package_revisions`, 2-day submission clocks (up to three 3-day extensions), optional numbered finalized `survey_revisions`, Design Head assignment/review, and Sales-recorded customer decisions.
- **Technical-Only BOQ (`0039`):** Superseded the legacy costing/purchase-head/BOQ-admin-approver chain. Engineering prepares quantity/scope BOQs (`draft -> design_head_review -> approved`) with zero commercial pricing.
- **Editable-Default Quotations:** Quotations auto-fetch active `item_brand_offerings` and effective `item_rate_versions`, allow draft rate overrides (`is_rate_overridden`) and bulk markup (`PATCH /bulk-markup`), compute decimal totals with 7-day default validity, redact cost columns on `boq-reference-v6-customer` PDFs while keeping 11 columns in ERP/Excel, enforce non-admin contributor separation, and record Acceptance or Decline (`keep_negotiating`, `mark_lost`, `put_on_hold`).
- **Strict Project Start (`2026-11-26`):** `POST /api/v1/projects/from-design/:jobId` is idempotent (`1` project per opportunity) and requires **both** a customer-approved CAD design revision AND a formally **Accepted** quotation revision (`409 Conflict` otherwise), binding both immutable baselines.

## 7. P4 — Procurement & Supplier Returns

Complete locally (`0016`–`0017`, `0023`–`0025`, `0033`, `0040`). Procurement requisitions bind to **Accepted** quotation revision lines (or open Store `SRR`s) while previewing brand-exact Store free availability. Supports itemized public price inquiries (`PRI-*`) convertible once to vendor offers, default `>= 2` offer comparison (or recorded manager exception), advisory technical substitution reviews (`B-11` / `B-26`), line-level split awards across vendors (`1` draft PO per winner), immutable PO PDF issuance (`R00`/`R01` amendments, `short_closed`), deliberate Email/MSG91/WhatsApp vendor dispatch (`purchase_order_dispatches`), Goods Receipts (`GRN`) with manager overdelivery approval, and Supplier Returns (`RTV-YYYY-XXXXX`) with Challan PDF and replacement/credit settlement.

End-to-end exit journey: Approved design + Accepted quotation -> project start (dual baselines) -> Store `MIR` / Accepted-quotation requisition -> multi-offer comparison -> split/awarded PO -> partial GRN/inspection/RTV -> verified Store posting.

## 8. P5 — Operations Command Center & Multi-Silo Ops

Complete locally (`ecosystem.config.cjs`, `deploy/`). `DashboardPage.tsx` provides real-time scoped KPIs across CRM, Engineering, Procurement, Store, Execution/Quality, Finance, and AMC. PM2 fork configs and `deploy/scripts/{migrate-all.sh,deploy-client.sh}` manage siloed `api-<clientKey>` and `worker-<clientKey>` processes verified against `/api/v1/health` `schemaVersion`. Production sponsor cutover and secrets remain external rollout inputs.

## 9. P6 — Store Inventory, DC/POD & Fulfillment

Complete locally (`0026`, `0032`, Section C fixes). Enforces brand/make-exact `MAIN`, `IN_TRANSIT`, and `SITE` balances/ledgers, `SRR -> Purchase` and `Purchase MIR -> DC -> mandatory photo POD` (`discrepancy_pending` lock + reconciliation), `RTN` site returns, Split-PO (`project_allocation_qty` auto-reserved) and `direct_to_site` GRN postings, `/procurement/fulfillment`, and `MAIN`-only low-stock Min/Max alerts (`Effective = MainFree = max(0, MainOnHand - MainReserved)`).

## 10. P7 — Site Execution & Variations

Complete locally (`0027`, `0034`, `0035`). Covers milestones (with billing-ready flags), dependent tasks, optional daily DPRs (deducting `SITE` stock on approval and reversing on return/revision), delay cascades across milestones/tasks, approved scope variations updating `revised_contract_value` and triggering extra MIR/requisitions, and site petty expenses.

## 11. P8 — Quality, Handover & Commercial Closure Readiness

Complete locally (`0028`). Covers checklist templates, quality inspections, protocol test reports, failure-linked punch items requiring independent passed retests on critical/major snags, mandatory accepted Clearance Certificate + Fire NOC + Completion evidence (`60d`/`30d` NOC expiry worker alerts), and pre-closure checks (open POs, unverified DCs, site stock, unpaid invoices/bills) with audited exception support.

## 12. P9 — Commercial Finance & Tally Bridge

Complete locally (`0036`). Covers milestone/schedule/direct customer invoices (`FS-INV-*`), immutable credit notes (`FS-CN-*`), cash/non-cash receipts (`FS-RCP-*`) reconciled against full commercial basis, 3-way PO/GRN vendor bills (`FS-VB-*`) and payments, Project P&L, and Tally exports (`EXP-TALLY-*` `xlsx`/`csv`/`tally_xml`). Tally remains the accounting ledger (`B-16`); production GST/numbering rules remain open (`O05`).

## 13. P10 — AMC Contracts & Service

Complete locally (`0037`). Covers project-to-AMC conversion, standalone contracts (`AMC-*`), installed assets, scheduled PM visits with checklists/photos/service PDFs (`AMCV-*`), breakdown tickets, main warehouse spare consumption (`amc_spare_issue`), billing schedule invoicing, CRM renewal leads, and daily worker billing/expiry/refill alerts.

## 14. Post-P10 Hardening, Data Exchange & Governance (Workstreams A/B/C & Admin Controls)

Complete locally (`0038`–`0047`):
- **Platform & Hardening:** Scoped `Cmd+K` search, `/approvals` + `Asia/Kolkata` business-day (`workWeekDays`) escalation worker, CRM merge/reopen, offboarding handover cascade, `/api/v1/data-exchange` Runs 1–3 (`items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`), hardened `.staging/` uploads & `.trash/` quarantine sweep, messaging webhooks (`/webhooks/messaging/:provider`), and CSRF/PO-scope parity.
- **Admin Compensating Controls & Schema Guard (`0047_admin_override_compensating_controls`):** Unconditional append-only `audit_events` DB triggers (`55000`), real-time override alerts (`security.admin_override_alert` + `platform.admin_override_alert`), monthly IST override worker (`monthly-admin-override-report`) + `/api/v1/admin/audit-logs/override-report`, `409 DUAL_APPROVAL_REQUIRED` second-approver countersignatures above threshold and on sensitive admin identity actions, startup `assertSchemaUpToDate(db)` (`server.ts`/`worker.ts`), and `GET /api/v1/health` `schemaVersion`.

## 15. HR Module Phases 1–4 (`0049`–`0053_hr_phase4_hardening`)

Complete locally behind the `'hr'` module gate (`docs/modules/hr.md`):
- **HR-1 (`0049`):** `hr_employees` (nullable `user_id`, non-reused `biometric_user_id`, independent `employee_code`), `hr_departments`/`hr_designations`/`hr_shifts` (`GEN-DAY`), salary bank verification SoD (`hr.employee.bank.verify`), private `hr_kyc` vault (`ON DELETE RESTRICT`), and `hr-employees` Data Exchange.
- **HR-2 (`0050`):** `hr_attendance_punches` (`biometric_import`, EXIF-preserved `mobile_field`, `manual_hr`, `regularization`), `hr_daily_attendance`, `ATREG-*` regularizations, completed-month locks (`hr.attendance.unlock` segregated from `hr_manager`), `hr-attendance-punches` (`20,000` rows), and export-only `hr-attendance-muster`.
- **HR-3 (`0051`):** `hr_leave_types` / `hr_employee_leave_balances` / `hr_leave_balance_ledger`, `LRQ-*` requests with `hr_leave_request_days` overlap indexes, restricted medical `hr_leave` attachments, `effectiveLeave.ts` routing, atomic workload handover on near-term approval, HR-2 recalculation integration, `hr-leave-balances`, and export-only `hr-leave-register`.
- **HR-4 & Hardening (`0052`–`0053_hr_phase4_hardening`):** Configurable statutory toggles + editable `tally_ledger_mapping_jsonb` + 2-band Gujarat `hr_pt_slabs` (`O05`), immutable 1st-of-month `hr_salary_structures` (moving `esic_covered_until_period_end` onto `hr_employees`), `hr_employee_advances` & append-only `hr_advance_ledger` (audited open-advance exit acknowledgment + full final-month settlement), regular-only `hr_payroll_runs` (`PAY-*`) with `hr_payroll_lines` display snapshots, `eps_wages`/`edli_wages`, negative-draft `net_before_advance` (`submit` blocked), `ON CONFLICT DO UPDATE` recalculation preservation, approval `ADVANCE_BALANCE_CHANGED` re-validation, `mark-paid` self-actor SoD, live-bank NEFT verification, cross-person payslip PAN masking + `hr.payslip.downloaded` audit, `hr.payslip.generate_batch` PDF caching (`hr_payslips`), balanced Tally vouchers, and `hr-salary-structures` / export-only `hr-payroll-register` (all 4 salary exports audited).

## 16. Deadline Control & Phase Handoff

If rollout scope must prioritize core operations, optional dashboards or live SMS/WhatsApp sends may defer cleanly; never weaken RBAC, non-admin anti-self-approval, immutable revisions, `audit_events` immutability, dual-approval controls, idempotent transactions, or backup recovery.

After every completed phase or hardening track:
1. Append chronological deliverables, changed files, test/build results, and known limits to `docs/changelog/YYYY-MM.md`.
2. Update root [memory.md](memory.md) keeping it **strictly under `8 KB` (`<= 8,192` bytes)** with current state, active confirmed decisions, open items, and the next concrete action.
3. Run `npm run docs:generate` and `npm run docs:check` whenever permissions or Drizzle schemas change.
