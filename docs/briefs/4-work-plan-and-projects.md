# Brief: slice 4, work plan and projects (F8, F9, F10, F24, F29, F30, F7 card and Kanban check-in)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.
The facts sections below (spec quotes, legacy behaviour, code today, field names) come from the research draft.

No new library. Drag uses pointer events plus arrow keys on the ≡ handle, like legacy (L:5084-5170) and
`SubtasksSection.tsx:113-156`. The timeline is CSS percentage positioning.

## Pull requests, in order (each with its own e2e test, stacked when the lower one waits)
1. **4-1 `feat/prefs-filters`**: `GET/PUT /api/me/prefs`, prefs hook, view switch, filter bar, full List columns
   with header sort, top-bar Brand filter (F29).
2. **4-2 `feat/routine-log`**: migration 015 `routine_log`, `PUT /api/items/:id/log/:periodKey`, `Item.log`,
   Checklist grid, drawer period buttons and strip, tick cycle (F8). Also adds `Item.commentCount`.
3. **4-3 `feat/kanban`**: board, group-by, cards, drops through existing rules, `kord` order, handle drag
   (pointer, touch, keyboard) (F9, F10 Kanban).
4. **4-4 `feat/card-checkin`**: card "Post today's update" and Status light drops (F7 leftover).
5. **4-5 `feat/timeline`**: Projects Timeline, Scorecard, stats (F10).
6. **4-6 `feat/bulk-edit`**: `POST /api/items/bulk`, selection bar, modal, Mark done (F30).
7. **4-7 `feat/my-work`**: My work page, my-work menu badge, weekly sheet built on the server (F24, F58).

## Decisions (the main session records these in DECISIONS.md)
1. **Prefs.** Build `GET/PUT /api/me/prefs` (SPEC:549-550) on `user_prefs`. The JSON keys inside `prefs` copy legacy
   names: `wpView`, `wpBy`, `pjView`, `pjBy`, `pjGroup`, `pjZoom`, `pjRows`, `pjCols`, `mwScope`, `<key>Sort`/`<key>Dir`,
   `gBrand`, `kord`. The object is opaque to the server, and the import copies it as is (SPEC:632). PUT replaces
   the whole object, as legacy does. The web keeps one copy, changes a key and sends it all, at most once per 1.5 s.
   The server refuses a body over 64 KB with 400. Filters stay in memory and are not saved (legacy L:1464). Theme and
   check-in grid days stay on the device until slice 8 (F50).
2. **Waiting column.** The Work plan Kanban by Status gets a "Waiting / blocked" column. Legacy drops waiting
   cards into "Assigned" (a bug).
3. **Kanban drops** go through the existing routes and rules: PATCH, submit-review when a member drops onto Done,
   date-change for a set due, check-ins for Status light, and the routine log for routines on Status. Refusals show
   the server message as a toast. The small toasts listed in the draft are copied.
4. **Undo.** It is available only for status moves (DEC:99) and for the "Order saved" reorder, which is prefs only.
   These have NO Undo for now (BLOCKED, the spec names no field):
   - Kanban moves of owner, priority, type, brand, goal, initiative or cadence;
   - routine ticks (no `RoutineLogEntry.updatedAt` and no `expectedUpdatedAt` on the log PUT);
   - bulk edits (no bulk undo shape).
   Their toasts have no Undo button.
5. **Routine log.**
   - `todo` is stored as a row (legacy L:1947).
   - The period key must match the routine's cadence: day `YYYY-MM-DD`, week `W<Monday>`, month `YYYY-MM`,
     quarter `YYYY-Qn`.
   - The key must not be in the future and not before the period of the routine's `created_at`. Otherwise 400.
   - The owner rule applies, the kind must be routine, and archived or deleted items are refused.
   - Paused routines can still be ticked from the drawer, as in legacy.
   - Each tick writes a history line "<period label>: <state>".
   - The trash purge deletes log rows.
6. **Goal grouping, filter and bulk goal** show "No goal" and "Ad hoc / business as usual" only, until goals arrive
   in slice 6 (Q55).
7. **Initiative columns and filter** come from the distinct `initId` codes on items. The column label is the code.
   The filter shows only when codes exist (Q37).
8. **Bulk due.**
   - Setting a due date on an item that already has one is refused for the whole batch (all or nothing). The
     message is "Due dates move by request, one card at a time." (legacy text).
   - Setting a due date on items with none follows the PATCH rules.
   - "Remove due date" is a plain clear for `dates` holders (DEC:9).
9. **Bulk Mark done** sets `doneAt`, `approvedAt` and `approvedBy`, like approve. It needs `approve`.
10. **Bulk rules.**
    - Section 6 rules apply to every id, all or nothing, in one transaction.
    - Routines skip status and due.
    - The new owner gets one notification: "assigned you <n items> (bulk edit)".
    - At most 500 ids per request.
11. **Weekly sheet.**
    - It is built on the server with every value escaped. It uses system fonts, with no Google Fonts call (Q54).
    - The "Check-in notes this week" section shows the person's check-in entry notes for that week. The
      legacy section read `checkins.note`, which was always empty and was dropped by Q25.
    - `?week=` is the Monday of the week shown; the default is the current week. The "done in 7 days" and
      check-in tiles count that week.
    - The file name is `weekly-sheet-<name>-<monday>.html`, as in legacy.
    - Any signed-in person may download any sheet (SPEC:510).
