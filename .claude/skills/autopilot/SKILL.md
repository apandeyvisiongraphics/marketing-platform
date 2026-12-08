---
name: autopilot
description: Build one whole slice of docs/SPEC.md without asking questions. One branch and pull request per feature, tests until green, auto-merge when safe, then a pass/fail report. Use when the person says "run slice N on autopilot".
---

# Autopilot: one slice, no questions

Input: the slice number from docs/SPEC.md. Read CLAUDE.md and docs/SPEC.md first.

## Rules
- Never stop to ask the person. For any open question, apply the person's recorded answers in docs/SPEC.md.
  If there is none, copy the legacy behaviour (legacy/marketing-desk.html) unless it is a bug or a security risk.
  Write each such choice as one line in docs/DECISIONS.md: date, question, choice, reason.
- Never edit, weaken, skip or delete a test to make it pass. Fix the code.
- Never commit to main. Never push to main. Never force-push. Never touch .env.
- Keep docs/PROGRESS.md current: each feature is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## For each feature in the slice, in order
1. `git switch main && git pull`, then `git switch -c feat/<short-name>`.
2. backend agent, then frontend agent. They may run together once the shared schemas are merged.
3. tester agent: end-to-end test for the feature against the legacy page and the new app.
4. Run `pnpm typecheck`, `pnpm test`, `node scripts/check-comments.mjs`, `bash scripts/check-migrations.sh`
   and `pnpm e2e` locally. Fix until all pass.
5. reviewer agent. Fix every "Must fix" item. Re-run step 4.
6. Commit in small steps. `git push -u origin HEAD`. `gh pr create` with the PR template, including
   a "How to see it" section with exact clicks.
7. Wait for CI: `gh pr checks --watch`. If a check fails, read the log, fix the code, push, and wait again.
8. Run `bash scripts/needs-human.sh <pr-number>`.
   - Exit 0: `gh pr merge <pr-number> --auto --squash`, wait until it is merged, then go to the next feature.
   - Exit 1: do NOT merge. Mark the feature WAITING FOR PERSON with the list of sensitive files.
     If the next feature does not depend on it, continue. Otherwise stop the slice and report.

## Stop conditions
- Three failed attempts on one feature: mark it BLOCKED in docs/PROGRESS.md with the failing output, then move to
  the next feature that does not depend on it.
- Anything that needs the old data (Q18) is BLOCKED. Do not invent data.
- A database migration that would delete or change existing data: stop and report. Never run it.
- Nothing left that can proceed: stop and report.

## Final report (always print this, even if stopped early)
A table: feature, PR link, tests passed, tests failed, status (MERGED, WAITING FOR PERSON, BLOCKED).
Then three short lists: PRs waiting for the person (with the sensitive files), blocked features (with the
reason and the failing output), and decisions made in docs/DECISIONS.md. Say plainly what was not tested.
