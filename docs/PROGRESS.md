# Progress

Kept by the main session running the autopilot skill. Status is one of TODO, IN PROGRESS, MERGED, WAITING FOR PERSON, BLOCKED.

## Slice 2: items

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 2a Items core | F2, F3, F4, F49, F52, part of F9 | feat/items-core | #6 | MERGED | Merged by the person on 2026-12-08. |
| 2b Review and dates | F5, F19, review queue badge (F58) | feat/review-and-dates | #9 | MERGED | Merged by the person on 2026-12-08. |
| 2c Milestones, sub-tasks and content | F11, F12, F33, template picker | feat/milestones-subtasks-content | #10 | MERGED | Merged on 2026-12-08 at the person's request after their review of migration 010. |
| 2d Files, blockers and dependencies | F25, F26, F27 | feat/files-blockers-dependencies | #11 | MERGED | Merged on 2026-12-08 at the person's request. |
| 2e-1 Item menu, soft delete and trash | F28 | feat/item-menu | #13 | MERGED | Merged on 2026-12-08 at the person's request (migration 013 reviewed). |
| 2e-2 Guarded undo | F48 | feat/undo | #14 | MERGED | Auto-merged on 2026-12-08: CI green, no sensitive files. |

## Slice 3: check-ins

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 3-1 Check-in data, drawer update, menu badge | F6/F7 write path, F58 badge | feat/checkins | #16 | MERGED | Merged on 2026-12-08 at the person's request. |
| 3-2 Daily check-in page | F6, F7 grid/phone/same as yesterday | feat/checkin-page | #17 | MERGED | Auto-merged on 2026-12-08: CI green, no sensitive files. |
| 3-x Undo of a check-in | F7 undo | | | BLOCKED | Spec names no route or field for it (see DECISIONS). |
| 3-y Card and Kanban check-in | F7 | | | TODO | Moved to 4-4. |

## Slice 4: work plan and projects

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 4-1 Prefs, filters, sort, brand | F29 | feat/prefs-filters | #20 | MERGED | Auto-merged on 2026-12-08: CI green, no sensitive files. |
| 4-2 Routine log and Checklist | F8 | feat/routine-log | #21 | MERGED | |
| 4-3 Kanban board and cards | F9, F10 | feat/kanban | #22 | MERGED | |
| 4-4 Card and Kanban check-in | F7 | feat/card-checkin | #23 | MERGED | |
| 4-5 Timeline, Scorecard, stats | F10 | feat/timeline | #24 | MERGED | |
| 4-6 Bulk edit | F30 | feat/bulk-edit | #25 | MERGED | |
| 4-7 My work and weekly sheet | F24, F58 | feat/my-work | #26 | MERGED | Merged by the person on 2026-12-09. |
| 4-x Undo of non-status moves, routine ticks, bulk edits | F48 | | | BLOCKED | Spec names no field (see DECISIONS). |

## Slice 5: pipeline

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 5-1 Requests core | F13, F58 pipeline badge, F49 request links | feat/pipeline-requests | #27 | MERGED | Merged by the person on 2026-12-09 after review of migration 016. |
| 5-2 Convert to work | F14, F5 linked request | feat/convert-request | #29 | MERGED | Auto-merged on 2026-12-09: CI green, no sensitive files. |
| 5-3 Pipeline Kanban | F13 Kanban | feat/pipeline-kanban | #30 | MERGED | Auto-merged on 2026-12-09: CI green, no sensitive files. |
| 5-4 Request files and links | F25 for requests | feat/request-files | #31 | MERGED | Auto-merged on 2026-12-09: CI green, no sensitive files. |
| 5-x Undo of request moves | F48 | | | BLOCKED | Spec names no field for requests (see DECISIONS). |

## Slice 6: goals

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 6-1 Goals core | F15, F16 data, real goal ids | feat/goals-core | #32 | MERGED | Merged by the person on 2026-12-09 after review of migration 017. |
| 6-2 Goals board | F15 | feat/goals-board | #33 | MERGED | Auto-merged on 2026-12-09: CI green, no sensitive files. |
| 6-3 Goal drawer | F16 | feat/goal-drawer | #34 | MERGED | Auto-merged on 2026-12-09: CI green, no sensitive files. Strategy, Linked KPIs, Discussion not built (DECISIONS). |
| 6-4 Goal pickers | F2, F9, F13, F29, F30, F24 goal fields | feat/goal-pickers | #35 | MERGED | Auto-merged on 2026-12-09: CI green (full suite on a clean database), no sensitive files. |
| 6-x Link KPIs picker | F16 | feat/kpis | #52 | MERGED | Built in slice 9 (9-1). |

## Slice 7: discussion and inbox

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 7-1 Discussion | F17 | feat/discussion | #37 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. |
| 7-2 Inbox | F18, F58 inbox badge | feat/inbox | #38 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. `Notification.from` may be null; SPEC:440 updated with the person's approval. |
| 7-3 Key updates | F23 | feat/team-updates | #39 | MERGED | Merged by the person on 2026-12-10 after review of migration 018. |

## Slice 8: admin

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 8-1 Team admin | F21 | feat/team-admin | #42 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. |
| 8-2 Settings lists, quarters, templates | F44 | feat/settings-lists | #43 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. |
| 8-3 Check-in, reminders, job times | F44 | feat/settings-checkin-jobs | #46 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. |
| 8-4 Data & backups | F46 | feat/data-backups | #47 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. kpis.csv added in slice 9 (#52). |

Slice 8 end check on main (2026-12-10): full `scripts/e2e-fresh.sh` on an empty database, 440 passed, 1 skipped (the non-work-day check-in test skips on a work day).
| 8-5 View preferences | F50 | feat/view-prefs | #44 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. Collapsed menu, last page and reminder pop-up flag not built (no control yet / not named for F50 / Wave 2). |

## Slice 9: dashboards and reports

| Part | Features | Branch | PR | Status | Notes |
|---|---|---|---|---|---|
| 9-0 Report libraries | F36 | chore/report-libraries | #49 | MERGED | Merged by the person (package.json, pnpm-lock.yaml: exceljs, pdfmake). |
| 9-1 KPIs | F34 | feat/kpis | #52 | MERGED | Merged by the person (migration 019). e2e 137 passed locally; CI green. |
| 9-2 Output dashboard | F31 | feat/output | #51 | MERGED | e2e 98 passed locally; CI green. |
| 9-3 Home dashboard | F22 | feat/home-dashboard | #50 | MERGED | e2e 59 passed locally; CI green. |
| 9-4 Reports | F36 | feat/reports | #53 | MERGED | Auto-merged on 2026-12-10: CI green, no sensitive files. e2e 84 passed locally. |

Slice 9 end check on main (2026-12-10): full `scripts/e2e-fresh.sh` on an empty database, 524 passed, 1 skipped (the non-work-day check-in test skips on a work day).