12. **The card "Post today's update"** copies legacy: a note is optional for On track and required otherwise. That
    is the spec rule "note required unless on". It differs from the drawer, which requires a note (DEC:119).
13. **My-work badge** counts open non-routine items where I am owner or helper, from `GET /api/items` (DEC:8
    pattern).

Security checklist for this slice:
- Ids from input are positive 32-bit integers.
- Bulk takes at most 500 ids. Prefs take at most 64 KB, and each `kord` column at most 400 ids.
- The period key format is validated.
- Every write checks the owner rule or the permission inside its transaction.
- The weekly sheet HTML escapes every value and is served as an attachment with `nosniff`.
- Migration 015 only creates a table.
- Deleted items are never shown or written.

---

## 1. Spec quotes with line numbers

**Slice row (SPEC:107)**
> | 4 | Work plan and projects | F8, F9, F10, F24, F29, F30 | Routine log, Kanban order in prefs, weekly sheet (HTML, built on the server, Q43), bulk edit. The List view of the Work plan starts in 2a; this slice adds Kanban, Checklist, filters and grouping on top (Q54). |

**F8 (SPEC:38)**
> | F8 | Work plan Checklist, drawer period buttons, My work routines, card tick | Tick a routine for a period: To do / In progress / Done / Skipped (drawer), or click a box to cycle To do → Done → Skipped → To do. | Writes `log[periodKey] = {s, by, at}`. Period keys: day `YYYY-MM-DD`, week `W<Monday YYYY-MM-DD>`, month `YYYY-MM`, quarter `YYYY-Qn`. Past periods left "todo" show as missed. Undo available. | Core | Launch |

**F9 (SPEC:39)**
> | F9 | Work plan | View routines and one-off tasks as Kanban (group by Status, Status light, Person, Work type, Cadence, Brand, Goal, Initiative, Priority, Due date), Checklist (routine grid per cadence with % done) or List. Drag a card (≡ handle, mouse, touch or arrow keys) to another column. | Dropping changes the grouped field (status, owner, type, cadence, brand, goalId, initId, priority, due bucket) with the same rules and confirmations as editing. Order inside a column is saved per person. Folded "No owner" style columns unfold on click. | Core | Launch (group by Initiative uses the plain initiative code, Q37) |

**F10 (SPEC:40)**
> | F10 | Projects | View projects as Timeline (Gantt, group by Person/Goal/Brand/Work type, zoom Months/Weeks), Kanban, Scorecard (rows × columns of Person, Status light, Status, Work type, Brand, Goal; click to list) or List. On the timeline drag the start, due or a milestone dot, click a dot to edit, click an empty spot to add a milestone. | Date changes save (due and dated-milestone moves go through F19 rules). Stats: active, on track, at risk, blocked or late, no check-in today, milestone passed, needs review. | Core | Launch |

**F24 (SPEC:54)**
> | F24 | My work | Scope Me / Everyone / a person; groups Overdue, Due today, Next 7 days, Later, No due date; routines this period with tick; done in the last 7 days; "✓ Done" or "↑ Submit" per row; "Weekly sheet". | Weekly sheet downloads a printable HTML page for that person (tiles, open work by goal, routines, done, check-in notes, blank discussion boxes). Kept as HTML (Q13), built on the server like the reports (Q43). | Core | Launch |

**F29 (SPEC:59)**
> | F29 | Work plan, Projects, Pipeline, Goals, Calendar toolbars; top bar | Search, Person (or "No owner"), Kind, Cadence, Work type, Brand, Goal (incl. "No goal", "Ad hoc"), Status light, Initiative, Request type, Content type, chips Mine / Overdue / Show done, "Clear filters"; sort List columns by clicking headers; top bar "Brand" filter for the whole app. | Filters change the view only. The brand filter limits items, goals and requests on every page except Check-in, Inbox, Settings, Team & permissions, Activity, Brand performance. | Core | Launch (Initiative filter shown only when initiative values exist, Q37) |

**F30 (SPEC:60)**
> | F30 | List views (Work plan, Projects) | Tick rows, "Bulk edit…" (status, priority, owner, due or remove due, work type, brand, goal) with a preview line, "Mark done", "Clear selection". | Applies to each selected item (routines skip status and due); one undo for the whole batch; new owner notified once. Same permission rules as single edits. One transaction (all or nothing). | Core | Launch |

**F7 leftovers (SPEC:37)**
> | F7 | Card "Post today's update", drawer "Post today's update", Kanban grouped by Status light, check-in grid today cell, phone G/Y/R buttons, "Same as yesterday" | Quick check-in on one item: pick a light and type a line (blocker text required for Blocked); or drag a card onto a status-light column (modal asks for the reason unless On track); ... | Same write as F6 for one item. Routines cannot be checked in. Only today can be set. Undo restores the previous light. | Core | Launch |
PROGRESS.md: `| 3-y Card and Kanban check-in | F7 | | | TODO | Slice 4 (cards and Kanban). |` and `| 3-x Undo of a check-in | F7 undo | | | BLOCKED | ...`. Brief 3 (docs/briefs/3-check-ins.md:16): "Card "Post today's update" and the Kanban grouped by Status light wait for slice 4 (no cards or Kanban yet, DEC:62)."

