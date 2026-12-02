# Multi-Company Deployment Guide (VPS / AlmaLinux 8)

Each company runs on the same `main` build artifacts with strict runtime isolation:
- Distinct `.env`, PostgreSQL database, absolute `UPLOAD_ROOT`, domain, and cookie names (`SESSION_COOKIE_NAME`, `CSRF_COOKIE_NAME`).
- Distinct PM2 pair: `api-<clientKey>` (`max_memory_restart` default `750M`) and `worker-<clientKey>` (`max_memory_restart` default `350M`) managed via `ecosystem.config.cjs` + `deploy/clients.json`.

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
sudo semanage fcontext -a -t httpd_sys_content_t "/srv/erp/clients(/.*)?/current/client/dist(/.*)?"
sudo restorecon -Rv /srv/erp/clients
```

## Rollback

If `GET /api/v1/health/ready` fails after flipping `/srv/erp/clients/<clientKey>/current`:
```bash
ln -sfn /srv/erp/clients/<clientKey>/releases/<previous-release> /srv/erp/clients/<clientKey>/current
pm2 restart api-<clientKey> worker-<clientKey>
```
