#!/usr/bin/env bash
set -euo pipefail

# Usage: ./deploy/scripts/deploy-client.sh <clientKey> [repoUrlOrLocalMirror] [--latest-tag]
#
# Options:
#   --latest-tag   Deploy the highest SemVer tag (vMAJOR.MINOR.PATCH) instead of
#                  the client's pinnedTag in deploy/clients.json. Works from either
#                  a remote repoUrl (`git ls-remote --tags`) or the local checkout
#                  (after `git fetch --tags origin`).
#
# Notes:
# - PM2 `pm2 reload` behaves as a full restart for `exec_mode: "fork"` processes.
#   We explicitly call `pm2 startOrRestart` with `--update-env` so both API and worker
#   pick up the new symlink and updated environment variables cleanly.
# - Restarting an API instance mid-PDF-render terminates its in-flight Chromium render;
#   background outbox jobs automatically retry after their lease expires.
# - Pair PM2 `max_memory_restart` (Node RSS only, excluding Chromium child processes) with a
#   systemd/cgroup memory limit, active swap (4G+), and `PDF_RENDER_CONCURRENCY=1`.

USE_LATEST_TAG=0
POSITIONAL_ARGS=()
for arg in "$@"; do
  case "${arg}" in
    --latest-tag)
      USE_LATEST_TAG=1
      ;;
    -h|--help)
      echo "Usage: $0 <clientKey> [gitRepoUrl] [--latest-tag]"
      exit 0
      ;;
    --*)
      echo "Unknown option: ${arg}" >&2
      echo "Usage: $0 <clientKey> [gitRepoUrl] [--latest-tag]" >&2
      exit 1
      ;;
    *)
      POSITIONAL_ARGS+=("${arg}")
      ;;
  esac
done

CLIENT_KEY="${POSITIONAL_ARGS[0]:-}"
REPO_URL="${POSITIONAL_ARGS[1]:-}"
if [[ "${#POSITIONAL_ARGS[@]}" -gt 2 ]]; then
  echo "Unexpected extra argument: ${POSITIONAL_ARGS[2]}" >&2
  echo "Usage: $0 <clientKey> [gitRepoUrl] [--latest-tag]" >&2
  exit 1
fi

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
CLIENTS_FILE="${CLIENTS_FILE:-${REPO_ROOT}/deploy/clients.json}"

if [[ -z "${CLIENT_KEY}" ]]; then
  echo "Usage: $0 <clientKey> [gitRepoUrl] [--latest-tag]" >&2
  exit 1
fi

if [[ ! -f "${CLIENTS_FILE}" ]]; then
  echo "Missing ${CLIENTS_FILE}. Copy deploy/clients.json.example to deploy/clients.json first." >&2
  exit 1
fi

# Prevent overlapping deploys from compounding CPU/RAM load
LOCK_FILE="/tmp/erp-deploy.lock"
exec 9>"${LOCK_FILE}"
if ! flock -n 9; then
  echo "Another deploy is already running (${LOCK_FILE}). Aborting to prevent server overload." >&2
  exit 1
fi

CLIENT_ENV="$(
  node -e '
    const fs = require("node:fs");
    const raw = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const list = Array.isArray(raw) ? raw : raw.clients ?? [];
    const client = list.find((c) => c.clientKey === process.argv[2]);
    if (!client) {
      console.error(`Client "${process.argv[2]}" not found in ${process.argv[1]}`);
      process.exit(2);
    }
    for (const [k, v] of Object.entries({
      PROFILE_KEY: client.profileKey,
      PINNED_TAG: client.pinnedTag,
      API_PORT: String(client.apiPort),
      ENV_FILE: client.envFile || "",
      UPLOAD_ROOT: client.uploadRoot,
      DB_ENV_KEY: client.databaseEnvKey || "DATABASE_URL",
      CLIENT_BASE: client.clientRoot || `/www/wwwroot/erp-client/${client.clientKey}`,
    })) {
      console.log(`${k}=${JSON.stringify(String(v))}`);
    }
  ' "${CLIENTS_FILE}" "${CLIENT_KEY}"
)"
eval "${CLIENT_ENV}"

if [[ -z "${ENV_FILE}" || ! -f "${ENV_FILE}" ]]; then
  echo "Missing client env file: ${ENV_FILE}" >&2
  exit 1
fi

resolve_latest_semver_tag() {
  node -e '
    const raw = require("node:fs").readFileSync(0, "utf8");
    const tags = raw
      .split(/\r?\n/)
      .map((line) => {
        const parts = line.trim().split(/\s+/);
        const ref = parts.length > 1 ? parts[parts.length - 1] : parts[0];
        return ref.replace(/^refs\/tags\//, "");
      })
      .map((tag) => {
        const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag);
        return m ? { tag, nums: [Number(m[1]), Number(m[2]), Number(m[3])] } : null;
      })
      .filter(Boolean)
      .sort((a, b) => {
        for (let i = 0; i < 3; i++) {
          if (a.nums[i] !== b.nums[i]) return b.nums[i] - a.nums[i];
        }
        return 0;
      });
    if (tags.length > 0) console.log(tags[0].tag);
  '
}