**Related rows**
- F58 (SPEC:88): badge "my open work" is wired "in slice 4" ("... review queue in slice 2b, my work in slice 4; Q54").
- F50 (SPEC:80): `| F50 | Everywhere | View choices (Kanban/List, Group by, scopes, sort, theme, brand filter, column card order, open initiatives) remembered. | Saved per person on the server and synced across devices (Q36); some (check-in grid days, check-in filters, menu collapsed, reminder pop-up shown today) per device only. | Nice-to-have | Launch |` — but F50 is listed in slice 8 (SPEC:111 "view preferences"). Slice 4 still owns "Kanban order in prefs" (SPEC:107). See open question 1.
- F19 (SPEC:49): "timeline drag, calendar drag, Kanban by Due date" change an existing date → reason modal (with `dates`) or "Request a new date" (without).
- F20 (SPEC:50): "Refused writes show a toast explaining who may do it."
- F48 (SPEC:78): Undo on "moves, field changes, removals, bulk edits, ... order".
- F51 (SPEC:81) "Add starter routines" is **Unassigned** — legacy Work plan header has "Starter routines" (L:2666); not in slice 4.
- F45 (SPEC:75) "today's daily routines" in the reminder pop-up: Wave 2.
- F31 (SPEC:61) Output counts "routine ticks done": slice 9 reads `routine_log`.

**Section 3 rows**
- SPEC:128 `| db.collection('data/users/' + S.me.uid).doc('prefs').onSnapshot(...) and .set({pref: S.pref, seen: S.seen || 0}) | Per-person view preferences | GET/PUT /api/me/prefs, table user_prefs (Q36). |`
- SPEC:129 `| ... (patch) | Every field change ... | Field-level PATCH routes per resource and child routes for sub-tasks, milestones, links, files, routine log. Only the sent fields change. |`
- SPEC:140 `| cl.use('downloads') ... | JSON, CSV, HTML weekly sheet, XLSX, PDF downloads | Normal browser download of a file served by the API. |`
- SPEC:143 device-only `localStorage`: "`pref`, `view`, `railmini`, `theme`, `ckdays`, `rem-<date>`, check-in filters". (Legacy `pref` is also the server-synced object; Q36 moves it to the server.)

**Section 4 (data)**
- SPEC:177 `| | cadence | 'daily' | 'weekly' | 'monthly' | 'quarterly' | cadence: 'weekly' |`; SPEC:179 `active` boolean (routine paused when false); SPEC:180 `| | log | map periodKey → {s: 'todo'|'doing'|'done'|'skip', by, at} | log: {} |`
- SPEC:245 `| data/users/<uid>/prefs | pref (object of view settings), seen | | |`
- SPEC:252 "routine period keys stay `TEXT` as written."; SPEC:253 nested maps incl. "routine log" become their own tables.
- SPEC:256 "**Undo check (Q44).** Every table whose rows can be undone has `updated_at TIMESTAMPTZ NOT NULL` ... and the child tables `subtasks`, `milestones`, `attachments`, `routine_log` and `checkin_entries`."
- SPEC:306 items `cadence TEXT CHECK IN (...)`, `active BOOLEAN`; SPEC:314 `sort_order BIGINT`.
- SPEC:322 `| routine_log | item_id INTEGER, period_key TEXT, state TEXT CHECK IN ('todo','doing','done','skip'), by INTEGER, at TIMESTAMPTZ, updated_at TIMESTAMPTZ; PK (item_id, period_key) | | log{periodKey: {s, by, at}}; updated_at for the undo check (Q44) | Launch |`
- SPEC:340 `| user_prefs | user_id INTEGER PK REFERENCES users, prefs JSONB | | data/users/<uid>/prefs.pref (Q36) | Launch |`
- SPEC:366 computed values (server, Q31): "routine "missed"", "overdue, due soon", "today's check-in state", "workload", "report sections".
- SPEC:632 "Card order inside a Kanban column is stored per person in prefs (`kord`, up to 400 ids per column), not shared. **Copied as is** (in `user_prefs`). The ids inside imported prefs must be mapped to new ids (Q22)."
- SPEC:633 "`order` on items ... members swap `order` with two writes. **Fixed by design**: the swap is one transaction (`PUT /api/items/order`)."
- SPEC:645 "bulk edit and "Same as yesterday" loop one item at a time and stop half-way on an error. Each becomes one server transaction."
- SPEC:655 "ids inside saved prefs point at the old ids ... the import maps the ids inside saved prefs."

