# Brief: slice 3, check-ins (F6, F7, F58 check-in badge)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.

Two pull requests, built in this order:
- **3-1 `feat/checkins`**: migration 014, shared schemas, the three check-in routes, computed `lastCheck` and `streak`
  on every `Item`, the purge fix, the drawer section "Post today's update", and the menu badge, countdown and clocks.
- **3-2 `feat/checkin-page`**: the Daily check-in page (Your check-in, totals, Flagged, status-history grid,
  today-cell pop-up, phone Green/Yellow/Red cards, "Same as yesterday"). Stacked on 3-1 if 3-1 waits for the person.

Not in slice 3:
- **Undo of a check-in is BLOCKED.** The spec names no route, no `expectedUpdatedAt` on a check-in route and no
  `CheckinEntry.updatedAt` (SPEC:441, 527-529). Undoing to "no check-in" would need a delete route. The person decides.
  Check-in toasts have no Undo button until then.
- Card "Post today's update" and the Kanban grouped by Status light wait for slice 4 (no cards or Kanban yet, DEC:62).
- Settings for the due time and work days: slice 8. AI summary and pre-fill: Wave 3.

No new library: India dates come from `Intl.DateTimeFormat` with `Asia/Kolkata` (dates.ts:4, items.ts:454). The
Detroit clock uses `toLocaleTimeString("en-US", { timeZone: "America/Detroit", hour: "numeric", minute: "2-digit" })`.

## Spec that applies
- F6 (SPEC:36), F7 (SPEC:37), F58 (SPEC:88), slice row 3 (SPEC:106).
- Tables (SPEC:329-330): `daily_checkins (date DATE, member_id INTEGER, by INTEGER, at TIMESTAMPTZ; PK (date, member_id))`,
  `checkin_entries (date DATE, member_id INTEGER, item_id INTEGER, health TEXT CHECK IN ('on','risk','blocked','late'),
  note TEXT, blocker TEXT, item_kind TEXT, by INTEGER, at TIMESTAMPTZ, updated_at TIMESTAMPTZ; PK (date, member_id, item_id))`.
  `comments` (009) already has `kind 'checkin'` and `health`. `items.health` exists (008:9). Settings `checkin` exists.
- Types (SPEC:377, 392, 415, 441, 442): `Health`, `LastCheck = { date, h, note, blocker, by, at }`,
  `Item.lastCheck: LastCheck | null`, `Item.streak: number`, `CheckinEntry = { itemId, h, note, blocker, kind, at }`,
  `Checkin = { date, member, by, at, entries }`.
- Routes (SPEC:527-529):
  - `GET /api/checkins?from=Day&to=Day` → `Checkin[]`, signed in.
  - `POST /api/checkins` `{ entries: { itemId, h, note?, blocker? }[] }` → `{ saved: Id[], items: Item[] }`.
    Today in India only. A note is required unless the light is `on`. `blocked` needs a blocker or a note. The owner
    rule applies per item, and helpers are refused (Q5). Items must be open tasks or projects.
  - `POST /api/checkins/same-as-yesterday` `{}` → `{ saved: Id[] }`, signed in.
- `lastCheck` and `streak` are computed and never stored (SPEC:366, Q21). Upsert with INSERT … ON CONFLICT DO UPDATE
  in one transaction (SPEC:131, 628, 645). `health` stays out of PATCH `/api/items/:id` (SPEC:489).
- India time (SPEC:649, Q32): check-ins are due at 18:00 India time on the work days in `app_settings.checkin.days`.
  The server refuses days other than today and accepts late check-ins.

## Decisions (the main session records these in DECISIONS.md)
1. **All or nothing.** `POST /api/checkins` checks every entry first. If any entry is refused, nothing is saved and
   the first refusal is the answer (400 or 403, legacy message). `saved` lists every item id in the body, and `items`
   holds those items after the write. Reason: SPEC:645 makes each check-in one transaction, and the page only sends
   rows the person may check in.
2. **Which items may be checked in.** The item must exist, not be deleted, be a `task` or `project` (routines refused:
   "Routines are ticked in the Work plan checklist, not checked in.", L:2361), not be archived, and not be done or
   dropped. Otherwise the answer is 400 "Only open projects and tasks can be checked in." Future-start tasks are allowed
   (legacy drawer, L:1921). Non-work days are allowed, copying legacy `recordCheckin` (L:2339-2357). Only the page hides
   them.
3. **Owner rule.** Use the existing owner rule and its 403 message (L:3666). Helpers are refused (Q5).
4. **Text rules** (SPEC:528, L:2344):
   - The note is trimmed. If it is empty and the light is not `on`, the answer is 400 "Add a comment for <Label>."
   - For `blocked`, the blocker is the blocker text, or else the note (copies legacy).
   - For any other light, the blocker is stored as `''`.
   - Note and blocker are at most 20,000 characters (DEC:54).
   - `entries` holds 1 to 200 entries. A repeated `itemId` answers 400. Ids are positive 32-bit integers.
