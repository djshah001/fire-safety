# Multi-Company Deployment Guide (VPS / AlmaLinux 8)

Each company runs on the same `main` build artifacts with strict runtime isolation:
- Distinct `.env`, PostgreSQL database, absolute `UPLOAD_ROOT`, domain, and cookie names (`SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`).
- Distinct PM2 pair: `api-<clientKey>` (`max_memory_restart` default `750M`) and `worker-<clientKey>` (`max_memory_restart` default `350M`) managed via `ecosystem.config.cjs` + `deploy/clients.json`.

## Release Deployment (`deploy-client.sh`)

```bash
# Deploy pinnedTag from deploy/clients.json
./deploy/scripts/deploy-client.sh <clientKey> [gitRepoUrl]

# Deploy highest SemVer tag (vMAJOR.MINOR.PATCH) automatically
./deploy/scripts/deploy-client.sh <clientKey> --latest-tag
./deploy/scripts/deploy-client.sh <clientKey> <gitRepoUrl> --latest-tag
```

## PostgreSQL Role Privilege Separation & Audit Immutability

- `audit_events` is protected by append-only PostgreSQL triggers (`prevent_audit_events_update_delete` and `prevent_audit_events_truncate`, raising SQLSTATE `55000` on `UPDATE`/`DELETE`/`TRUNCATE`).
- In production, the runtime `DATABASE_URL` used by `api-<clientKey>` and `worker-<clientKey>` **must NOT** be a `SUPERUSER` or the owner of `audit_events` (run `db:migrate` under a separate schema/table owner role) so an application-level compromise cannot execute `ALTER TABLE ... DISABLE TRIGGER` or `DROP TRIGGER`.
- **PostgreSQL `pg_trgm` Extension Prerequisite:** Migration `0060_project_search_indexes` runs `CREATE EXTENSION IF NOT EXISTS pg_trgm;` inside the transactional migration. If the schema-owner migration role lacks permission to create extensions, run `CREATE EXTENSION IF NOT EXISTS pg_trgm;` once per silo database as a PostgreSQL superuser before executing `npm run db:migrate --workspace @fire-safety/server`.
- Configure `SECURITY_ALERT_EMAIL` in each client `.env` as a fallback security mailbox for administrator override alerts and monthly override reports if no other non-actor `management` user or `default_supervisor_user_id` is available.

## Reverse Proxy, Rate Limiting & Webhook Security Env

- Set `TRUST_PROXY_HOPS=1` in each production `.env` behind single-hop Nginx (`client-site.conf.template`), or the exact reverse-proxy hop count so `express-rate-limit` keys on the real client IP rather than `127.0.0.1`.
- Set `MESSAGING_WEBHOOK_SECRET` (at least 32 random characters; required when `NODE_ENV=production`) and optionally provider overrides (`MESSAGING_WEBHOOK_SECRET_MSG91`, `MESSAGING_WEBHOOK_SECRET_TWILIO`, `MESSAGING_WEBHOOK_SECRET_SMTP`, `MESSAGING_WEBHOOK_SECRET_GENERIC`).
- For MSG91 DLR webhooks that cannot configure custom request headers, register the callback URL with the secret in the path segment (`/api/v1/webhooks/messaging/msg91/<secret>`) over HTTPS and configure the optional Nginx IP allow-list in `deploy/nginx/client-site.conf.template`. Path tokens are automatically redacted from API request logs.

## Upload Storage, `.root-id` & Cleanup Safety

- `UPLOAD_ROOT` must be an absolute path on a filesystem shared with `<UPLOAD_ROOT>/.staging` and `<UPLOAD_ROOT>/.trash` so file promotion and quarantine remain atomic `rename()` operations. On boot, both API and worker create `<UPLOAD_ROOT>/.root-id` bound to `COMPANY_PROFILE_KEY` and fail fast on mismatch.
- Keep `FILE_CLEANUP_MODE=dry_run` initially in production (`off | dry_run | quarantine`, default `dry_run`), inspect `audit_events` (`platform.file_cleanup.dry_run`) after the first 02:00 IST sweep, and then switch to `FILE_CLEANUP_MODE=quarantine` in the client's `server.env`. Pair with `UPLOAD_AV_MODE` (`disabled | clamav | hook`). The worker purges uncommitted `.staging/` files strictly by age (default `FILE_CLEANUP_STAGING_HOURS=24`), quarantines unreferenced 7-day-old UUID files (with both `mtime` and `ctime` older than cutoff) into `<UPLOAD_ROOT>/.trash/<yyyy-mm-dd>/` with a 5% / `FILE_CLEANUP_MAX_PER_RUN` safety brake, purges `.trash/` after `FILE_CLEANUP_TRASH_DAYS=14`, and skips `exports/`, `backups/`, `templates/`, symlinks, and active `.tmp` files. Place `<UPLOAD_ROOT>/.cleanup-paused` before running DB/backup restores to pause all sweeps.

## Chromium & Memory Limits (Important)

- Only `api-<clientKey>` launches headless Chromium (`pdfBrowser.ts`); `worker-<clientKey>` processes background outbox jobs without Chromium.
- **PM2 `max_memory_restart` measures only Node.js RSS**, not Chromium child processes. A large PDF render can temporarily spike Chromium RAM outside PM2's counter.
- Recommendations for small VPS hosts running 2 companies concurrently:
  1. Set `PDF_RENDER_CONCURRENCY=1` in each client's `.env`.
  2. Configure VPS swap (e.g. 2–4 GB) and systemd/cgroup memory bounds (`MemoryMax`) per service slice.
  3. Restarting `api-<clientKey>` mid-render kills in-flight Chromium renders (`pm2 reload` acts as a restart in fork mode). Outbox worker jobs remain crash-safe via DB lease expiration and retry.

## AlmaLinux 8 SELinux

```bash
sudo setsebool -P httpd_can_network_connect 1
sudo semanage fcontext -a -t httpd_sys_content_t "/www/wwwroot/erp-client(/.*)?/current/client/dist(/.*)?"
sudo restorecon -Rv /www/wwwroot/erp-client
```

## Rollback

If `GET /api/v1/health/ready` fails after flipping `/www/wwwroot/erp-client/<clientKey>/current`:
```bash
ln -sfn /www/wwwroot/erp-client/<clientKey>/releases/<previous-release> /www/wwwroot/erp-client/<clientKey>/current
pm2 restart api-<clientKey> worker-<clientKey>
```
