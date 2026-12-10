# Brief: slice 7, discussion and inbox (F17, F18, F23)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.
No new library. Mentions and the @ picker already exist (`apps/web/src/RichTextField.tsx`, `findMentionedMemberIds` and
`notify` in `apps/server/src/items.ts`). The `comments` table exists (migration 009), `notifications` too (migration 008).

## Pull requests, in order (each with its own e2e test)
1. **7-1 `feat/discussion`** (F17): `GET/POST/DELETE /api/comments` and the "Discussion" section in the item, goal and request
   drawers. No migration.
2. **7-2 `feat/inbox`** (F18, F58 inbox badge): `GET /api/notifications`, `POST /api/notifications/:id/read`,
   `POST /api/notifications/read-all`, the notification cleanup job, the Inbox page and the menu badge. No migration.
3. **7-3 `feat/team-updates`** (F23): migration 018 `team_updates`, `GET/POST/PATCH/DELETE /api/updates`, and the
   "Key updates this week" panel on Home. Has a migration, so it waits for a person.

## 1. Spec quotes
- SPEC:47 (F17) write a comment, `@` picker, "Post comment" or Ctrl/Cmd+Enter; delete own comment (admins may delete any, Q24).
  Mentioned people get a `mention` notification; the record's owner/assignee get a `comment` notification. Newest first.
- SPEC:48 (F18) tabs All / Mentions / Assigned / Reviews / Requests / Comments, "Unread only", click a notification, "Mark all read".
  Opening marks it read and opens the record (or Home for team updates). Mark all read also deletes my read notifications older
  than 30 days (Q33). A "Due today or overdue" panel is on top.
- SPEC:53 (F23) post an update (with @mentions); admin ticks "Pin to the top" or clicks Pin/Unpin; author or admin deletes.
  Shows pinned plus updates since the previous Monday, up to 12. Mentions notify.
- SPEC:88 (F58) inbox badge = unread notifications, wired in slice 7.
- SPEC:327 `comments` columns; SPEC:328 `notifications` columns; SPEC:331 `team_updates` columns: `id` SERIAL PK, `legacy_id` TEXT,
  `text` TEXT, `by` INTEGER, `pinned` BOOLEAN, `at` TIMESTAMPTZ.
- SPEC:380 `RecordRef`; SPEC:439 `Comment`; SPEC:440 `Notification`; SPEC:443 `Update` (copy every field name).
- SPEC:521-526 comment and notification routes; SPEC:530-533 update routes; SPEC:552 notification cleanup job;
  SPEC:349 `jobs.notificationCleanup` (exists in settings).
- SPEC:593 Member: "comment and @mention anywhere; post updates; delete own comments and updates". SPEC:591 Admin: pin updates,
  delete anyone's update or comment. SPEC:601 server enforces admin for pinning and author-or-admin for deleting (Q24).
- SPEC:596 helpers can view and comment. SPEC:50 (F20) other people's items open view-only; you can still comment.
- SPEC:372 the page re-fetches every 15 seconds (Q9); a refresh never replaces text being typed.

## 2. Decisions (the main session records them in DECISIONS.md)
1. **Comment on what**: `ref.type` in `items`, `goals`, `requests` (the `comments` CHECK). The record must exist and not be deleted
   (`deleted_at IS NULL`), else 404 with "Item not found." / "Goal not found." / "Request not found." (same texts the routes of
   those records already answer). Archived records can still be read and commented on (legacy does not block it).
2. **Text**: trimmed, 1 to 20,000 characters (same cap as `desc`); empty → 400 "text: Write a comment first.". The browser turns
   `@Name` into `@{id}` before sending (`storeMentionsAsIds`), as legacy `toTokens`. The server sets `mentions` from the text
   (`findMentionedMemberIds`), keeping only ids of active members, each once.
3. **Notifications for a comment** (legacy `addComment` L:1395-1404): `mention` to each mentioned member; `comment` to the record's
   owner (items, goals) or assignee (requests), unless that person was mentioned; never to the author or an inactive member (as
   `notify`). Text = the comment text, cut to 600. All in one transaction with the insert. `notify` in items.ts only writes
   `ref_type = 'items'`: give it the ref type (one helper for every record type), do not copy it.
4. **Delete comment**: hard delete (the table has no `deleted_at`; legacy "This cannot be undone."). Author or admin, else 403
   "Only the author or an admin can delete this comment."; 404 "Comment not found."; 400 "The comment id must be a whole number.".
   Kind `checkin` and `ai` comments follow the same rule.
5. **GET /api/comments** `?type=&id=` both required (400 otherwise, Zod style messages); newest first (`at DESC, id DESC`), every kind.
   Anyone linked may read (the records are visible to everyone).
