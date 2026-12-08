# Progress

Kept by the main session running the autopilot skill. Status is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## Slice 2: items

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 2a Items core | F2, F3, F4, F49, F52, part of F9 | feat/items-core | #6 | MERGED | Merged by the person on 2026-12-08. |
| 2b Review and dates | F5, F19, review queue badge (F58) | feat/review-and-dates | #9 | MERGED | Merged by the person on 2026-12-08. |
| 2c Milestones, sub-tasks and content | F11, F12, F33, template picker | feat/milestones-subtasks-content | #10 | MERGED | Merged on 2026-12-08 at the person's request after their review of migration 010. |
| 2d Files, blockers and dependencies | F25, F26, F27 | feat/files-blockers-dependencies | #11 | WAITING FOR PERSON | CI green (check, comments, e2e). Sensitive files: .env.example, migrations 011 and 012, apps/server/package.json, pnpm-lock.yaml. |
| 2e Item menu and undo | F28, F48 | | | TODO | Waits for #11: it builds on the 2d drawer and decides deleted items in `dependsOn`. |