**Section 5 (types and routes)**
- SPEC:391 `type RoutineLogEntry = { periodKey: string; s: "todo" | "doing" | "done" | "skip"; by: MemberId; at: Timestamp };` (no `updatedAt`).
- SPEC:401-420 `type Item = { ... cadence ...; when; active; start; due; ... initId: string | null; ... lastCheck; streak; ... subtasks; milestones; log: RoutineLogEntry[]; attachmentCount: number; commentCount: number; ... order: number; ... updatedAt ... }`.
- SPEC:466 Undo: "an undo is a normal PATCH/PUT/restore that also sends `expectedUpdatedAt` ... (the record, or the child row for sub-tasks, milestones, attachments, routine log and check-in entries) ... 409 `{ error: "This was changed by someone else after your change, so it cannot be undone." }` ... Bulk undo is all or nothing."
- SPEC:486 `| GET | /api/items | ?kind=&archived=&brand= | Item[] | Signed in |`
- SPEC:489 `PATCH /api/items/:id` (fields incl. owner, priority, type, brand, goalId, initId, cadence, start, due, status ...; "moving a `due` that is already set is refused with 409 for everyone and goes through `POST /api/items/:id/date-change` (F19), with the message "Due dates move by request. Open the card and request a new date." without `dates` and "Changing a set date needs a reason. Use Change date in the card." with `dates`").
- SPEC:490 `| POST | /api/items/bulk | { ids: Id[], changes: Partial<{ status, priority, owner, due, type, brand, goalId }> } | { updated: Id[] } | Rules of section 6 for every id (all or nothing) |`
- SPEC:495 `POST /api/items/:id/submit-review` `{ ask?: string }` Owner rule; `actType` must be set. SPEC:496 approve (`approve`).
- SPEC:497 `POST /api/items/:id/date-change` `{ field: "due" | "publishDate" | "milestone", milestoneId?: Id, to: Day, reason: string }` → `{ applied, item }`.
- SPEC:499 `| PUT | /api/items/:id/log/:periodKey | { s: "todo" | "doing" | "done" | "skip" } | RoutineLogEntry | Owner rule; item kind routine |`
- SPEC:505 `| PUT | /api/items/order | { a: Id, b: Id } (swap order of two items, one transaction) | Item[] | Owner rule on both |` (not the Kanban column order; that is `kord` in prefs).
- SPEC:510 `| GET | /api/members/:id/weekly-sheet.html | ?week=Day (Monday) | HTML file | Signed in (built on the server like the reports, Q13, Q43) |`
- SPEC:549-550 `| GET | /api/me/prefs | | { prefs: Record<string, unknown> } | Signed in |` / `| PUT | /api/me/prefs | { prefs: Record<string, unknown> } | same | Signed in |`
- Check-in routes from slice 3: `POST /api/checkins` (SPEC:528).

**Section 6 (permissions)**
- SPEC:579 `approve`: "... bulk "Mark done" ..."; SPEC:580 `reassign`; SPEC:581 `dates` ("clearing a set due date is a plain change"); SPEC:582 `editOthers`.
- SPEC:593 Member: "tick own routines" ... Cannot: "set status to done, dropped or revise; move a closed item; change owner or helpers; change an existing date ...".
- SPEC:568 Manager flag: ""My work" opens on Everyone".
- SPEC:598 helpers "see the item in their check-in list and "Mine"" but cannot edit (Q5).

**Relevant Qs**
- Q5 (SPEC:680-681) helpers see but cannot edit/check in: "Copy as is".
- Q9 (SPEC:692-693) "Poll every 15 seconds at launch. No push."
- Q13 (SPEC:700-701) "Keep the weekly sheet as HTML at launch."
- Q22 (SPEC:720-721) "New ids plus a `legacy_id` column." (prefs ids must be mapped, SPEC:632).
- Q25 (SPEC:726-727) "`checkins.note` ... read by the weekly sheet ... Drop it?" → "Drop `checkins.note`."
- Q31 (SPEC:740s) compute on the server (SPEC:366).
- Q36 (SPEC:750-751) "Sync view preferences per person on the server."
- Q37 (SPEC:754-755) "Store the initiative on items as a plain nullable code ... Show the Initiative filter only when initiative values exist."
- Q43 (SPEC:766-767) "Build the weekly sheet on the server, like the other reports."
- Q44 (SPEC:768-769) "Refuse an undo (409) if the record has changed since ... Child tables that support undo get `updated_at`."
- Q54 (SPEC:788-789) slice 4 adds Kanban, Checklist, filters and grouping on top of the 2a List; my-work badge in slice 4; brand font Michroma self-hosted, "there is no call to Google Fonts".
- Q55 (SPEC:790-791) goal is only "Ad hoc" until slice 6 (affects Goal group-by, Goal filter and bulk Goal).
- Q56 (SPEC:792-793) managers hidden only from the Helper picker.
- Q57 (SPEC:794-795) text limits.

---

## 3. Legacy behaviour per feature

### 3.1 Constants (L:1075-1081)
- STATUS: `todo` "Assigned", `doing` "In progress", `waiting` "Waiting / blocked", `review` "Submitted for review", `revise` "Revision required", `done` "Approved & closed", `dropped` "Dropped".
- HEALTH: `on` "On track", `risk` "At risk", `blocked` "Blocked", `late` "Late". PRIORITY: Urgent/High/Medium/Low. CADENCE: Daily/Weekly/Monthly/Quarterly. RSTATE: `todo` "To do", `doing` "In progress", `done` "Done", `skip` "Skipped".
- `pkey(cad, s)` (L:1221): weekly `'W' + monday(s)`, monthly `s.slice(0,7)`, quarterly `qOf(s)`, else the day. `pLabel` (L:1222-1227): "Week of <date>", month, quarter label, day "Mo 8". `periods` (L:1228+): daily = `workDays(n)`.
- `rState(x,k)` (L:1317) default `'todo'`; `routineOpen` (L:1318) = routine, not archived, `active !== false`; `routinePct` (L:2089) = done or skip / open routines.

