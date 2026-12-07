# Marketing Platform

Our own web platform, built from working Claude artifacts. This repository already runs: a login screen (local test users), a server, a database and tests. Artifacts are moved onto it one feature at a time.

## First-time setup (macOS)
Needs git, gh (GitHub CLI), node, pnpm and Docker Desktop (running).
```
bash scripts/setup-mac.sh
```
Then `pnpm dev` and open http://localhost:5173. Choose "Asha Admin" to sign in.

## Everyday commands
| Command | What it does |
|---|---|
| `docker compose up -d` | Starts PostgreSQL |
| `pnpm migrate` / `pnpm seed` | Applies database changes / adds test users |
| `pnpm dev` | Runs the web app (5173) and server (3001) |
| `pnpm typecheck` / `pnpm test` | Checks types / runs server tests |
| `pnpm e2e` | Runs browser tests (first time: `pnpm exec playwright install chromium`) |

## Moving an artifact over
1. Save the artifact HTML in `legacy/`.
2. In this folder run `claude` and paste:
   > Read CLAUDE.md. Run the artifact-to-webapp skill for legacy/<file>.html. Stop after the analyst writes docs/SPEC.md and show me the feature list and open questions.
3. Read the spec, answer the open questions, approve. Claude Code then builds one feature per branch and pull request.

## Layout
```
apps/web           React screens
apps/server        Fastify API, SQL migrations, tests
packages/shared    Zod schemas: the contract between web and server
tests/e2e          Playwright tests
legacy/            original artifact files (the reference)
docs/              SPEC.md (contract), SPEC.template.md
.claude/           CLAUDE.md rules, 6 agents, 5 skills, permissions
```

## Agents and skills
| Agent | Job |
|---|---|
| analyst | Reads the artifact, writes docs/SPEC.md |
| backend | Migration, schemas, routes, server tests |
| frontend | React screens matching the artifact |
| tester | Playwright tests against the old and new app |
| reviewer | Checks a branch against the rules before merge |
| data-migrator | Imports old artifact data |

| Skill | Use |
|---|---|
| artifact-to-webapp | The whole conversion, with approval of the spec first |
| new-feature | One feature, one branch, one PR |
| add-migration | A numbered SQL change |
| write-e2e-test | A browser test for one feature |
| review-pr | Review before merge |

## Rules in one line
One feature, one branch, one pull request. A comment above every function. Tests green before merge. The spec is the contract.
