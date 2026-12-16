# Prevent overlapping deploys from compounding CPU/RAM load
LOCK_FILE="/tmp/erp-deploy.lock"
exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "Another deploy is already running (${LOCK_FILE}). Aborting to prevent server overload." >&2
  exit 1
fi

cd "${RELEASE_DIR}"

# Prevent Puppeteer/Playwright from re-downloading Chromium on every deploy
export PUPPETEER_SKIP_DOWNLOAD=true
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1

# Throttle install and build so live tenants and PostgreSQL are not starved
nice -n 19 ionice -c 3 npm ci --prefer-offline --no-audit --no-fund
nice -n 19 ionice -c 3 env NODE_OPTIONS="--max-old-space-size=1024" npm run build
nice -n 19 ionice -c 3 npm prune --omit=dev

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "Missing client env file: ${ENV_FILE}" >&2
  exit 1
fi
ln -sfn "${ENV_FILE}" "${RELEASE_DIR}/server/.env"

set -a
# shellcheck source=/dev/null
source "${ENV_FILE}"
set +a
export DATABASE_URL="${!DB_ENV_KEY}"

echo "==> Running Drizzle migrations for ${CLIENT_KEY}..."
npm --workspace @fire-safety/server run db:migrate

ln -sfn "${RELEASE_DIR}" "${CURRENT_LINK}"

echo "==> Restarting PM2 processes (fork mode: full restart)..."
cd "${REPO_ROOT}"
pm2 startOrRestart ecosystem.config.cjs --only "api-${CLIENT_KEY},worker-${CLIENT_KEY}" --env production --update-env

echo "==> Checking readiness and schema version at http://127.0.0.1:${API_PORT}/api/v1/health ..."
EXPECTED_SCHEMA_VERSION="$(
  node -e '
    const fs = require("node:fs");
    const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const last = (j.entries || []).slice().sort((a, b) => a.idx - b.idx).at(-1);
    console.log(last ? last.tag : "");
  ' "${RELEASE_DIR}/server/drizzle/meta/_journal.json"
)"

READY=0
for i in $(seq 1 20); do
  if curl -fsS --max-time 3 "http://127.0.0.1:${API_PORT}/api/v1/health/ready" >/dev/null; then
    HEALTH_JSON="$(curl -fsS --max-time 3 "http://127.0.0.1:${API_PORT}/api/v1/health" || true)"
    if [[ -n "${HEALTH_JSON}" ]] && node -e '
      const payload = JSON.parse(process.argv[1]);
      const expected = process.argv[2];
      const data = payload.data || payload;
      if (data.status !== "ok") process.exit(1);
      if (expected && data.schemaVersion !== expected) process.exit(2);
    ' "${HEALTH_JSON}" "${EXPECTED_SCHEMA_VERSION}"; then
      READY=1
      break
    fi
  fi
  sleep 2
done

if [[ "${READY}" -ne 1 ]]; then
  echo "ERROR: ${CLIENT_KEY} failed readiness check (expected schemaVersion=${EXPECTED_SCHEMA_VERSION})." >&2
  if [[ -n "${PREVIOUS_TARGET}" ]]; then
    echo "==> Auto-rolling back to ${PREVIOUS_TARGET} to stop PM2 crash loops..." >&2
    ln -sfn "${PREVIOUS_TARGET}" "${CURRENT_LINK}"
    pm2 restart "api-${CLIENT_KEY}" "worker-${CLIENT_KEY}" --update-env
  else
    pm2 stop "api-${CLIENT_KEY}" "worker-${CLIENT_KEY}" || true
  fi
  exit 1
fi

# Keep only the 3 most recent releases to prevent disk/inode exhaustion
echo "==> Pruning old releases (keeping last 3)..."
ls -1dt "${CLIENT_BASE}/releases"/* | tail -n +4 | xargs -r rm -rf

echo "==> Deployment succeeded for ${CLIENT_KEY} (${PINNED_TAG})."