### 3.2 Routine log and tick cycle (F8)
- `rlog(id, k, v)` (L:1941-1945): writes `log[k] = {s: v, by: meM(), at: Date.now()}` with history `pLabel(cadence,k) + ': ' + RSTATE label`; toast `"<title> · <short period>: <state>"` with Undo writing the old state back.
- Cycle `ACT.rcycle` (L:1947): `todo → done → skip → todo`; `doing → todo`.
- Drawer period buttons (L:1917): section titled `pLabel(cadence, current key)`, a button row of the four RSTATE labels with `aria-pressed`; `routineStrip` (L:1932-1935) shows 10 (daily) or 8 periods with cycle boxes; past `todo` = class `s-miss`; current = `cur`.
- Card tick (`cp-tick`, L:4899-4903): routine toggles current period `done ↔ todo`; task/project `moveField status done ↔ doing`.
- Checklist (`matrixView`, L:2683-2700): empty "No routines match" / "The checklist shows routines only. Clear the filters or add a routine."; panel "Routine checklist" with hint "click a box to tick it: done → skipped → to do"; legend "Done", "Skipped", "Missed", "Current period"; one grid per cadence headed "<Cadence> · <n>", periods: daily 10, weekly 8, monthly 6, quarterly 4; rows sorted by owner name; boxes before the creation period disabled (opacity .3); a box title "<period long>: <state>"; last column "Done" = % done of shown periods (green ≥80, amber ≥50, else red).
- My work "Routines this period" (L:2210): heading "Routines this period <d>/<n> done", box `rcycle` titled "Click to tick".

### 3.3 Kanban (F9 Work plan, F10 Projects)
- Toolbar (L:2668): segment `wpView` Kanban / Checklist / List; "Kanban by" select (relabelled "Group by", L:5039) with Status, Status light, Person, Work type, Cadence, Brand, Goal, Initiative, plus Priority and Due date (GBX, L:5035). Projects (L:2721-2723): Timeline / Kanban / Scorecard / List; Group by Status, Status light, Person, Work type, Brand, Goal, Priority, Due date.
- Columns (L:2672, L:2734): Status (Work plan) Assigned, In progress, Submitted for review, Revision required, Approved & closed; Status (Projects) every STATUS but Dropped; Status light Blocked, Late, At risk, On track, "No status yet"; Person "No owner" (folded) then members; Work type "No work type" (folded) then list; Brand "No brand"; Goal "No goal" (folded), "Ad hoc / business as usual", goals; Cadence "One-off tasks" then cadences; Initiative "Not linked yet" (folded) then initiatives; Priority Urgent/High/Medium/Low (missing = medium, L:5224); Due date "Past date", "This week", "Next week", "Later", "No date" (DUEC, L:5022; `dueBucket` L:5023, routines → No date).
- Column head: title, count, folded columns show "Show <n> cards" title and unfold on click (per board+groupBy, S.kunf, memory only, L:5046); empty column "Nothing here yet." (L:5065); "+ Task" / "+ Add" / "+ Project" add button per column prefilling the grouped field (L:2681, L:2736).
- Sort inside column (L:2676): overdue first, then priority, then due; then the saved `kord` order wins (L:5062).
- Drop rules (`move`, L:2677-2680, L:2736, L:5226): Status light → `boardCheckin` (F7); Initiative → patch `initId`, toast with Undo; Status → routines rlog, others `moveField`; Cadence → routines only; Priority / owner / type / brand / goal → `moveField`; Due → `moveDue` (L:5053-5063): same bucket no-op; past → toast; routine → toast; "No date" with set due → toast "Open the card to clear its due date."; set due → `dueChange` reason modal (L:3418); empty due → plain set to the bucket date (`dueFor`, L:5024: This week = Friday or today, Next week = Monday+11, Later = Monday+18).
- `moveField` (L:1583-1599): no-op if equal; member moving to done/dropped → `submitReview(x)`; toast `"<title> · <Label>: <old> → <new>"` with Undo; notifies new owner "assigned you: <title>"; review → reviewers.
- F7 Status light drop (`boardCheckin`, L:2359-2368): routine → toast "Routines are ticked in the Work plan checklist, not checked in."; "No status yet" → "Drop it on On track, At risk, Blocked or Late to check in."; On track → saves at once, toast "<title>: checked in as On track"; others → modal "Check in: <Label>", "<title> · this counts as today's check-in.", field "What is wrong, what you need and from whom" placeholder "Required for <Label>. Type @ to tag someone.", error "Add a comment for <Label>.", buttons Cancel / "Check in", Enter submits (L:2374).
- Drag (L:5084-5170): ≡ handle `.vgc-kh` `role="button" tabindex="0" aria-label="Move <title>. Drag, or use the arrow keys." title="Drag to move"`; pointer events (mouse/pen start after 5 px; touch after a 170 ms hold, cancelled if the finger moves >10 px before; vibrate 15 ms); ghost clone, drop line, auto-scroll near edges; view-only toast "View only. You cannot move cards."; keyboard ArrowUp/Down reorders inside a column, ArrowLeft/Right moves to the neighbour column; focus returns to the handle.
- Order (`kDrop`, L:5130-5139; `kord`/`setKord`, L:5048-5049): prefs key `kord`, object keyed `"<board>|<groupBy>"` → `{ <col>: ids[≤400] }`; move between columns saves the target column order then runs `move`; reorder inside a column toasts "Order saved · <title>" with Undo restoring the old order.
- Card (`cpCard` override, L:5186-5199): priority edge colour; tick button (aria "Mark done: <title>" / "Mark not done: <title>"); title; meta chips hide the grouped field (priority, status, owner): priority, status text (routine "<Cadence> · <state>"), owner or "No owner", due chip (`dd` = "8-Dec", year if not current, class late/soon ≤3 days, title "Past its date"), "☑ d/n" sub-tasks, indicators Details / Files and links / Comments counts; project "Next: <milestone> · <date>"; last check-in line with light dot and note cut at 110 chars; foot: initiative title and the "Post today's update" / "Updated today" button for open non-routine items the viewer may edit (L:5192). Older `itemCard` tags (L:1605) include "Submitted for review", "Revision required", "Blocked", `depTag` ("Waiting on N", L:3438), but the override replaces them.
- Card update box (`cpBoxHtml`, L:4887-4890): segment "Status light" with the four HEALTH buttons (default On track), textarea placeholder "What moved today? Required for At risk, Blocked and Late. Type @ to tag someone.", Cancel / "Post update"; toast "<title>: update posted" (L:4897).

