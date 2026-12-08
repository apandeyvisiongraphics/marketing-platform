# Progress

Kept by the main session running the autopilot skill. Status is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## Slice 2: items

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 2a Items core | F2, F3, F4, F49, F52, part of F9 | feat/items-core | #6 | MERGED | Merged by the person on 2026-12-08. |
| 2b Review and dates | F5, F19, review queue badge (F58) | feat/review-and-dates | #9 | WAITING FOR PERSON | CI green; local typecheck, 182 server tests, 60 e2e pass. Sensitive files: apps/server/migrations/009_review_and_dates.sql, apps/server/package.json. Also needs the person to confirm the SPEC.md PATCH due-date rule changed in 07ee4e7. |
| 2c Milestones, sub-tasks and content | F11, F12, F33, template picker | | | TODO | Waits for 2b: milestone date changes use the 2b date-change tables. |
| 2d Files, blockers and dependencies | F25, F26, F27 | | | TODO | |
| 2e Item menu and undo | F28, F48 | | | TODO | |
