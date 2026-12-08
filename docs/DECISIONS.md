# Decisions made by the autopilot

One line per choice made without asking the person: date, question, choice, reason. The person may overrule any of them.

| Date | Question | Choice | Reason |
|---|---|---|---|
| 2026-12-08 | F5 "Send back" writes a comment "Review: <note>", but no comments table exists yet. Create it now or later? | Create the `comments` table in 2b, as defined in spec 4.2, and write only the review comments; the comments UI stays in its own slice. | Copies legacy behaviour; the table definition is already in the spec, so no field names are invented. |
| 2026-12-08 | The spec names no review-queue route or badge field. Add one? | No new route: the queue and badge count come from `GET /api/items` (status review), and "Reviewed in the last 14 days" from `GET /api/history?since=` (already in spec section 5, built for items only in 2b). | No invented field names; legacy `renderRail` counts the badge from the items list the same way. |
| 2026-12-08 | Can someone with `dates` move a set due date straight through PATCH, with no reason? | No. PATCH refuses moving a set due date for everyone (409); it moves only through the date-change route (reason, first due kept, due history). Clearing a set due date stays a plain change for `dates` holders and is refused for members, as legacy. This overrides the spec's PATCH row, which allowed a direct move with `dates`. | F19 and legacy `dueChange` always ask for a reason when moving; legacy lets a `dates` holder clear without one (lines 1811, 3669). |
| 2026-12-08 | Approve: who is notified? | The owner and the submitter. | F5 says so; it copies the legacy review-queue version (the legacy drawer told only the owner). |
| 2026-12-08 | A dates holder moves a publish date: is the owner told? | Yes. | F19 says the owner is notified; legacy did it only for due dates. |
| 2026-12-08 | Refusals legacy never shows (its buttons only appear when they apply), e.g. approving work that is not in review. | Plain messages such as "This work is not waiting for review." and "There is no date change request on this item." | The server must refuse with a message; the wording follows the existing ones. |
| 2026-12-08 | Dates inside history and notification text. | YYYY-MM-DD, not legacy "Dec 30". | Stored text can't follow the reader's year; 2a history already uses this. |
| 2026-12-08 | Approve moves a linked request to Delivered. | Skipped until requests exist (slice 5). | No requests table yet. |
| 2026-12-08 | Milestone date changes. | Left for 2c, which adds milestones. | No milestones table yet. |