### 3.4 Projects Timeline (F10, L:2774-2849)
- Header subtitle (L:2717): "Drag milestone dots on the Timeline to move dates. Click a dot to rename it or mark it done. Click an empty spot on a row to add a milestone there."
- Stats (L:2718): "Active projects", "On track", "At risk", "Blocked or late" (blocked/late light or overdue), "No check-in today" (`dueState(x) === 'late'`), "Milestone passed", "Needs review".
- Range: earliest date −10 days to the first of the month, to latest +20 days, minimum 92 days; month axis; zoom Weeks adds Monday ticks and widens columns (260 vs 96 px per month); "Today" line.
- Group (`pjGroup`): "No grouping", Person, Goal, Brand, Work type; group header rows; rows sorted by group then start/first milestone/due.
- Row: name cell (title, "<owner> · <status> · <pct>%" plus "· n undated"); bar start→due with fill = progress (title "<start> to <due> · <pct>% done"); markers start ("Start <d>. Drag to move."), milestones (done / past classes, "Drag to move, click to edit."), due diamond ("Due <d>. Drag to move."); label of the next milestone (all in week zoom); "No dates yet · set a start date" button; "+ Milestone" button.
- Drag (pointer events, L:2806-2829): 5 px threshold; start/due: unchanged → no-op; due with value → `dueChange` reason modal; else patch with history "Start: a → b" / "Due: a → b" and toast "<title> · start <d>" with Undo ("Date change undone"); milestone → patch date, history "Milestone <name>: a → b", toast "<name> moved to <d>" with Undo ("Milestone move undone").
- Click a marker → popover (L:2831-2834): start/due date + Save + "Open project"; milestone: name, date, Done, Save / Remove / Open. Remove toasts "Milestone removed" with Undo. Click empty spot → "Add a milestone · <title>" with date prefilled, placeholder "e.g. Design approved", error toast "Name the milestone." (L:2841-2847).
- Legend (L:2803): "Start to due · fill = % of milestones done", "Milestone", "Milestone done", "Date passed, not done", "Due date".
- Empty: "No projects match" / "Clear the filters to see every project."

### 3.5 Scorecard (L:2746-2772)
- DIMS: Person, Status light, Status, Work type, Brand, Goal; defaults rows `owner`, columns `health`. Empty-value rows/cols shown only when used.
- Panel "Scorecard <Rows> × <Cols> · <n> projects · click a box, row or column to see the projects"; cells count with colour scale (health colours when columns are Status light) and "<n> late"; "Total" column; click selects a cell/row/column → panel "<row> · <col>" with project rows and "Close".

### 3.6 My work (F24, L:2193-2219)
- Head: kicker "Everything on one page", title "My work" / "<name>'s work" / "Everyone's work", subtitle "Projects, one-off tasks and this period's routines, sorted by what is due first.", button "Weekly sheet" when a person is chosen.
- Toolbar "Show" select: Me / Everyone / each member (pref `mwScope`).
- Groups: Overdue (always shown, empty text "Nothing overdue."), Due today, Next 7 days, Later, No due date — open non-routine work involving the person (owner or helper). Row: title, "<Kind> · [owner] · <status> · <goal>", update text, due text, button "✓ Done" (title "Approve and close") for `approve`, else "↑ Submit" ("Submit for review") → `moveField status done` (L:2219).
- Right: "Routines this period" (see 3.2), empty "No routines."; "Done in the last 7 days" (strikethrough), empty "Nothing finished this week yet.".
- Badge (L:5014): count of open non-routine items involving me.

