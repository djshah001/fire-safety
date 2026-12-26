# Fire Safety — Current Decision & Status Memory

> Detailed release logs: [2026-12](docs/changelog/2026-12.md), [2026-11](docs/changelog/2026-11.md), [2026-10](docs/changelog/2026-10.md).

## 1. Current Status

- **Implemented Modules:** P1–P10 core/extended ERP (`auth`, `admin`, `crm`, `masters`, `engineering`, `projects`, `procurement`, `inventory`, `execution`, `quality`, `finance`, `amc`, `platform`), **HR Phases 1–4 (`hr`)**, Excel Data Exchange (`items`, `clients`, `vendors`, `employees`, `opening-stock`, `active-amcs`, `hr-employees`, `hr-attendance-punches`, `hr-attendance-muster`, `hr-leave-balances`, `hr-leave-register`, `hr-salary-structures`, `hr-payroll-register`), Multi-Company Silos (`fire_relief`, `kanha_fire_safety`), Workstreams A/B/C Hardening, Admin Compensating Controls, Schema Guard, and Holiday Calendar.
- **Latest Migration Head:** `0080_requisition_delivery_destination` (`0078_site_building_layout`, `0079_project_scope_and_execution_locations`, `0080_requisition_delivery_destination`; `docs/p0-erd.md` & `docs/p0-permission-matrix.md` regenerated via `npm run docs:generate`).
- **2026-12-26 PO (A4) & DC (A5) PDF Redesign:** Fixed `buildPdfDocumentHeaderHtml` banner meta flattening (`fullBannerStripHtml`), resolved dynamic `companyLegalName` (`For Kanha Fire Safety Service`), redesigned `deliveryChallan.template.ts` (A5 portrait, non-overlapping 2-col header, equal-height origin/project cards, integer qtys, aligned POD signatures, footer) and `purchaseOrder.template.ts` (A4 portrait, `DIRECT TO SITE`/`CENTRAL WAREHOUSE` pills, formatted `DD MMM YYYY` dates, Name-first project/items without `ITEM CODE` column, omitted `"None"` terms, Vendor GSTIN/contact, level signature rules).
- **2026-12-26 New Project Requisition Direct-to-Site & Central Stock Decoupling (`0080`):** Added `delivery_destination_type` (`central_warehouse` | `direct_to_site`) & `delivery_warehouse_id` on `procurement_requisitions` + line overrides propagated into POs (`purchaseOrder.service.ts`); decoupled `getRequisitionOptions` Central Warehouse stock lookup from empty Site Stores, added integer-unit + cross-tenant validation, and overhauled `CreateRequisitionSheet.tsx` (`1380px` single-scroll flex sheet, Name-first + clean `Make:` pills, service exclusion, inline disable reasons).
- **2026-12-26 A5 DC PDF & Inventory/PO/GRN UI Fixes:** A5 portrait DC PDFs with company branding, IST dates, Name-first tables & on-demand streaming; MIR Queue unclipped actions, Name-first rows & `fulfilled_direct` `100%`; `View`+`PDF` on all DCs; inline GRN errors/unclipped labels; PO Delivery Mode pills, metadata strip & `Site DCs` tab clarity.
- **2026-12-26 Site Building Layout & RFQ Vendor Matrix (`0077`–`0079`):** `site_structures`/`site_floors`, `<SiteLayoutBuilder />`, `project_structures`/`project_floors` scope & matrix, `<ProjectLocationPicker />`, AMC floor matrix; `vendor_item_categories`/`vendor_brands` matrix, RFQ `+ Add Vendor`, Copy Inquiry Bar, Quote Validity presets & compliance chips.
- **2026-12-18–25 Prior Releases (`0054`–`0076`):** External BOQ Excel Import V1, configurable pump variants, quotation markup & 3 PDF colors, Quotation/BOQ queue upgrades, Case 2 Direct-to-Site DCs, closure cleanup, AMC templates, System Packs, IST holidays, and family variant grouping (see [2026-12](docs/changelog/2026-12.md)).

## 2. Active Confirmed Decisions

- **Multi-Company Silos (`B-35`):** Shared `main` codebase powers isolated `fire_relief` & `kanha_fire_safety` deployments (separate DBs, `.env`, `UPLOAD_ROOT` `.root-id`, cookies, PM2 pairs).
- **Accepted-Quote Project Gate (`B-06`/`B-22`):** `POST /projects/from-design/:jobId` requires both customer-approved CAD and **Accepted** quotation.
- **Governance (`0047`):** Append-only `audit_events` DB triggers (`55000`), override alerts, monthly IST override reports, and `409 DUAL_APPROVAL_REQUIRED` countersigns (`500000.00` INR default + sensitive admin identity actions + HR advances/payroll overrides + closure exceptions).
- **Holidays & Business Clocks (`0048`):** Configurable `workWeekDays` + `company_holidays` (`/admin/holidays`) drive `Asia/Kolkata` escalation/leave/attendance clocks.
- **Storage & EXIF (`B-37`):** Start production with `FILE_CLEANUP_MODE=dry_run` before `quarantine`; `UPLOAD_AV_MODE=disabled` at launch; preserve field attendance EXIF on private routes (`no-store`, DPR site photos compressed on-device); keep `fileStorageRegistry.ts` complete (`ON DELETE RESTRICT`).
- **Passwords & Public Rate Limits:** 8–128 char passwords on create/change/reset (`scrypt`, upper/lower/digit; login unconstrained); `publicTokenLimiter` stays `60 req/15m`, `15 invalid/15m`.
- **HR Phases 1–4 (`0049`–`0053_hr_phase4_hardening`):** Nullable `user_id`, non-reused `biometric_user_id`, exited-active-ERP warning, SoD on `hr.employee.bank.verify`/`hr.attendance.unlock`/`hr.payroll.approve`/`hr.advance.approve`/`hr.payroll.mark_paid`/`hr.payroll.payout.export`/`hr.payroll.tally.export`, private `hr_kyc`/`hr_leave`/`hr_payslips`/`hr_attendance`, `effectiveLeave.ts` (no cron overwrite), sorted Global Lock Ordering, `regular`-only payroll, editable Tally ledger mappings, advance recalc/exit checks, masked PAN/bank exports, and all 4 salary/payroll export audits.

## 3. Open Decisions & Rollout Inputs

- **HR-3 / HR-4 Sign-Off (`O05`):** Confirm per-silo leave quotas (`CL 12 / SL 6 / EL 15 / COMP_OFF 0 / LOP`) and statutory EPF/ESIC/PT/late-penalty toggles, OT/holiday multipliers, Tally ledger names, and Gujarat PT `₹12,000` cutoff (`<=` vs `>=`, all disabled/editable defaults pending finance sign-off).
- **Production Secrets & Cutover:** Run `npm run db:migrate --workspace @fire-safety/server` (applies `0075`–`0080`), superuser one-time `CREATE EXTENSION IF NOT EXISTS pg_trgm;` on target DB, run `npm run seed:packs` per silo, non-superuser DB runtime role (not `audit_events` owner), `SMTP_*`, `SECURITY_ALERT_EMAIL`, `MSG91` keys/webhook CIDRs, and legal/GST/bank/logo commercial activation (`CompanySettingsPage`).

## 4. Next Action

- **Separate Production Cutover Runbook:** Migration dry-run on production copy, DB backup, smoke test checklist, and rollback plan (provision isolated silo secrets, confirm `O05` commercial/HR policies per company, and deploy per [deploy/README.md](deploy/README.md)).
