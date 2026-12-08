# Progress

Kept by the main session running the autopilot skill. Status is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## Slice 2: items

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 2a Items core | F2, F3, F4, F49, F52, part of F9 | feat/items-core | #6 | MERGED | Merged by the person on 2026-12-08. |
| 2b Review and dates | F5, F19, review queue badge (F58) | feat/review-and-dates | #9 | MERGED | Merged by the person on 2026-12-08. |
| 2c Milestones, sub-tasks and content | F11, F12, F33, template picker | feat/milestones-subtasks-content | #10 | WAITING FOR PERSON | CI green (check, comments, e2e). Sensitive file: apps/server/migrations/010_subtasks_and_milestones.sql. |
| 2d Files, blockers and dependencies | F25, F26, F27 | | | TODO | Waits for #10: it needs migration 010 and the 2c drawer and contract on main. |
| 2e Item menu and undo | F28, F48 | | | TODO | |