### 3.7 Weekly sheet (F24, `ACT.sheet`, L:3376-3395)
- Tiles: Open, Overdue, Due in 7 days, Done in 7 days, Routines done (%), Check-ins (days with a check-in of the last 5 work days).
- Sections: "Needs attention" (overdue), "Open work by goal" (goal title or "Not linked to a goal"; table Item/Kind/Status/Due; last check-in note; sub-tasks ☐ list), "Routines this period", "Done in the last 7 days" (empty "Nothing marked done this week."), "Check-in notes this week" (empty "No general notes."), "Discussion notes" (blank box), "Agreed next steps" (blank box), footer "Generated <time> from Marketing Desk".
- Title "Weekly sheet · <name> · <Monday>", `@page{size:letter}`, Google Fonts Michroma link, saved as `weekly-sheet-<name>-<monday>.html`.

### 3.8 Filters, sort, top-bar brand (F29)
- `filterBar` (L:1523-1538): Search (`placeholder="Search"`, searches title, desc, details, requester, account, owner name, work type, brand, L:1467); Person "Everyone" / "No owner" / members (matches owner or helper); Kind "Routines + one-off" / "Routines only" / "One-off tasks only"; Cadence "Any cadence"; Work type "All work types"; Brand "All brands"; Goal "All goals" / "No goal" / "Ad hoc / business as usual" / goals; Status light "Any status light" / four lights / "No check-in yet"; chips "Mine", "Overdue", "Show done"; link "Clear filters" (keeps Show done, L:1544). Work plan uses kind+cadence+health; Projects health only; Initiative select before (L:2667).
- Lists hide done work older than 14 days (Work plan) / 30 days (Projects), dropped, paused routines unless Show done (L:2661, L:2714).
- List (`listView`, L:2606-2616): click header to sort asc, again desc (pref `<key>Sort`/`<key>Dir`, arrows ↑/↓); empty row "Nothing matches these filters.". Work plan columns (L:2673): Title, Kind, Owner, Status (routine "<state> this period"), Cadence / due, Light, Work type, Brand, Goal. Projects (L:2739): Title, Owner, Status, Light, Start, Cadence / due, Next milestone, Progress, Work type, Brand, Goal.
- Top bar (`gBar`, L:3904-3909): "Brand" select "All brands" (pref `gBrand`); when set, "Showing <brand> only." or "This page shows every brand." on check-in, inbox, setup, perms, activity, brands; link "Show all brands"; changing it clears the bulk selection.

### 3.9 Bulk edit (F30, L:2609-2645, L:3689-3695)
- Bar when rows are ticked: "<n> selected", "Bulk edit…", "Mark done" (only with `approve`), "Clear selection"; header checkbox "Select all".
- Modal "Bulk edit <n items>": Status, Priority, Owner ("Remove owner"), Due (date + quick Today/Friday/Next week/End of month + "Remove due date"), Work type ("Remove work type"), Brand ("Remove brand"), Goal ("Remove goal"); each select starts "No change"; preview line "Will change: Status → Done · Owner → Asha" or "Nothing will change yet."; buttons Cancel / "Apply to <n items>"; no change → toast "Pick at least one change.".
- `bulkDenied`: "Only Priyanka or Amit can close or send back work." (done/dropped/revise without approve), "Only Priyanka or Amit can reassign work.", "Due dates move by request, one card at a time.", "Your selection includes other people's work. You can bulk edit your own work only." (admin skips all).
- Apply: routines drop status and due; history "Bulk edit: <fields>"; new owner notified once "assigned you <n items> (bulk edit)"; toast "Updated <n items>" with Undo ("Bulk edit undone").
- Mark done: non-routines only, history "Status: Done (bulk)", toast "<n items> marked done" with Undo ("Bulk undo"); without approve "Only Priyanka or Amit can close work.".

---

