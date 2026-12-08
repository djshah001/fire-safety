# Generic Excel Data Exchange Rules (`B-36`)

Applies to all Excel template downloads, dry-run validation (`?dryRun=true`), atomic commits (`?dryRun=false`), error-report generation, and filtered exports across `items`, `clients`, `vendors`, `employees`, `opening-stock`, and `active-amcs`.

## Security, Format & XML Invariants

- **Mandatory two-step import:** Every commit requires a prior valid server dry-run validation; commits execute inside a single PostgreSQL transaction protected by a per-module `pg_advisory_xact_lock` and route writes through the domain service/repository (preserving `row_version`, document numbering, and audit events).
- **Strict file & workbook bounds:** Max 5 MB upload, max 500 data rows, max 25 MB decompressed ZIP payload, `PK` magic bytes, `.xlsx` MIME/extension, and exact Row 1 header signatures. Formula cells and numeric values in text-formatted (`@`) columns are rejected; Excel serial dates convert strictly in UTC (`YYYY-MM-DD`).
- **ExcelJS XML stability:** Register `<dataValidation>` rules once per column range (`3..502`), populate Row 2 examples dynamically from live `_Lookups` `veryHidden` sheet values, and use `lookupHintKey` notes for comma-separated multi-value columns (such as `employees.roleCodes`) rather than single-value dropdown locks.
- **Spreadsheet formula neutralization & IST stamps:** All export cells and error-report cells pass through `neutralizeSpreadsheetCell` (prefixing leading `=`, `+`, `-`, `@`, `\t`, `\r` with `'`). Export timestamps and `asOfDate` use `Asia/Kolkata` (`getBusinessDayString`). Error-report downloads re-validate the uploaded workbook server-side.
- **Scoped exports & templates:** Templates and streaming exports reuse module list filters, record scope (`crmAccess`, `hasCompanyAmcVisibility` + `listAllowedContractIds`), and field-level permissions.

## Per-Module Import/Export Rules

- **`items`:** Rate version upserts are skipped unless the caller holds `procurement.item_rate.manage` and rate fields are provided.
- **`clients` & `vendors`:** GST state codes (`gstin.slice(0, 2)`) must match `INDIAN_STATES`; `paymentTerms` max 500 chars. Vendor bank/UPI columns (`bankAccountHolderName`, `bankAccountNumber`, `bankIfscCode`, `bankName`, `bankBranch`, `upiId`) are visible in exports/templates only with `procurement.vendor.manage` or `finance.vendor_bill.read`; bank/UPI mutations require `procurement.vendor.manage` and record migration `0045` verification metadata (`verified`, verifier user, timestamp), preserving existing `vendor_bank_accounts` on blank/omitted fields.
- **`employees`:** Strictly `system_admin` only (`requireAdministrator: true` + `identity.employee.export`/`import`). Imports only existing `users` columns + active company role codes, revokes active sessions on disable/role/email changes, computes `adminGrantCount` cleanly in dry-run, and blocks commits granting `system_admin` without `?confirmAdminGrant=true`.
- **`opening-stock`:** Exports strictly from `MAIN`-location `opening_balance` + `OPN-ADJ:` ledger entries (excluding GRNs, MIRs, transfers, `IN_TRANSIT`, and `SITE`). Creating new opening stock without pricing visibility/`unitCost` is rejected; quantity-only updates reuse stored `originalUnitCost` (unit-cost changes are rejected) and post quantity deltas as `OPN-ADJ:` entries.
- **`active-amcs`:** Creating new AMCs without pricing visibility/`contractValue` is rejected (`0` fallback prohibited); updates are restricted to `'draft'` contracts and preserve existing `contractValue`.
- **Retired legacy importers:** `/masters/imports/*` routes/UI are removed (`404`); `/crm/imports/customers/*` returns `410 LEGACY_IMPORT_RETIRED` (retaining `open_leads` and storage audit registry compatibility).
