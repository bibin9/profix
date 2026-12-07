#!/usr/bin/env bash
# Server-mode browser tests: a fresh database with the sample company, the server build of the screens, and the API
# serving both on one origin (as in production). Needs a local PostgreSQL with the profix superuser (see server/README).
set -euo pipefail
cd "$(dirname "$0")/.."
ADMIN=${TEST_ADMIN_URL:-postgres://profix:profix@localhost:5432/postgres}
DB=profix_e2e
psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $DB WITH (FORCE)" -c "CREATE DATABASE $DB"
export DATABASE_OWNER_URL="${ADMIN%/*}/$DB" APP_DB_PASSWORD=${APP_DB_PASSWORD:-profix_app} SEED_PASSWORD=Profix-e2e-2026
(cd server && npx tsx src/migrate.ts >/dev/null && npx tsx src/seed.ts >/dev/null)
[ "${SKIP_BUILD:-}" = 1 ] || npm run -s build:server >/dev/null
cd server && WEB_DIR=../dist-server PORT=4100 exec npx tsx src/index.ts