## 4. What the code has today
- Routes (`apps/server/src/app.ts`): GET /api/health:70, /api/dev/users:74, /api/me:80, /api/settings:87, GET /api/members:93, PATCH /api/members/:id:105, GET /api/items:143 (`ItemListQuerySchema` kind/archived/brand, `packages/shared/src/index.ts:393-397`), GET /api/items/:id:153, POST /api/items:171, PATCH /api/items/:id:182, duplicate:199, DELETE item:216, GET /api/trash:228, restore:232, submit-review:251, approve:269, send-back:287, date-change:305, date-request approve:322 / decline:340, subtasks:357/374/392, milestones:411/429, links:447, files:466, attachments:502, files download:521, GET /api/checkins:544, POST /api/checkins:554, same-as-yesterday:564, GET /api/history:574, legacy lookup:585. **Missing for slice 4:** `PUT /api/items/:id/log/:periodKey`, `POST /api/items/bulk`, `PUT /api/items/order`, `GET/PUT /api/me/prefs`, `GET /api/members/:id/weekly-sheet.html`.
- Tables (migrations 001-014): users, team_members, list_values, project_templates(+_milestones), quarters, app_settings, **user_prefs** (003:71, `user_id PK REFERENCES users`, `prefs JSONB NOT NULL DEFAULT '{}'`), record_history, items, item_helpers, notifications, comments, due_changes, date_change_requests, subtasks, milestones, attachments, item_dependencies, daily_checkins, checkin_entries. **No `routine_log` table** (next migration number 015). Trash purge (`apps/server/src/trash-purge.ts`) will need to delete `routine_log` rows once it has a foreign key (as DEC:118 did for check-ins).
- Shared `ItemSchema` (`packages/shared/src/index.ts:323-385`) has `subtasks`, `milestones`, `attachmentCount`, `lastCheck`, `streak`, `initId`, `helpers`, but **no `log`** and **no `commentCount`** (both in SPEC:417-418). No `RoutineLogEntry`, prefs or bulk schemas.
- Web (`apps/web/src`): `ItemListPage.tsx` (258 lines) is the 2a List for both Work plan and Projects: `isListed` (L:17, copies wpList/pjList hide rules), header buttons "+ Project" / "+ Task" / "+ Routine", columns Title, Kind (Work plan), Owner, Status, Start (Projects), Cadence / due, empty "Nothing matches these filters."; **no filters, no sort, no selection, no view switch**; refreshed every 15 s. No Kanban/card/timeline code. `SubtasksSection.tsx:113-156` already does pointer drag plus ArrowUp/Down reordering with no library (pattern for the Kanban handle). `CheckinForm.tsx` / `CheckinSection.tsx` hold the drawer check-in form (reuse for the card box).
- Prefs today: only `localStorage` — theme (`ThemeSwitch.tsx:13-26`, comment "F50 will save it per person on the server") and check-in grid days (`CheckinHistoryGrid.tsx:38-47`).
- Top bar brand filter: placeholder at `App.tsx:201-205` "Brand filter placeholder (F29): it lists only "All brands" and changes nothing; slice 4 wires it up."
- "Coming soon" (`App.tsx:185`): every menu page that is not perms, check-in, review, work-plan or projects (`App.tsx:12`, `SideMenu.tsx`): home, inbox, **my-work**, goals, pipeline, kpis, output, reports, setup. My work is a slice-4 page; its menu badge is still a placeholder.
- Web deps (`apps/web/package.json`): only react, react-dom, @platform/shared. Tests: `tests/e2e/items.spec.ts:67-69` notes "Kanban / Checklist / List switch ... Kanban and Checklist are slice 4."

---

## 5. Field names the work needs
| Field / name | Where | Status |
|---|---|---|
| `routine_log(item_id, period_key, state, by, at, updated_at)` PK (item_id, period_key) | SPEC:322 | named in spec section 4 |
| `RoutineLogEntry { periodKey, s, by, at }` | SPEC:391 | named in section 5 |
| `RoutineLogEntry.updatedAt` / `expectedUpdatedAt` on log PUT | SPEC:466 implies, SPEC:391/499 omit | **NOT named** |
| `Item.log: RoutineLogEntry[]` | SPEC:417 | named in section 5 (missing from shared code) |
| `Item.commentCount` (card indicator) | SPEC:418 | named in section 5 (missing from shared code) |
| `PUT /api/items/:id/log/:periodKey` body `{ s }` | SPEC:499 | named |
| `POST /api/items/bulk` `{ ids, changes: { status, priority, owner, due, type, brand, goalId } }` → `{ updated }` | SPEC:490 | named |
| Bulk undo body / old values per item | SPEC:466 "Bulk undo is all or nothing" | **NOT named** |
| Bulk "Mark done" | F30; route = bulk `changes.status: "done"` | named (via status) |
| Bulk `initId`, `cadence` | not in bulk changes | NOT named (and not needed: legacy bulk has neither) |
| `GET/PUT /api/me/prefs` `{ prefs: Record<string, unknown> }`, `user_prefs.prefs` | SPEC:549-550, SPEC:340 | named |
| prefs key `kord` (`"<board>|<groupBy>" → {col: ids[≤400]}`) | SPEC:632 names `kord` and the 400 cap; key shape from L:5048 | `kord` named in section 7; inner shape **NOT named** (legacy) |
| prefs keys `wpView`, `wpBy`, `pjView`, `pjBy`, `pjGroup`, `pjZoom`, `pjRows`, `pjCols`, `mwScope`, `wpSort`/`wpDir`, `pjSort`/`pjDir`, `gBrand`, `theme` | legacy L:1461-1462, L:2193-2732, L:3900 | **NOT named** (opaque JSONB; F50 lists them only by meaning) |
| `GET /api/members/:id/weekly-sheet.html?week=Day` | SPEC:510 | named |
| Item fields for group-by / moves: `status, health, owner, type, cadence, brand, goalId, initId, priority, due, start` | SPEC:401-405, PATCH SPEC:489 | named |
| Milestone date move: `PATCH /api/items/:id/milestones/:milestoneId` `date`; date-change `field: "milestone"` | SPEC:497 and milestone PATCH row | named |
| `GET /api/items?brand=` (top-bar brand) | SPEC:486 | named |
| `Item.updatedAt` + `expectedUpdatedAt` for move undo | SPEC:466, DEC:99 limits fields | named, but DEC:99 forbids it for owner/priority/type/brand/goalId/initId/cadence |
| Projects stats, Scorecard, Timeline range, due buckets, "missed" | computed in web (or server per SPEC:366 "routine missed") | no new fields |
| Weekly sheet "check-in notes" (`checkins.note`) | dropped Q25 | **gone**; entry notes `checkin_entries.note` exist |
| `PUT /api/items/order` `{ a, b }` | SPEC:505 | named, but no slice-4 screen uses it (Kanban order is prefs) |
| My work badge count | computed from GET /api/items (DEC:8 pattern) | no new field |

---
