---
name: new-feature
description: Build one feature from docs/SPEC.md on its own branch and open a pull request. Use for every single feature.
---

# New feature (one branch, one PR)

Input: a feature id such as F3 from `docs/SPEC.md`.

1. `git switch main && git pull`, then `git switch -c feat/<short-name>`.
2. Backend agent: schemas in `packages/shared`, a migration if needed, data functions, routes, server tests.
3. Frontend agent: the screen, using the shared schemas and `api.ts`.
4. Tester agent: an end-to-end test for this feature, first against the legacy page, then the new app.
5. Run `pnpm typecheck`, `pnpm test`, `bash scripts/e2e-fresh.sh <the specs the feature touches>` (CI runs the full suite). Fix until all pass. Show the output.
6. Reviewer agent: fix every "Must fix" item.
7. Commit in small steps, then `git push -u origin HEAD` and `gh pr create` filling the PR template: feature id, how it was tested, differences from the legacy page.

Stop and ask if the spec is unclear. Never commit to `main`.
