#!/usr/bin/env bash
# Browser files one at a time, each on its own fresh database, so no file meets the documents, approval rules or schedules
# another file left behind. The server and the files' own fixtures always name the same database.
#   bash e2e-server/isolated.sh e2e-server/zzzzzz-workflow-*.spec.ts
# OUT = where the logs and the result list go (default test-results-isolated). KEEP_DB=1 keeps each database afterwards.
set -uo pipefail
cd "$(dirname "$0")/.."
ADMIN=${TEST_ADMIN_URL:-postgres://profix:profix@localhost:5432/postgres}
OUT=${OUT:-test-results-isolated}
mkdir -p "$OUT"
[ "${SKIP_BUILD:-}" = 1 ] || npm run -s build:server >/dev/null || exit 1
bad=0
for file in "$@"; do
  name=$(basename "$file" .spec.ts); short=${name##*zzz}; short=${short#-}
  # two files of the same name (they differ only in the z's that order them) keep apart
  [ "$(ls e2e-server/*"-$short.spec.ts" 2>/dev/null | wc -l)" -gt 1 ] && short=$short-z$(printf %s "$name" | tr -cd z | wc -c)
  db=profix_qa_$(echo "$short" | tr -c 'a-z0-9\n' '_' | cut -c1-45)
  if DB=$db PROFIX_QA_DB=$db SKIP_BUILD=1 npx playwright test -c playwright.server.config.ts --output "$OUT/$short" "/$name.spec.ts" >"$OUT/$short.log" 2>&1; then r=pass; else r=FAIL; bad=1; fi
  echo "$r $short $(grep -E '^ +[0-9]+ (passed|failed|flaky|skipped|did not run)' "$OUT/$short.log" | tr -s ' \n' ' ')" | tee -a "$OUT/results.txt"
  [ "${KEEP_DB:-}" = 1 ] || psql "$ADMIN" -q -c "DROP DATABASE IF EXISTS $db WITH (FORCE)"
done
exit $bad
