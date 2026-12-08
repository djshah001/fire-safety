#!/usr/bin/env bash
set -euo pipefail

# Runs Drizzle migrations sequentially across every client DB defined in deploy/clients.json.
# Stops immediately on the first failure and reports migrated vs unmigrated clients.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"
CLIENTS_FILE="${CLIENTS_FILE:-${REPO_ROOT}/deploy/clients.json}"

if [[ ! -f "${CLIENTS_FILE}" ]]; then
  echo "Missing ${CLIENTS_FILE}. Copy deploy/clients.json.example to deploy/clients.json first." >&2
  exit 1
fi

mapfile -t CLIENT_ROWS < <(
  node -e '
    const fs = require("node:fs");
    const raw = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const list = Array.isArray(raw) ? raw : raw.clients ?? [];
    for (const c of list) {
      console.log(`${c.clientKey}|${c.envFile}|${c.databaseEnvKey || "DATABASE_URL"}`);
    }
  ' "${CLIENTS_FILE}"
)

MIGRATED=()
FAILED=""
ALL_KEYS=()
for row in "${CLIENT_ROWS[@]}"; do
  ALL_KEYS+=("${row%%|*}")
done

print_report() {
  echo ""
  echo "=== Migration Summary ==="
  echo "Migrated: ${MIGRATED[*]:-none}"
  if [[ -n "${FAILED}" ]]; then
    echo "Failed:   ${FAILED}"
    REMAINING=()
    SKIP_MODE=0
    for key in "${ALL_KEYS[@]}"; do
      if [[ "${key}" == "${FAILED}" ]]; then
        SKIP_MODE=1
        continue
      fi
      if [[ "${SKIP_MODE}" -eq 1 ]]; then
        REMAINING+=("${key}")
      fi
    done
    echo "Not run:  ${REMAINING[*]:-none}"
  fi
}

trap 'if [[ -n "${FAILED}" ]]; then print_report; fi' EXIT

cd "${REPO_ROOT}"

for row in "${CLIENT_ROWS[@]}"; do
  IFS='|' read -r CLIENT_KEY ENV_FILE DB_ENV_KEY <<< "${row}"
  echo "==> Migrating database for ${CLIENT_KEY} (${ENV_FILE})..."
  if [[ ! -f "${ENV_FILE}" ]]; then
    FAILED="${CLIENT_KEY}"
    echo "Missing env file ${ENV_FILE}" >&2
    exit 1
  fi

  if ! (
    set -a
    # shellcheck source=/dev/null
    source "${ENV_FILE}"
    set +a
    export DATABASE_URL="${!DB_ENV_KEY}"
    npm --workspace @fire-safety/server run db:migrate
    node --input-type=module -e '
      import { assertSchemaUpToDate } from "./server/dist/infrastructure/database/schemaVersion.js";
      import pg from "pg";
      const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
      try {
        const status = await assertSchemaUpToDate({ pool });
        console.log(`Verified schemaVersion=${status.schemaVersion} (${status.appliedMigrations}/${status.totalJournalMigrations} migrations)`);
      } finally {
        await pool.end();
      }
    '
  ); then
    FAILED="${CLIENT_KEY}"
    echo "Migration failed for ${CLIENT_KEY}" >&2
    exit 1
  fi

  MIGRATED+=("${CLIENT_KEY}")
done

print_report
