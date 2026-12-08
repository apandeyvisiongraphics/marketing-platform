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
| 2026-12-08 | The 2b e2e draft read `GET /api/notifications` and `GET /api/comments`, which come with the Inbox and comments (slice 7). Build them now? | No. The e2e tests check what is on screen and on the item; the 2b notifications and the "Review: <note>" comment are checked by the server tests until slice 7. | Keeps 2b to its slice; the server tests already cover these writes. |
| 2026-12-08 | Show "Moved later" / "Moved earlier" text next to a moved due date? | No. Copy legacy: the "Due date changes" rows are tinted light red or green, with no extra text and no marker on cards. | Legacy cards never showed the marker (the card override replaces it). |
| 2026-12-08 | Where does a send-back note show before comments have a screen? | As "Review: <note>" in the drawer's Review section while the item is in Revision required. | Legacy shows it only as a Discussion comment; comments have no screen until slice 7, when this line goes. |
| 2026-12-08 | Who sees Approve & close and Send back on the review queue? | People with the `approve` permission. | Spec section 6 replaces legacy's role check with the permission. |
| 2026-12-08 | Text when declining a publish-date request. | "<title> keeps its publish date <date>." | Legacy says "stays due" for publish dates too, which is wrong. |
| 2026-12-08 | Which rows go in "Reviewed in the last 14 days"? | Each item's newest approval or send-back, newest first, not archived. | Q34 fixes legacy leaving out sent-back items. |
| 2026-12-08 | Undo after approving on the queue. | Not yet. | Undo arrives in 2e. |
| 2026-12-08 | Server test files deadlocked in CI (they write the same app_settings and list_values rows in open transactions, run in parallel on one database). | Run server test files one at a time (`vitest run --no-file-parallelism`). | Smallest dependable fix; the suite still takes about 2.5 s. |
| 2026-12-08 | Migration 010 must let a date request name a milestone (`ms:<id>`), but 009's CHECK allows only due and publishDate. | 010 drops and re-adds that CHECK, wider; no data changes. | Spec 4.2 names `'ms:<milestoneId>'`; 009 left this for 2c; every existing row still passes. |
| 2026-12-08 | Compute item progress (done milestones or sub-tasks over all)? | Not on the server. | Neither `Item` nor `ItemDetail` in the spec names a progress field. |
| 2026-12-08 | A `dates` holder changes a set milestone date through PATCH: reason needed? | No; it moves with a history line. The reason flow is the date-change route. | Spec PATCH milestone row ("with `dates`"); legacy timeline drag needs no reason. |
| 2026-12-08 | Clearing a set milestone or publish date without `dates`. | Refused (409), like moving it. | Spec: "date only when empty before, or with `dates`". |
| 2026-12-08 | Published link format. | Only http(s) URLs, up to 2000 characters. | Security: the link is shown as clickable, so no `javascript:` links. |
| 2026-12-08 | Length of sub-task text and milestone name. | 200 characters. | Q57 short-text limit; legacy has none. |
| 2026-12-08 | Milestones on tasks or routines. | Refused (409 "Only projects have milestones."); sub-tasks on every kind. | Legacy shows milestones only on projects. |
| 2026-12-08 | Reordering sub-tasks while someone added one. | The order must list every live sub-task once, else 409 "The sub-tasks have changed. Refresh and try again." | Prevents losing a reorder or a new sub-task. |
| 2026-12-08 | History text where legacy wrote none (renames, sub-task due, template work type). | "Sub-task: A → B", "Milestone: A → B", "Sub-task <text> due: — → <date>", plus a "Work type" line when a template fills it. | The spec says every write is in history; legacy text kept where it exists. |
| 2026-12-08 | Content stage history label. | "Content stage" (legacy "Status"). | "Status" is already the item status label. |
| 2026-12-08 | Milestone name in notification text. | Keeps its capitals: "milestone date (<name>)". | Legacy lowercased the whole label, name included. |
| 2026-12-08 | Order of sub-tasks and template milestones. | Sub-tasks in saved order (the web may list done ones last, as legacy); template milestones by template position, manual ones by creation time. | Copies legacy. |
