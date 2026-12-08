#!/usr/bin/env bash
# Lists the files in a pull request that a person must review before merge.
# Usage: bash scripts/needs-human.sh <pull-request-number>
# Exit code 1 means a person must review. Exit code 0 means the pull request may be auto-merged.
set -e

sensitive_files='migrations/|/auth|permission|\.github/|\.claude/|^scripts/|pnpm-lock|^\.env|package\.json'
found=$(gh pr diff "$1" --name-only | grep -E "$sensitive_files" || true)

if [ -n "$found" ]; then
  echo "A person must review these files:"
  echo "$found"
  exit 1
fi
echo "No sensitive files in this pull request."
