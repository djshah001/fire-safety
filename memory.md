# Fire Safety — Current Decision & Status Memory

> Detailed chronological history is archived in [December 2026](docs/changelog/2026-12.md), [November 2026](docs/changelog/2026-11.md), and [October 2026](docs/changelog/2026-10.md).

## 1. Current Status

- **Implementation:** Core modules P1–P10 (Identity/RBAC, CRM/Masters, Engineering/BOQ/Quotations, Projects, Procurement/PO/GRN/RTV, Store Inventory/DC/POD, Execution/DPR/Variations, Quality/Handover, Finance/P&L/Tally Export, AMC Contracts/Visits/Tickets), Generic Excel Data Exchange (Runs 1–3), Single-Repo Multi-Company Silos (`fire_relief`, `kanha_fire_safety`), Security Hardening (Sections A/B/C), Admin Compensating Controls, Per-Silo Schema-Version Guard, and Company Holiday Calendar are implemented on the shared codebase. Latest Drizzle migration: `0048_company_holiday_calendar`.
- **Canonical Specs & Auto-Generated Docs:** [prd.md](prd.md), [architechture.md](architechture.md), [rules.md](rules.md), [phase.md](phase.md), [design.md](design.md). Module deep-dives live under `docs/modules/`. [docs/p0-permission-matrix.md](docs/p0-permission-matrix.md) and [docs/p0-erd.md](docs/p0-erd.md) are generated directly from TypeScript/Drizzle sources via `npm run docs:generate` (`npm run docs:check` verifies zero drift).

## 2. Active Confirmed Decisions

- **Multi-Company Single-Repo Silos (`B-35`, 2026-12-02):** `fire_relief` and `kanha_fire_safety` share one codebase/`main` branch with separate `.env`, PostgreSQL DBs, absolute `UPLOAD_ROOT` (bound via `.root-id`), cookie names, and PM2 API+worker pairs. Company wiring stays in `server/src/config/profiles/` and `server/src/infrastructure/documents/templates/registry.ts`.
- **Work Week & Holidays (2026-12-07):** `workWeekDays` is configurable per company profile (`Mon`–`Fri` default) alongside company-scoped `company_holidays` (`0048_company_holiday_calendar`, seeded with Dec 2026 + 2027 Indian/Gujarat holidays and editable at `/admin/holidays`) for `Asia/Kolkata` business-day clocks (`platform.businessDays.ts`), Unified Approvals Inbox aging, and escalation worker pauses.
- **Strict Project-Start Gate (`B-06`/`B-22`, 2026-11-26):** A project can start ONLY after both customer-approved CAD design AND an **Accepted** quotation revision exist (superseding D21).
- **Administrator Compensating Controls (2026-12-06):**
  - `system_admin` holds company-wide permissions and audited self-approval override, constrained by append-only `audit_events` PostgreSQL triggers (`prevent_audit_events_mutation()` SQLSTATE `55000`), real-time alerts (in-app `security.admin_override_alert` notification + `platform.admin_override_alert` outbox email + `SECURITY_ALERT_EMAIL` fallback; `security.admin_override_unmonitored` audit if zero recipients), monthly IST governance reports (`monthly-admin-override-report` worker -> `platform.monthly_override_report` outbox + `/api/v1/admin/audit-logs/override-report`), and second-approver countersignature (`admin_override_countersigns`, `409 DUAL_APPROVAL_REQUIRED`, configurable `adminOverrideDualApprovalThreshold` defaulting to `500000.00` INR, plus unconditional countersign for admin self-role changes and disabling another active `system_admin`).
- **Silo Schema-Version Guard (2026-12-06):** `assertSchemaUpToDate()` validates `drizzle.__drizzle_migrations` against `server/drizzle/meta/_journal.json` on both API and worker boot; `GET /api/v1/health` exposes `schemaVersion` (`200` / `503`).
- **Storage Cleanup Rollout (2026-12-06):** Start production with `FILE_CLEANUP_MODE=dry_run`, audit `platform.file_cleanup.dry_run` events, then promote to `quarantine`.
- **Employee Passwords (`B-03`, 2026-12-03):** 6–8 chars with upper, lower, and digit; existing legacy passwords continue to log in.
- **Image EXIF Policy (Confirmed 2026-12-07):** Preserve native EXIF timestamps/GPS on private field photos (AMC/DPR/POD); do not strip with `sharp` while images stay behind authenticated `sendPrivateFile` (`no-store`). Revisit only if public image URLs are ever added.
- **Antivirus Provisioning (`UPLOAD_AV_MODE`, Confirmed 2026-12-07):** Keep `UPLOAD_AV_MODE=disabled` at launch to preserve AlmaLinux 8 VPS RAM headroom alongside PostgreSQL, Chromium, and per-silo PM2 API+worker processes; rely on Section B magic-byte, PDF active-content, ZIP-limit, CAD-header, `nosniff`, and sandboxed CSP guards unless an enterprise audit mandates ClamAV.
- **Public Token Rate Limits (Confirmed 2026-12-07):** Keep `publicTokenLimiter` defaults at `60 req/15m` and `15 invalid/15m` for `/vendor-onboarding` and `/vendor-price`; monitor Nginx/Pino logs for `429` hits on shared NAT IPs post-launch and tune only if needed.

## 3. Open Decisions, Post-Launch Deferrals & Rollout Inputs

- **Deferred Post-Launch (Not Launch Blockers):**
  - Per-company custom approval workflows (`fire_relief` vs `kanha_fire_safety`).
- **Company Production Rollout Inputs:** Real SMTP credentials (`MAIL_DELIVERY_MODE=smtp`), `SECURITY_ALERT_EMAIL` distribution list, `MSG91` live credentials & static webhook CIDRs (`deploy/nginx/client-site.conf.template`), non-superuser PostgreSQL runtime role (not `audit_events` owner), and live customer legal/tax/bank/logo setup via `CompanySettingsPage`.

## 4. Next Action

- Provision production silo secrets (`SECURITY_ALERT_EMAIL`, `SMTP_*`, non-superuser PostgreSQL runtime role not owning `audit_events`) and execute deployment rollouts per [deploy/README.md](deploy/README.md).

## 5. Update Rule

- Keep root `memory.md` strictly `< 8 KB` (`<= 8,192` bytes) covering only current status, active decisions, open items, and next action. Archive chronological phase logs, changed paths, and test outputs in `docs/changelog/YYYY-MM.md`.

