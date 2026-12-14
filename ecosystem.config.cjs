/**
 * PM2 Ecosystem Configuration for Fire Safety Multi-Company ERP
 *
 * Behavior:
 * - When `deploy/clients.json` exists, spawns isolated `api-<clientKey>` and `worker-<clientKey>`
 *   process pairs rooted at `/www/wwwroot/erp-client/<clientKey>/current/server` (or `client.clientRoot`).
 * - Otherwise preserves single-instance local/default behavior (`fire-safety-api` + `fire-safety-worker`).
 *
 * Memory & Chromium Notes:
 * - Only the API server launches headless Chromium for synchronous PDF rendering (`pdfBrowser.ts`);
 *   the background outbox worker does not launch Chromium.
 * - Default limits reflect this split: `750M` for API processes and `350M` for workers.
 * - PM2 `max_memory_restart` measures ONLY the Node.js process RSS, NOT child Chromium processes.
 * - Restarting the API mid-render kills in-flight Chromium renders (outbox worker retries durable jobs
 *   on expired leases). Configure systemd/cgroup `MemoryMax` per instance, allocate VPS swap, and
 *   set `PDF_RENDER_CONCURRENCY=1` in each client's `.env` on memory-constrained VPS hosts.
 */

const fs = require('node:fs');
const path = require('node:path');

const clientsManifestPath = path.join(__dirname, 'deploy', 'clients.json');

function parseEnvFile(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return {};
  const parsed = {};
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let val = line.slice(eqIndex + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    parsed[key] = val;
  }
  return parsed;
}

function buildMultiClientApps(rawClients) {
  const list = Array.isArray(rawClients) ? rawClients : rawClients.clients ?? [];
  const apps = [];

  for (const client of list) {
    const clientRoot = client.clientRoot || `/www/wwwroot/erp-client/${client.clientKey}`;
    const currentServerDir = `${clientRoot}/current/server`;
    const logsDir = `${clientRoot}/logs`;
    const fileEnv = parseEnvFile(client.envFile);
    const sharedEnv = {
      ...fileEnv,
      NODE_ENV: 'production',
      PORT: String(client.apiPort),
      COMPANY_PROFILE_KEY: client.profileKey,
      UPLOAD_ROOT: client.uploadRoot,
      // 1 = Client -> Nginx -> PM2; change to 2 only if Cloudflare/CDN sits in front of Nginx.
      TRUST_PROXY_HOPS: fileEnv.TRUST_PROXY_HOPS ?? '1',
      // Keep dry_run on initial production launch; review audit_events then switch to quarantine in server.env.
      FILE_CLEANUP_MODE: fileEnv.FILE_CLEANUP_MODE ?? 'dry_run',
    };

    apps.push(
      {
        name: `api-${client.clientKey}`,
        cwd: currentServerDir,
        script: 'dist/server.js',
        instances: 1,
        exec_mode: 'fork',
        watch: false,
        max_memory_restart: client.apiMaxMemory || '750M',
        kill_timeout: 12000,
        restart_delay: 3000,
        exp_backoff_restart_delay: 100,
        env_production: { ...sharedEnv },
        out_file: `${logsDir}/api-out.log`,
        error_file: `${logsDir}/api-error.log`,
        merge_logs: true,
        time: true,
      },
      {
        name: `worker-${client.clientKey}`,
        cwd: currentServerDir,
        script: 'dist/worker.js',
        instances: 1,
        exec_mode: 'fork',
        watch: false,
        max_memory_restart: client.workerMaxMemory || '350M',
        kill_timeout: 12000,
        restart_delay: 3000,
        exp_backoff_restart_delay: 100,
        env_production: { ...sharedEnv },
        out_file: `${logsDir}/worker-out.log`,
        error_file: `${logsDir}/worker-error.log`,
        merge_logs: true,
        time: true,
      },
    );
  }

  return apps;
}

function buildSingleInstanceApps() {
  return [
    {
      name: 'fire-safety-api',
      cwd: './server',
      script: 'dist/server.js',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '750M',
      kill_timeout: 12000,
      restart_delay: 3000,
      exp_backoff_restart_delay: 100,
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },
      out_file: '../logs/api-out.log',
      error_file: '../logs/api-error.log',
      merge_logs: true,
      time: true,
    },
    {
      name: 'fire-safety-worker',
      cwd: './server',
      script: 'dist/worker.js',
      instances: 1,
      exec_mode: 'fork',
      watch: false,
      max_memory_restart: '350M',
      kill_timeout: 12000,
      restart_delay: 3000,
      exp_backoff_restart_delay: 100,
      env: {
        NODE_ENV: 'development',
      },
      env_production: {
        NODE_ENV: 'production',
      },
      out_file: '../logs/worker-out.log',
      error_file: '../logs/worker-error.log',
      merge_logs: true,
      time: true,
    },
  ];
}

const apps = fs.existsSync(clientsManifestPath)
  ? buildMultiClientApps(JSON.parse(fs.readFileSync(clientsManifestPath, 'utf8')))
  : buildSingleInstanceApps();

module.exports = { apps };
