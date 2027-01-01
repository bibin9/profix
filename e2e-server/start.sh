#!/usr/bin/env bash
# Server-mode browser tests: a fresh database with the sample company, the server build of the screens, and the API
# serving both on one origin (as in production). Needs a local PostgreSQL with the profix superuser (see server/README).
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN=${TEST_ADMIN_URL:-postgres://profix:profix@localhost:5432/postgres}
# one run is one database; a run that gives each file its own (e2e-server/isolated.sh) passes its name
DB=${DB:-profix_e2e}
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
# AI Ask always goes to a stand-in for the Anthropic API that the smart-alerts-ask spec starts on this port (never the real API, whatever the shell has set)
export ANTHROPIC_BASE_URL=${E2E_ANTHROPIC_BASE_URL:-http://127.0.0.1:4199}
# messages to outside systems may go to a small server on this machine (the outside-links spec); never set on a hosted server
export PROFIX_LINKS_LOCAL=1
# WhatsApp always goes to the stand-in the crm-messages spec starts on this port, never to Meta
export PROFIX_WA_LOCAL=http://127.0.0.1:4196
# Settings › Backups: the sample company's admin runs this server, and backups go to a folder of this run
export PLATFORM_ADMINS=${PLATFORM_ADMINS-marwa:u-admin} BACKUP_DIR=${BACKUP_DIR-$(mktemp -d)}
export DATABASE_OWNER_URL="${ADMIN%/*}/$DB" APP_DB_PASSWORD=${APP_DB_PASSWORD:-profix_app} SEED_PASSWORD=Profix-e2e-2026
(cd server && npx tsx src/migrate.ts >/dev/null && npx tsx src/seed.ts >/dev/null)
[ "${SKIP_BUILD:-}" = 1 ] || npm run -s build:server >/dev/null
cd server && WEB_DIR=../dist-server PORT=4100 exec npx tsx src/index.ts
