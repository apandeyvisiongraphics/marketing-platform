#!/usr/bin/env bash
# One-time setup on macOS. Run it from inside the marketing-platform folder:
#   bash scripts/setup-mac.sh
# It checks the tools, installs the packages, starts PostgreSQL, prepares the data and creates the GitHub repo.
set -e

# Stops with a clear message when a tool is missing.
need() {
  command -v "$1" >/dev/null || { echo "Missing $1. Install it with: brew install $2"; exit 1; }
}
need git git
need gh gh
need node node
need pnpm pnpm
need docker "--cask docker"

docker info >/dev/null 2>&1 || { echo "Docker is not running. Open Docker Desktop and run this again."; exit 1; }
gh auth status >/dev/null 2>&1 || gh auth login

cp -n .env.example .env || true
pnpm install
docker compose up -d

# Waits until PostgreSQL accepts connections, so the migration does not fail on a slow start.
until docker compose exec -T db pg_isready -U app >/dev/null 2>&1; do sleep 1; done

pnpm migrate
pnpm seed

[ -d .git ] || git init -b main
git add -A
git commit -m "chore: platform foundation" || true
git remote get-url origin >/dev/null 2>&1 || gh repo create marketing-platform --private --source=. --push

echo "Done. Put the artifact HTML in legacy/, run 'pnpm dev' to see the app, then run 'claude'."
