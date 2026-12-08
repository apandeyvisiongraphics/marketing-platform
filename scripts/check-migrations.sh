#!/usr/bin/env bash
# Runs the database migrations twice and fails if the second run applies anything again.
# Run it against an empty database: bash scripts/check-migrations.sh
set -e

pnpm migrate >/dev/null
second_run=$(pnpm migrate 2>&1)

if echo "$second_run" | grep -q "applied"; then
  echo "The second migrate run changed the database:"
  echo "$second_run"
  exit 1
fi
echo "Migrations are safe to run twice."
