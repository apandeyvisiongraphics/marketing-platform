---
name: review-pr
description: Review a pull request before merge, using the reviewer agent and the project checklist.
---

# Review a pull request

1. Check out the branch (`gh pr checkout <number>`).
2. Run `pnpm typecheck` and `pnpm test`. Show the output.
3. Run the reviewer agent. It reports Must fix, Should fix and Fine.
4. If the PR changes screens, run `pnpm dev` and try the feature as each role.
5. Post a short summary with `gh pr comment`: what passed, what must change, what was not checked.
6. Merge only when the person says so. Use squash merge.