5. **One write per entry**, all in one transaction:
   - Upsert `daily_checkins` with member = by = the caller (copies legacy L:2346).
   - Upsert the entry: `item_kind` = the item's kind, `at` and `updated_at` = now.
   - Set `items.health`, `updated_at` and `updated_by`.
   - Write a history line with action `checkin`, shown as "Check-in: <Label>[ · <note>][ · Blocker: <blocker>]"
     (L:2351). Long text is cut as other history text is.
   - If the note or blocker is not empty, write a comment of kind `checkin` with `health` = h. Its text is the note,
     plus "\nBlocker: <blocker>" when the blocker differs from the note (L:2353).
   - Send a `mention` notification to each person @mentioned in the note or blocker (L:2355). The owner gets no
     `comment` notification (legacy).
6. **`lastCheck`** is the item's latest entry, ordered by `date` then `at`. Ties do not matter. Who checked in does
   not matter.
7. **`streak`** is 1 for the latest entry's date, plus 1 for each earlier work day in a row that has an entry for the
   item (any person). It counts back from the latest entry with `prevWork` (L:1216) over `app_settings.checkin.days`.
   A Saturday entry counts as 1, and counting then continues from the Friday before it. `streak` is 0 when there is no
   entry. It is computed in SQL or in one batched query per item list, never one query per item.
8. **Same as yesterday** (L:2472-2479):
   - It covers items that the caller may check in under the owner rule, and that are open tasks or projects (rule 2)
     with no `start` after today.
   - It skips items checked in today by anyone, and items with no entry on the previous work day.
   - The light is copied from the latest entry on that day. The note is copied unless the light is On track. For
     Blocked, the blocker is the blocker or else the note.
   - The write is the same as rule 5, except that it sends **no** mention notifications: those people were told
     yesterday.
   - Refused items are skipped, not stopped at (legacy stops half-way, SPEC:645 calls this a bug). An empty run
     answers `{ saved: [] }`.
9. **`GET /api/checkins`**: `from` and `to` are both required valid days, `from` ≤ `to`, at most 62 days apart,
   otherwise 400. It returns every member's check-ins in the range (signed in, as legacy loads all). Entries of deleted
   items are left out.
10. **Trash purge** deletes the item's `checkin_entries` with the item. `daily_checkins` rows stay.
11. **Migration 014** creates both tables as SPEC:329-330. Choices the spec leaves to the code:
    - Foreign keys: `member_id` and `by` reference `team_members`; `item_id` references `items`.
    - NOT NULL on every column. `note` and `blocker` default to `''`.
    - `item_kind` has CHECK IN ('task','project').
    - Index `(item_id, date DESC, at DESC)` for `lastCheck`.
    - The PK takes the place of `legacy_id`, because the import keys rows by date, member and item.
12. **Drawer "Post today's update"** (L:2375-2394):
    - It shows for tasks and projects that are not done, not dropped and not archived. The form shows only when the
      viewer may edit (owner rule). Otherwise only the last-check line shows.
    - In the drawer a note is required even for On track (legacy). Placement: after the Status and Blocker sections,
      before the field grid.
13. **Menu badge, countdown and clocks** (F58, L:2295, 2324-2329, 4992-4993, 5010-5011) are built in 3-1. They are
    computed in the web from `GET /api/items` (`lastCheck`, `owner`, `helpers`), `GET /api/settings` and `GET /api/me`
    (DEC:8 pattern), and refreshed every minute.
    - "My list" means my items as owner or helper (legacy counts helper items) that need a check-in: not archived,
      task or project, open, and no `start` after today.
    - Badge "Due" or "Late": shown on a work day when an item in my list has no entry today by anyone. It shows
      "Late" after the due time and "Due" before it.
14. **The page shows helper items without check-in controls** (3-2). The row shows "Only the owner can check in."
    and is not sent. Legacy shows working buttons and then fails with the owner toast. That is a bug.
15. **Re-submitting** (3-2): "Submit check-in" sends only rows whose light or note differs from my own entry today.
    Unchanged rows are counted as saved, with no new comment or notification. If nothing changed, it shows
    "Check-in saved for <n item(s)>." without a request.
16. **Grid pop-up and phone** offer only Green / Yellow / Red = on / risk / blocked (L:5322). Red shows pressed for
    Late. Copied as is.
17. **A past grid day** shows the latest entry for that item that day, by anyone (rule 6 order).

## Screen (accessible names; the frontend uses these exactly)
3-1 drawer section, heading "Post today's update":
- Status line, right of the heading:
  - "Checked in <time> · <name>" when the item was checked in today.
  - "No check-in today" when it is late.
  - "Check-in due by 6:00 PM" when it is due (not checked in yet, before the due time).
  - Nothing otherwise.
