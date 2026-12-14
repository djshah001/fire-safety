# Security & Administrator Compensating Controls

Detailed specification for identity security, audit immutability, and System Administrator override governance.

## Authentication, Sessions & Password Policy

- **Passwords & lockout:** New/reset employee passwords must be 6–8 characters containing uppercase, lowercase, and a digit (`B-03`; login still accepts existing legacy passwords). Login and password reset endpoints enforce IP rate limiting.
- **Session revocation:** Revoking/disabling a user, changing roles, changing email, or resetting passwords immediately increments `access_version` and revokes active `auth_sessions` rows. Departing/disabled employees are blocked from offboarding until active CRM, Engineering, or AMC workloads are handed over (`409`).
- **CSRF & origin safety:** All unsafe `/api/v1` routes require `requireCsrf` (checked globally by `apiCsrfGuard` + per-route `requireCsrf`, verified by `app.routeAudit.test.ts`), `originGuard` rejects cross-origin `Sec-Fetch-Site: cross-site`, and messaging webhooks validate `>= 32`-char secrets via constant-time comparison with rate limiting.

## Append-Only `audit_events` & Real-Time Override Alerts

- **Database-level immutability (`0047_*`):** PostgreSQL trigger function `prevent_audit_events_mutation()` unconditionally raises SQLSTATE `'55000'` on `UPDATE`, `DELETE`, or `TRUNCATE` of `audit_events`. Production runtime `DATABASE_URL` roles must never be `SUPERUSER` or the owner of `audit_events` (migrations run under a separate privileged owner role).
- **Centralized override alerting (`auditWriter.ts`):** Every production audit write uses `recordAuditEvent()`. Whenever `metadata.administratorOverride === true`, it automatically:
  1. Resolves active, non-disabled, non-on-leave company-scoped `management` and `system_admin` (plus eligible `defaultSupervisorUserId`) users excluding the actor.
  2. Inserts in-app `security.admin_override_alert` notifications for every non-actor recipient.
  3. Enqueues a `platform.admin_override_alert` outbox email addressed to non-actor recipients plus optional `SECURITY_ALERT_EMAIL`.
  4. Logs a `security.admin_override_unmonitored` audit event + warning when zero non-actor recipients and no `SECURITY_ALERT_EMAIL` exist.

## Monthly Override Governance Report & Dual-Approval Gating

- **Monthly report worker & endpoint (`overrideReport.ts`):** Scheduled worker `monthly-admin-override-report` runs once per completed IST month using atomic `monthly_override_report:${companyId}:${YYYY-MM}` outbox deduplication and delivers a liveness email even when `totalOverrides === 0`. Company-scoped `management` and `system_admin` users can also inspect or export CSV/XLSX reports (formula-neutralized) via `GET /api/v1/admin/audit-logs/override-report`.
- **Dual-approval countersignature (`dualApproval.service.ts`):** Configured per company via `company_commercial_settings.admin_override_dual_approval_threshold` (default `'500000.00'` INR; nullable to disable monetary gating).
  - Value-bearing admin self-approvals at or above threshold (Quotation approvals, PO revision approvals, Invoice issues, Credit Notes, Vendor Bill approvals, Receipt verifications/reversals, RTV credit settlements, AMC self-activations, HR employee advances, and HR payroll runs) and sensitive identity actions (admin `replaceUserRoles` on own account, disabling another active `system_admin`) require an approved `admin_override_countersigns` record bound to the exact canonical SHA-256 `payloadHash`. Single-admin silos must configure a second active `management` or `system_admin` user to countersign threshold overrides.
  - Without an approved countersign, the action persists a pending 7-day request and returns `409 DUAL_APPROVAL_REQUIRED` with `{ countersignId, threshold, amount }`.
  - Countersigner must be a different active company-scoped `management` or `system_admin` user (`countersigner_user_id <> initiator_user_id` enforced in both service logic and PostgreSQL CHECK constraint).
  - **HR Segregation & Privacy Audits:** `hr_manager` is excluded from `hr.employee.bank.verify`, `hr.attendance.unlock`, `hr.payroll.approve`, `hr.advance.approve`, `hr.payroll.mark_paid`, `hr.payroll.payout.export`, and `hr.payroll.tally.export`; non-admin preparers, submitters, and approvers of a payroll run are blocked (`403`) from marking that same run paid; cross-person sensitive views/downloads (`hr.employee.sensitive_viewed`, `hr.employee.sensitive_exported`, `hr.document.downloaded`, `hr.leave.document_viewed`, `hr.payslip.downloaded`, `hr.salary_structure.exported`, `hr.payroll.register_exported`, `hr.payroll.payout_exported`, `hr.payroll.tally_exported`) emit append-only audit events without raw PAN or bank account numbers.
