# Multi-Company Single-Repo Silo Rules (`B-35`)

This codebase runs multiple independent client instances (e.g., `fire_relief`, `kanha_fire_safety`) from one shared `main` branch using strict runtime isolation per silo.

## Silo Isolation Invariants

- **Per-instance runtime isolation:** Each client runs with its own `.env`, dedicated PostgreSQL database (`DATABASE_URL`), dedicated PM2 API and worker pair (`ecosystem.config.cjs`), dedicated absolute `UPLOAD_ROOT`, domain, `SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`, and optional `COOKIE_DOMAIN`.
- **Upload root identity binding:** `ensureUploadRoot()` checks writability, `.staging/` same-filesystem rename safety, and binds `<UPLOAD_ROOT>/.root-id` to `COMPANY_PROFILE_KEY` on both API and worker boot so two silos can never share one upload directory.
- **No tenant branching in domain code:** Services, repositories, and frontend feature code must never switch behavior on company names or profile keys. All company-specific configuration lives exclusively in `server/src/config/profiles/` and PDF print layouts in `server/src/infrastructure/documents/templates/registry.ts`.
- **No role hardcoding in profiles:** Company profiles control branding defaults, enabled modules (`requireEnabledModule` backend gate + `ModuleRoute`/nav visibility on client), theme key, and configurable work-week days (`workWeekDays`), never role names or permission codes.
- **Document numbering prefixes:** `company_commercial_settings.document_number_prefix` controls customer-facing/commercial `FS-` prefixed sequences (`QUO`, `INV`, `PO`, etc.); bare operational codes remain unprefixed.
- **Public bootstrap safety:** Unauthenticated `GET /api/v1/platform/bootstrap` returns only safe public branding defaults, theme key, `csrfCookieName`, `enabledModules`, and `workWeekDays`—never session cookie names, GSTIN/PAN, bank details, or private storage paths.
- **Per-silo schema-version guard:** Both `server.ts` and `worker.ts` run `assertSchemaUpToDate()` before serving or processing jobs; `GET /api/v1/health` exposes `schemaVersion` and returns `503` whenever Drizzle migrations are pending.
