# Marketing Platform: rules for every agent

We are moving working Claude artifacts (single-file HTML pages kept in `legacy/`) onto our own web platform.
The artifact is the reference. The new app must do everything it does, then we improve it.

## Stack (do not change without asking)
- TypeScript everywhere, strict mode.
- `apps/web`: React + Vite. `apps/server`: Node + Fastify. Database: PostgreSQL with plain SQL migrations.
- `packages/shared`: Zod schemas and types. This is the API contract used by both apps.
- Tests: Vitest for the server (`apps/server/test`), Playwright for end to end (`tests/e2e`).
- Package manager: pnpm workspaces.

## How the code must be written
- Above EVERY function write a short comment in plain English: what it does and why. This includes small helpers and the routes in `app.ts`.
- Use full descriptive names (`findUserById`, not `getU`). No abbreviations.
- Keep each function to one job. Prefer 20 clear lines over 5 clever ones.
- Write the smallest code that does the task. No unused code, no unused exports, no "just in case" options, no extra layers, no commented-out code, no TODOs, no `console.log` left behind (the scripts in `migrate.ts` and `seed.ts` may print one status line).
- Do not add a library or a new file unless the task needs it. If you add a library, say why in the PR.
- Follow the existing files as the example of style.

## Who may change what
- backend agent: `apps/server`, `packages/shared`.
- frontend agent: `apps/web` (reads `packages/shared`).
- tester agent: `tests/e2e` only. It never edits application code.
- analyst agent: `docs/SPEC.md` only.
- data-migrator agent: `apps/server/migrations` and a one-off import script for old artifact data.
- main session running the autopilot skill: `docs/PROGRESS.md` (the status of each feature), `docs/DECISIONS.md` (one line per choice it made: date, question, choice, reason) and `docs/briefs/` (one brief per slice part, given to every agent). No agent edits these.
- `docs/SPEC.md` is the contract. If it is wrong or unclear, stop and ask. Never guess field names.
- Exception, autopilot only: when the person runs the autopilot skill, do not stop to ask (except the one library pre-flight question in the skill). Apply the person's recorded answer in `docs/SPEC.md`; if there is none, copy the legacy behaviour unless it is a bug or a security risk, and write the choice in `docs/DECISIONS.md`. Still never guess field names: if the spec does not name a field, mark the feature BLOCKED.

## Working rules
- One feature per branch (`feat/<name>`, `fix/<name>`). Never commit to `main`. Never push to `main`.
- Small commits with clear messages. Open a PR with `gh pr create` using the PR template, and say how you tested it.
- A feature is done only when `pnpm typecheck` and `pnpm test` pass and its end-to-end test passes. Show the output. Never write "works" without a passing run.
- The server decides permissions. Never trust role checks in the browser.
- Validate input on the server. Keep secrets in `.env`, never in code or in git.
- Database changes are new numbered files in `apps/server/migrations`. Never edit an old migration and never change the database by hand.
- Change files with the Edit and Write tools. Never edit files with `python3`, `node` or `sed -i` scripts: those ask for permission every time.
- Local login is the dev user switcher (`DEV_AUTH=true`). Real Microsoft Entra login comes later and replaces `requireUser` in `auth.ts`.

## Commands
- `docker compose up -d` starts PostgreSQL. `pnpm migrate` then `pnpm seed` prepare the data.
- `pnpm dev` runs web (http://localhost:5173) and server (http://localhost:3001).
- `pnpm typecheck`, `pnpm test`, `pnpm e2e`.
- `pnpm e2e:fresh [spec files]` runs end-to-end tests on a new, empty database (`marketing_e2e`) and its own ports (3101, 5273), as CI does. The dev database and a running `pnpm dev` are not touched.
