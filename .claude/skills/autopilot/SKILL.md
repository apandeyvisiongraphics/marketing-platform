---
name: autopilot
description: Build one whole slice of docs/SPEC.md without asking questions. One branch and pull request per feature, tests until green, auto-merge when safe, then a pass/fail report. Use when the person says "run slice N on autopilot".
---

# Autopilot: one slice, no questions

Input: the slice number from docs/SPEC.md. Read CLAUDE.md and docs/SPEC.md first.

## Rules
- Never stop to ask the person, except once in the pre-flight below. For any open question, apply the person's recorded answers in docs/SPEC.md.
  If there is none, copy the legacy behaviour (legacy/marketing-desk.html) unless it is a bug or a security risk.
  Write each such choice as one line in docs/DECISIONS.md: date, question, choice, reason.
- Never edit, weaken, skip or delete a test to make it pass. Fix the code.
- Never commit to main. Never push to main. Never force-push. Never touch .env.
- Keep docs/PROGRESS.md current: each feature is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## Pre-flight, once per slice (the only time you may ask the person)
List every new library the slice needs (for example a multipart parser for uploads), with its exact version
and why the platform can't do without it. If there are any, give the person the exact install command
(`! pnpm --filter <package> add <library>@<version>`) and wait until it is in package.json before
starting the agents. If there are none, say so and do not ask anything.

## For each feature in the slice, in order
1. Branch. If the feature before it is merged (or there is none): `git switch main && git pull`, then
   `git switch -c feat/<short-name>`. If the feature before it is WAITING FOR PERSON and this one builds on it:
   branch from that feature's branch instead (stacked; see "Stacked pull requests").
2. Write the brief `docs/briefs/<slice-part>-<short-name>.md` before any agent starts, and give its path to
   every agent. It holds, in this order:
   - the spec rows, section 5 routes and section 6 permissions that apply, quoted with their line numbers;
   - the decisions in docs/DECISIONS.md that apply, and the answers to questions you can already see;
   - the legacy line numbers for each behaviour, label and message;
   - the contract: every new or changed schema field, route, status code and error message;
   - the screen: every control's accessible name and role, every message and empty-state text. The frontend
     must use these names exactly; if it must differ, it says so in its report.
   - the security checklist items that apply (see `.claude/agents/backend.md`).
   The brief never invents a field name: if the spec does not name one, the feature is BLOCKED.
   docs/SPEC.md stays the source of truth; agents check field names there.
3. backend agent first (contract, migration, routes, server tests). Then the frontend agent and the tester agent
   together: the tester writes the end-to-end test from the brief's labels while the frontend builds, then runs it
   once the frontend reports done. Only the tester runs end-to-end tests (two runs at once share one database).
   Every local end-to-end run uses `bash scripts/e2e-fresh.sh <spec files>`: a new, empty database each time, as in CI.
   Every test must pass on that empty database and must not depend on other tests.
4. Checks and review run together, as soon as the code is committed:
   - Run `pnpm typecheck`, `pnpm test`, `node scripts/check-comments.mjs`, `bash scripts/check-migrations.sh`
     and `bash scripts/e2e-fresh.sh <the specs this feature touches>`: its new spec plus the existing specs of every
     screen or route it changed (search `tests/e2e` for their labels and routes). The full suite runs in CI.
   - At the same moment start the reviewer agent. Paste the check output into its prompt with SendMessage when ready.
   Fix until all pass.
5. Fix every "Must fix" item from the review. Then re-run the type, unit, comment and migration checks and only the
   end-to-end specs the fixes touch.
6. Commit in small steps. `git push -u origin HEAD`. `gh pr create` with the PR template, including
   a "How to see it" section with exact clicks.
7. Wait for CI: `gh pr checks --watch`. CI runs the full end-to-end suite on a clean database; nothing merges
   unless it is green. If a check fails, read the log, fix the code, push, and wait again.
8. Run `bash scripts/needs-human.sh <pr-number>`.
   - Exit 0: `gh pr merge <pr-number> --auto --squash`, wait until it is merged, then go to the next feature.
   - Exit 1: do NOT merge. Mark the feature WAITING FOR PERSON with the list of sensitive files.
     Continue with the next feature: from main if it does not depend on this one, stacked on this branch if it does.

## Stacked pull requests
- Open the stacked pull request with `--base <branch it was built on>` and say in its description which pull
  request it waits for. Never merge it before the one below it.
- If the person asks for changes on the lower pull request, make them there, then `git merge` that branch into
  the stacked branch and push. Never rebase, never force-push.
- When the lower pull request is merged: `git fetch origin && git merge origin/main` on the stacked branch,
  push, `gh pr edit <number> --base main`, wait for CI, then run step 8 for it.
- Stack at most two pull requests waiting for the person. If a third feature would build on them, stop and report.
- The reviewer of a stacked branch compares it with the branch below (`git diff <base>...HEAD`), not with main.

## Stop conditions
- Three failed attempts on one feature: mark it BLOCKED in docs/PROGRESS.md with the failing output, then move to
  the next feature that does not depend on it.
- Anything that needs the old data (Q18) is BLOCKED. Do not invent data.
- A database migration that would delete or change existing data: stop and report. Never run it.
- Nothing left that can proceed: stop and report.

## End of the slice
Before the final report, run `bash scripts/e2e-fresh.sh` once (the full suite on an empty database) on main after
the last merge. A failure there is fixed on a new `fix/<name>` branch like any feature.

## Final report (always print this, even if stopped early)
A table: feature, PR link, tests passed, tests failed, status (MERGED, WAITING FOR PERSON, BLOCKED).
Then three short lists: PRs waiting for the person (with the sensitive files), blocked features (with the
reason and the failing output), and decisions made in docs/DECISIONS.md. Say plainly what was not tested.
