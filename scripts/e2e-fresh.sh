#!/usr/bin/env bash
# Runs end-to-end tests on a new, empty database, the same way CI does, so a test that only passes because of
# data left by earlier runs fails here too. It never touches the dev database (marketing) or a running `pnpm dev`:
# it rebuilds a separate database (marketing_e2e) and starts its own app on ports 3101 (server) and 5273 (web).
# Usage: bash scripts/e2e-fresh.sh [playwright arguments, e.g. tests/e2e/goals-board.spec.ts]
set -euo pipefail

e2e_database=marketing_e2e
export DATABASE_URL="postgres://app:app@localhost:5432/${e2e_database}"
export DEV_AUTH=true
export PORT=3101
export WEB_PORT=5273
export API_URL="http://localhost:${PORT}"

if lsof -i ":${PORT}" -i ":${WEB_PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Ports ${PORT} or ${WEB_PORT} are in use: another fresh e2e run is going. Wait for it to finish." >&2
  exit 1
fi

docker compose exec -T db psql -q -U app -d marketing -c "DROP DATABASE IF EXISTS ${e2e_database} WITH (FORCE)"
docker compose exec -T db psql -q -U app -d marketing -c "CREATE DATABASE ${e2e_database}"
pnpm --silent migrate >/dev/null
pnpm --silent seed
pnpm exec playwright test "$@"