if [[ "${USE_LATEST_TAG}" -eq 1 ]]; then
  CONFIGURED_PINNED_TAG="${PINNED_TAG:-}"
  if [[ -n "${REPO_URL}" ]]; then
    PINNED_TAG="$(git ls-remote --tags --refs "${REPO_URL}" 'refs/tags/v*' | resolve_latest_semver_tag)"
  else
    git -C "${REPO_ROOT}" fetch --tags origin >/dev/null 2>&1 || true
    PINNED_TAG="$(git -C "${REPO_ROOT}" tag -l 'v*' | resolve_latest_semver_tag)"
  fi
  if [[ -z "${PINNED_TAG}" ]]; then
    echo "Unable to resolve a SemVer tag (vMAJOR.MINOR.PATCH) for --latest-tag." >&2
    exit 1
  fi
  echo "==> Resolved --latest-tag=${PINNED_TAG} (clients.json pinnedTag=${CONFIGURED_PINNED_TAG})"
elif [[ -z "${PINNED_TAG}" || "${PINNED_TAG}" == "undefined" ]]; then
  echo "Missing pinnedTag for client ${CLIENT_KEY} in ${CLIENTS_FILE} (or pass --latest-tag)." >&2
  exit 1
fi

RELEASE_DIR="${CLIENT_BASE}/releases/${PINNED_TAG}-$(date +%Y%m%d%H%M%S)"
CURRENT_LINK="${CLIENT_BASE}/current"
PREVIOUS_TARGET=""
if [[ -L "${CURRENT_LINK}" ]]; then
  PREVIOUS_TARGET="$(readlink -f "${CURRENT_LINK}" || true)"
fi

echo "==> Deploying ${CLIENT_KEY} (profile=${PROFILE_KEY}, tag=${PINNED_TAG}) into ${RELEASE_DIR}"
mkdir -p "${CLIENT_BASE}/releases" "${CLIENT_BASE}/logs" "${UPLOAD_ROOT}"

if [[ -n "${REPO_URL}" ]]; then
  git clone --branch "${PINNED_TAG}" --depth 1 "${REPO_URL}" "${RELEASE_DIR}"
else
  mkdir -p "${RELEASE_DIR}"
  git -C "${REPO_ROOT}" archive "${PINNED_TAG}" | tar -x -C "${RELEASE_DIR}"
fi

cd "${RELEASE_DIR}"

# Prevent Puppeteer/Playwright from re-downloading Chromium and cap native C/C++ build jobs
export PUPPETEER_SKIP_DOWNLOAD=true
export PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
export MAKEFLAGS="-j1"
export npm_config_jobs=1

run_throttled() {
  if command -v ionice >/dev/null 2>&1 && ionice -c 3 true 2>/dev/null; then
    nice -n 19 ionice -c 3 "$@"
  else
    nice -n 19 "$@"
  fi
}

echo "==> Installing dependencies (throttled)..."
run_throttled npm ci --prefer-offline --no-audit --no-fund

echo "==> Building workspace (throttled, 1792MB V8 heap cap)..."
run_throttled env NODE_OPTIONS="--max-old-space-size=1792" npm run build

ln -sfn "${ENV_FILE}" "${RELEASE_DIR}/server/.env"

echo "==> Running Drizzle migrations for ${CLIENT_KEY}..."
(
  set -a
  # shellcheck source=/dev/null
  source "${ENV_FILE}"
  set +a
  if [[ -z "${!DB_ENV_KEY:-}" ]]; then
    echo "Missing ${DB_ENV_KEY} in ${ENV_FILE}" >&2
    exit 1
  fi
  export DATABASE_URL="${!DB_ENV_KEY}"
  npm --workspace @fire-safety/server run db:migrate
)

# Prune devDependencies only after build and drizzle-kit migrations succeed
echo "==> Pruning devDependencies..."
run_throttled npm prune --omit=dev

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
  echo "ERROR: ${CLIENT_KEY} failed readiness/schema-version check (expected schemaVersion=${EXPECTED_SCHEMA_VERSION}) on port ${API_PORT}." >&2
  if [[ -n "${PREVIOUS_TARGET}" && -d "${PREVIOUS_TARGET}" ]]; then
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
ls -1dt "${CLIENT_BASE}/releases"/*/ 2>/dev/null | tail -n +4 | xargs -r -d '
' rm -rf --

echo "==> Deployment succeeded for ${CLIENT_KEY} (${PINNED_TAG})."