6. **Notifications**: `GET` returns only the caller's (`to_member = me`), newest first, no cap; `unread=true` keeps unread only;
   `kind` one of the five kinds (else 400). `POST /:id/read` sets `read = true` and returns it; someone else's or unknown id → 404
   "Notification not found." (never reveal another's); bad id 400 "The notification id must be a whole number.".
   `read-all` marks all my unread read, returns `{ marked }`, and deletes my read notifications with `at` older than 30 days, one
   transaction. Cleanup job (`notificationCleanup`, `scheduleDailyJob` in index.ts, like trash purge): deletes every read
   notification older than 30 days.
7. **Update text**: trimmed, 1 to 20,000; empty → 400 "text: Write an update first.". `pinned: true` by a non-admin → 403
   "Only Amit can pin updates." (legacy admin label, Q30 style). PATCH `{ pinned }` admin only, same 403. DELETE author or admin,
   else 403 "Only the author or an admin can delete this update."; 404 "Update not found."; bad id 400 "The update id must be a whole
   number.". Hard delete (no `deleted_at` column in SPEC:331). Mentions → `mention` notifications with `ref_type = 'updates'`.
8. **GET /api/updates** returns every update, pinned first, then newest first; the Home panel filters to pinned or `at` on or after
   the Monday before this week's Monday (legacy `addD(monday(today()), -7)`, L:2116), and shows the first 12.
9. **Home** is still "Coming soon" (F22 is slice 9). In 7-3 Home shows the page header and the "Key updates this week" panel only.
10. **Record titles in the Inbox**: the browser finds the title from the item, goal and request lists it already loads; a record it
    cannot find (deleted) shows "(removed)" (legacy `refTitle`). Clicking a removed record only marks it read.

## 3. Legacy references
- Discussion section L:5300-5306 (newest first, composer on top; the later override of L:1897-1902), post L:1903, delete L:1904,
  Ctrl/Cmd+Enter L:1905, `addComment` L:1395-1406, `notify` L:1388-1394, `fmtTs` L:1208.
- Inbox L:2174-2191, `unreadCount` L:1483, menu badge L:1497 / L:4991, `involves` L:1325, `openWork` L:2088.
- Key updates panel L:2115-2125.

## 4. Prefs keys (opaque, legacy names)
`inboxTab` (`all` default), `inboxUnread` (false).

## 5. Security checklist (`.claude/agents/backend.md`)
Strict Zod bodies; whole-number ids; parameterised SQL; one transaction per action; the server decides delete and pin rights
(never the browser); notifications are only ever read or changed by their recipient; 404 for another member's notification;
comment text is shown through `renderRichText` (no HTML injection). E2e: a member is refused deleting another's comment through
the API and cannot pin.

## 6. Screen for 7-1 (Discussion, F17), in ItemDrawer, GoalDrawer and RequestDrawer
Legacy L:5300-5306. One shared component used by all three drawers, placed where legacy places it (after the record's sections,
before History).
- Section heading "Discussion <n>" (n = number of comments).
- `RichTextField` with label "Comment" (aria) and placeholder "Write a comment. Type @ to mention someone; they get a notification.";
  hint "Ctrl/Cmd + Enter to post"; button "Post comment". Ctrl/Cmd+Enter in the field posts. Empty text: nothing happens.
  While posting the button is disabled. Success: field cleared, toast "Comment posted", list refreshed, the record's
  `commentCount` refreshed where shown. Refused: the server message as a toast, text kept.
- List, newest first: avatar, author name (unknown → "Someone"), time (`formatMoment`), tag "Check-in" on kind `checkin`; kind `ai`
  shows "AI draft · asked by <name>". Text through `renderRichText`. "Delete" button (danger link) when I am the author or an admin.
- Delete opens a confirm: heading "Delete this comment?", text "This cannot be undone.", buttons "Cancel" and "Delete". Success:
  comment gone (no toast in legacy; show none). Refused: server message toast.
- Shown also when the record is view-only for me (helpers, other people's items).
- The 15-second refresh reloads the list but never clears the text being typed.

## 7. Screen for 7-2 (Inbox, F18), menu id `inbox`
Legacy L:2174-2191.
- Page header: kicker "Inbox", title "Notifications", help "<n> unread notification(s)" (`plural`, e.g. "1 unread notification",
  "3 unread notifications") or "All caught up."; button "Mark all read" (disabled when nothing unread) → toast
  "Marked <n> notification(s) read".
- Toolbar: tab buttons (pressed state) "All", "Mentions", "Assigned", "Reviews", "Requests", "Comments" (pref `inboxTab`:
  all/mention/assigned/review/request/comment); chip "Unread only" (aria-pressed, pref `inboxUnread`).
- Panel "Due today or overdue <n>" (only when n > 0): my open non-routine work (owner or helper, not done/dropped, not archived)
  with a due date on or before today (India day). Row: title, kind label; right "Due <date> · <relative>" (red when overdue).
  Clicking opens the item drawer.
- Feed: each notification: sender avatar and name (none → "Someone"), verb "mentioned you on" (mention) / "commented on" (comment)
  / nothing for the other kinds, a button with the record title ("a team update" for updates; "(removed)" when not found), time,
  tag with the kind word, then the text through `renderRichText`. Unread rows have the unread style.
  Clicking the record button marks it read and opens `#item-<id>` / `#goal-<id>` / `#request-<id>`, or Home for an update.
- Empty feed: "Nothing here. When someone @mentions you, assigns you work, comments on your work or sends something for review,
  it shows up here."
- Menu badge on "Inbox": the unread count (empty when 0), refreshed with the 15-second refresh and after reading.
- The Inbox is not limited by the top-bar Brand filter (already in `everyBrandPageIds`).

## 8. Screen for 7-3 (Key updates, F23), Home page
Legacy L:2115-2125.
- Panel heading "Key updates this week" with "Week of <Monday of this week, formatDay>".
- Rows (decision 8): avatar, author name, time, tag "Pinned" when pinned; admins see "Pin"/"Unpin"; author or admin sees "Delete"
  (confirm "Delete this update?" / "It disappears for everyone." / "Delete"). Text through `renderRichText`.
- Empty: "No updates yet this week. Post wins, launches, decisions and what the team should focus on."
- Composer: `RichTextField` (aria label "Update", placeholder "Post an update for the team. Type @ to mention someone."); admins
  also see a checkbox "Pin to the top"; button "Post update" → toast "Update posted", field cleared, checkbox cleared.