- Last check line: a pill with the light, then "today" or the date, " · <name>", " · <note>", a "Blocker: <blocker>"
  line when it differs from the note, and "<n>-day streak" when the streak is over 1 and today is checked in.
  With no entry: "No check-in yet."
- Form:
  - A group `aria-label="Status light"` with toggle buttons "On track", "At risk", "Blocked", "Late".
  - "What happened today", a rich-text field with @ picker. Placeholder: "One line is enough. Type @ to tag someone."
  - "Blocker and who can clear it", with the hint "required when Blocked". Placeholder: "What is stopping this? Type @
    to tag the person you need."
  - A "Post update" button.
- Errors:
  - "Pick a status: On track, At risk, Blocked or Late."
  - "Add one line on what happened today."
  - "Blocked needs a blocker: what is stopping this and who can clear it."
- Toast: "Update posted" or "Update posted and <n mention(s)> sent".

3-1 menu:
- "Daily check-in" item with badge text "Due" or "Late" (warning style).
- Countdown block "Daily check-in", with:
  - "Check-ins due in <h>h <m>m" / "6:00 PM India time" before the due time.
  - "Check-in deadline passed" / "Due 6:00 PM India time" after it.
  - "No check-in today" / "Check-ins resume next work day by 6:00 PM India time" on a non-work day.
- Then "India <HH:MM> · Detroit <h:mm AM>".

3-2 page "Daily check-in" (texts in the research of L:2481-2550, 5321-5392):
- Kicker "<Weekday, Mon D> · India time". Sub: "Every work day, each person checks in on their own projects and one-off
  tasks by 6:00 PM India time. A comment is required for At risk, Blocked and Late."
- Grid "Daily status history":
  - Buttons "10 days", "20 days", "30 days" (default 30, kept on the device).
  - A filter "Show" (Everyone or a name).
  - A group `aria-label="Status today"` with "All", "Red", "Yellow", "Green", "No check-in".
  - A button "Same as yesterday · <n>".
  - Legend.
  - Columns "Project or task · owner", the work days, and "Today".
  - Today's cell is `role="button"` with `aria-label="<title>. Click to set."`.
- Pop-up heading "<short title> · <d-Mon> (today)", with buttons "Green", "Yellow", "Red".
  - The reason box placeholder is "Why at risk? (required)" or "What is blocking it, and who can clear it? (required)".
  - "Save". An empty reason shows the toast "Add a one-line reason.". A save shows the toast "<title>: <Label> today".
- "Your check-in":
  - Progress text: "<n> of <m item(s)> checked in today. …".
  - Rows with a group `aria-label="Status for <title>"`, holding "On track", "At risk", "Blocked", "Late".
  - Text box placeholder: "Required: what is wrong, what you need and from whom" or "Optional: what moved today".
  - A "Submit check-in" button.
  - Errors: "<title>: add a comment for <Label>." and "Pick a status for each item, then submit.".
  - Toast: "Check-in saved for <n item(s)>.[ <k> still need a status.]".
  - On a non-work day: "Today is not a check-in day.". With no items: "None of your projects or tasks need a check-in
    today.".
- Totals: "Today across all projects and tasks", with tiles On track, At risk, Blocked, Late, No check-in, Not in yet.
- "Flagged" with "<n> need attention". When empty: "Nothing flagged. Every item checked in is on track."
- Phone (≤700px): the grid is replaced by one card per owner. Each item has a group `aria-label="Today for <title>"`
  with "Green", "Yellow" and "Red".
- "Same as yesterday" toast: "Copied yesterday for <n> item(s)."

## Security checklist items that apply
- Ids from input are positive 32-bit integers. `entries` holds at most 200 entries. Note and blocker are at most
  20,000 characters. `from`/`to` are valid days at most 62 days apart.
- Deleted items: they cannot be checked in, and their entries are left out of GET.
- Migration: it creates new tables only and changes no data. The PK keeps import keys unique.
- The owner rule is checked inside the write transaction (lock the item `FOR UPDATE`).
- "Today" is India today, computed on the server. The client never sends a date.

## Tests the tester writes (e2e, against legacy behaviour)
- 3-1:
  - Drawer: post On track with a note, and see the last-check line and the toast.
  - Blocked without a blocker shows the error.
  - The badge shows Due, then clears after the check-in. Freeze the time before 18:00 India, or accept either Due or
    Late.
  - A helper sees no form.
- 3-2:
  - Submit two rows: a comment is required for At risk.
  - Totals and Flagged update.
  - Today's grid cell: Yellow with a reason saves and shows in the cell.
  - "Same as yesterday" copies yesterday's light. Seed yesterday's entry through the server test helper or the
    database seed for e2e.
  - Phone width shows the Green/Yellow/Red cards.
