# Brief: slice 6, goals (F15, F16)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.
No new library. The board reuses the slice 4/5 Kanban pieces (`KanbanBoard.tsx` takes any card with an id since 5-3).

## Pull requests, in order (each with its own e2e test)
1. **6-1 `feat/goals-core`**: migration 017 (the only migration of the slice): `goals` (SPEC:292-294), minimal `kpis` (`id`,
   `legacy_id`, `name`, `archived`, `sort_order`; Q39, SPEC:332), `goal_kpis` (SPEC:296), foreign keys `items.goal_id → goals(id)` and
   `requests.goal_id → goals(id)` (Q55, DEC 2026-12-09). Routes `GET/POST/PATCH/DELETE /api/goals` (SPEC:511-514),
   `PUT /api/settings/quarters/:id` (SPEC:480). Items and requests now accept a real goal id wherever they accepted only `"_adhoc"`
   (POST/PATCH items, bulk, POST/PATCH requests, convert). Server tests. No screen except what keeps compiling.
2. **6-2 `feat/goals-board`**: Goals page (menu id `goals` exists): header, "+ Goal" modal, board by Quarter / Owner / Status,
   drag a goal, quarter column menu, "+ Add <next quarter>", filters, "Show hidden and archived quarters", goal cards.
3. **6-3 `feat/goal-drawer`**: goal drawer (F16): status, quarter, owner, brand, strategy, what success looks like, measure, progress,
   linked work, "+ Project / + Routine / + One-off task" for this goal, "Link existing work…", ⋯ menu, history, `#goal-<id>` links.
4. **6-4 `feat/goal-pickers`**: real goals in every goal picker and grouping on the item and request screens (create item modal,
   item drawer, request modal and drawer, convert modal, filter bar Goal, Kanban "Goal" columns, bulk goal, weekly sheet grouping).

6-1 has a migration, so it waits for a person; 6-2 is stacked on it. Per the autopilot skill, stop after two waiting.

## 1. Spec quotes
- SPEC:45 (F15) board by quarter (or Owner / Status); "+ Goal" (title, quarter, owner); drag to another quarter; column menu: hide,
  archive quarter, move left/right; "+ Add <next quarter>"; filters; "Show hidden and archived quarters". Saved
  `{title, quarter, owner, gstatus: 'not', brand: '', desc: '', metric: {}, order}`. Quarter list lives in settings.
- SPEC:46 (F16) drawer fields listed above; progress = metric progress (base → target, direction aware) when target and current are set,
  else the average progress of linked non-routine work. Strategy is a plain code (Q49).
- SPEC:286 `quarters` table (exists since migration 003). SPEC:292-296 goals and goal_kpis columns, CHECKs (copy exactly).
- SPEC:424-428 `GoalMetric` and `Goal` types (every field name). `Goal.kpiIds`, `commentCount` (count of `comments` rows for goals).
- SPEC:480 `PUT /api/settings/quarters/:id` `{ hidden?, archived?, order? }` (creates if missing) → quarter; Admin or `goals`.
- SPEC:511-514 goal routes. SPEC:513 PATCH: only the sent metric fields change; `demo` admin only.
- SPEC:583 permission `goals`: create, edit, delete goals; arrange quarter columns (ops yes, member no).
- SPEC:366 goal progress is a calculated value.

## 2. Decisions (recorded in DECISIONS.md by the main session)
1. **Goal progress**: the `Goal` type names no progress field, so the browser computes it, as legacy `goalProgress` (L:1337-1346):
   metric progress clamped 0-100 when `target` and `current` are set (base defaults to 0; `dir: 'down'` reversed); else the average
   of linked non-routine, not-dropped work, done counting 100 and no progress 0; no linked work → no progress ("—").
2. **KPI picker**: `goal_kpis` is built and PATCH accepts `kpiIds` (each must be an existing, not-archived KPI, else 400). The "Link a
   KPI" picker and the "Linked KPIs" section (L:3963-3971) are **BLOCKED**: `GET /api/kpis` must return the full `Kpi` (SPEC:444-447)
   and the minimal table has none of those columns until slice 9 (Q39). Nothing can create a KPI before slice 9 either.
3. **Delete goal**: soft delete (`deleted_at`, `deleted_by`, SPEC:255); items and requests keep their `goal_id` and show the goal as
   missing; the trash list is slice 8. Same confirm text as items (DEC on delete).
4. **Goal on items/requests**: a real goal id must be a not-deleted goal (400 "goalId: No goal has this id."). Archived goals are
   still accepted (legacy pickers hide them; the server does not refuse an old link).
5. **Quarter label** shows the code as it is, e.g. "2026-Q1", in every screen (the person's answer to Q48, SPEC:777; it overrides
   legacy `qLabel` "Q1 2026", L:1210). Legacy texts that embed the label use the code: "2026-Q1 hidden", "+ Add 2026-Q2", "Goal · 2026-Q1".
6. **Order of quarters** = `sort_order` (PUT `order`), then id. "Move left/right" swaps `order` with the neighbour in two PUTs inside
   one browser action, refused as a whole if either fails (the spec has one-quarter PUTs only).
7. **"+ Add <next quarter>"**: the quarter after the highest id (`qNext` L:1211), created with PUT, `order` after the last.
8. **Goal board order** inside a column: `order` (legacy `sort: order`); moving inside a column is not saved (no order route for goals).
9. **Permissions**: writes need `goals`; message "Your role can view goals but not change them. Ask Priyanka or Amit." (L:3659).
   Quarters: admin or `goals`, same message. DEMO: admin only, "Only Amit can change DEMO labels.".
10. **Errors**: 404 "Goal not found.", 400 "The goal id must be a whole number." (members/requests style). Title 1-200, desc 20,000,
    metric name 200, numbers finite. Unknown quarter → 400 "quarter: This quarter is not in the list."; unknown brand list code 400.

## 3. Legacy references
- Board L:2573-2606 (head text, toolbar, filters, columns, "Other quarters" column for goals whose quarter is not shown, empty state,
  column menu, toasts "<Qn yyyy> hidden/shown/archived/restored/moved", "+ Add …", "<Qn yyyy> added").
- Grouping by Owner / Status L:5247-5262 ("Group by" select, `glBy`, "No owner" folded, statuses from GSTATUS L:1079).
- New goal modal L:2027-2031 ("New goal", "Goal", "Quarter", "Owner", "Create and open"; empty → "Name the goal first.").
- Goal card L:2565-2572 and lean card L:4737 / L:5199-5204.
- Drawer L:1959-1974 (kicker "Goal · <Qn yyyy>[ · Archived]", sections Status, fields, "What success looks like", "Measure" with
  Metric / Unit (Count, Dollars, Percent, Score) / Better when (Higher, Lower) / Starting value / Target / Current, Progress bar and its
  three help texts, "Linked work" list and empty text, "+ Project", "+ Routine", "+ One-off task", select "Link existing work…").
- `CHG.linkgoal` L:1975: links an item with history "Linked to goal: <title>".

## 4. Prefs keys (opaque, legacy names)
`glBy` (`quarter` default), `gShowHidden` (false).

## 5. Security checklist (`.claude/agents/backend.md`)
Server-side `goals` permission on every goal and quarter write; strict Zod bodies; whole-number ids; parameterised SQL; one transaction
per action with structured history (`record_type = 'goals'`); no data leaks in 404s; e2e covers a member (no `goals`) being refused.

## 6. Screen for 6-2 (goals board, F15)
Legacy L:2573-2606, L:5247-5262, L:2027-2031, L:4737. Quarter label = code (decision 5).
- Page header: title "Marketing goals by quarter", kicker "Goals", help "Drag a goal to move it to another quarter. Open a goal to see
  the projects, routines and tasks behind it."; chip button "Show hidden and archived quarters (<n>)" (only when n > 0; aria-pressed;
  pref `gShowHidden`); primary button "+ Goal" (shown to everyone; the server decides and a refusal shows its message as a toast, as items do).
- Toolbar: select "Group by" (Quarter, Owner, Status; pref `glBy`), search "Search goals" (title + desc), select "Owner" ("Every owner"),
  select Brand ("All brands"), select Status ("Any status" + GSTATUS labels), chip "Show archived goals", link "Clear filters" when any
  filter is on. The top-bar Brand filter also filters goals (legacy `withBrand`).
- Columns by Quarter: visible quarters (not hidden, not archived; all when showing hidden) in quarter order (decision 6); label
  "<code>", " · archived" / " · hidden" suffix; a first column "Other quarters" when a shown goal's quarter is not a shown column (drop
  there is ignored). Each quarter column has a "+ Goal" add button (opens the modal with that quarter) and a column menu "Column menu
  for <code>" with "Hide column"/"Show column", "Archive quarter (finished)"/"Restore column", "Move left", "Move right". Toasts
  "<code> hidden" / "shown" / "archived" / "restored" / "moved", each with Undo (PUT back the old values). After the last column a button
  "+ Add <next code>" → toast "<next code> added".
- By Owner: "No owner" column (folded) + active members; by Status: the five GSTATUS columns. Dragging saves owner / gstatus.
  Dropping in Quarter view saves quarter; toast "Quarter: <code>" style as items' moveField ("<Field>: <value>") with Undo.
- Column empty text: "No goals in this quarter" (quarter view), "Nothing here yet." (owner/status).
- Empty page (no goals at all): heading "No goals yet", text "Add the marketing team's goals for each quarter. Then open a goal to add
  the projects and routines that deliver it.", button "+ Add the first goal".
- Card (lean, L:4737): title; when metric target set: "<metric name or Target>" and "<current> / <target>" with unit format as items'
  number format; progress bar (decision 1); owner avatar; "<status label>[ · <n>%]". Clicking a card opens the goal (6-3 drawer; in 6-2
  it sets `#goal-<id>` only if the drawer exists, else nothing).
- Modal "New goal": fields "Goal" (placeholder "e.g. Raise qualified leads to 2,500 in 6 months"), "Quarter" (not archived quarters,
  default the clicked column or the first visible quarter), "Owner" (default the signed-in member); buttons "Cancel", "Create and open".
  Empty title → "Name the goal first." in the modal, no request.
- Permission: a member without `goals` sees everything; writes answer 403 and show the server message as a toast.

## 7. Part 6-3 (goal drawer, F16)
Legacy: drawer L:1959-1975, head L:1772-1776, ⋯ menu L:1777-1786 (`ACT.dmore`, `copylink`, `archive`, `del`), deep link L:1629-1636,
L:1745, KPI section L:3963-3971 (BLOCKED, decision 2), "Create and open" L:2034 (opens the new goal).
Server (backend): `GET /api/history?type=goals` (SPEC:543 names `type=`; today only `items` is accepted) returns goal history entries
with `ref`; the drawer shows the entries whose `ref.id` is the goal (same text style as items' history). No other new route.
Screen (frontend), same drawer frame and patterns as `RequestDrawer.tsx` / `ItemDrawer.tsx`:
- Opens from a goal card click (the card title becomes the open control: a button named by the goal title), from "Create and open"
  after creating, and from the address `#goal-<id>` (legacy hash; the item/request drawers already use `#item-`/`#request-`).
- Head: kicker "Goal · <code or No quarter>[ · Archived]", "Saves as you go", "More actions" (⋯), "Close"; title field "Title".
- ⋯ menu: "Copy link" (toast "Link copied"), "Archive"/"Restore from archive" (toast "Archived <title>"/"Restored <title>" with Undo),
  "Delete (30-day trash)" → confirm "Delete this?" / "It goes to the trash for 30 days. You can restore it from Settings → Data & backups." /
  "Delete" (DELETE /api/goals/:id; same confirm modal as items).
- Section "Status": five buttons with GSTATUS labels (pressed state on the current one).
- Fields: "Quarter" (quarters, archived ones marked " (archived)"; a goal quarter not in the list still shown), "Owner", "Brand"
  ("All brands" = none), "Strategy": BLOCKED as a picker (strategies come with the Plan, slice 10; Q49 plain code) — show nothing.
- "What success looks like" textarea (placeholder "Describe the goal and how we will know it is achieved.") → `desc`.
- Section "Measure": "Metric" (placeholder "e.g. Qualified leads"), "Unit" (Count, Dollars, Percent, Score), "Better when" (Higher,
  Lower), "Starting value", "Target", "Current" (number inputs; empty = null); each saves only its own `metric.<field>`. Progress bar
  "Progress" with "<n>%" or "—", and the help text, exactly one of: "Progress from the metric (starting value to target)." /
  "Progress from linked projects and tasks until a current value is entered for the metric." / "Progress from linked projects and
  tasks. Add a target to measure it instead."
- Section "Linked work <n>": rows of not-archived items with this goalId (legacy `goalWork` L:1336): title, "<Kind> · <owner name>
  · <status or cadence>", right side progress % or "Due <date>" or routine state; clicking a row opens that item's drawer (`#item-<id>`).
  Empty: "Nothing linked yet. Every project, routine and task should tie to a goal." Buttons "+ Project", "+ Routine", "+ One-off task"
  open the existing create item modal with that kind and this goal picked. Select "Link existing work…": open (or routine) not archived
  items whose goal is not this one, sorted by title, "<title> (<Kind>)"; choosing one PATCHes the item's goalId; toast "Linked to goal:
  <title>".
- "History" section: entries as above, newest first.
- No "Check coverage" (AI, later wave), no Discussion (slice 7), no Linked KPIs (decision 2).
- Every save: PATCH /api/goals/:id with only that field; refused → server message toast and the field goes back.

## 8. Part 6-4 (real goals in every goal picker and grouping)
Legacy: `goalOpts` L:1995 (options: "No goal" / "Ad hoc / business as usual" / not-archived goals sorted by `order`, each
"<title> · <quarter code>" — decision 5: code, not qLabel), `goalOptsReq` L:3761 (first option "Choose a goal (required)"), weekly
sheet grouping L:3385 (group open items by goal title; unknown goal "Not linked to a goal"). A goal that is archived, deleted or not
loaded but still set on a record stays shown as its title (or "Goal <id>" if unknown) so a select never loses the current value.
Server (backend): `apps/server/src/weekly-sheet.ts:158-162` groups by goal title as legacy L:3385 (goals loaded from the goals table,
deleted ones count as unknown → "Not linked to a goal"; "_adhoc" → group "Ad hoc / business as usual" (legacy's lookup finds no goal for
"_adhoc" and files it under "Not linked to a goal": a small bug, see DECISIONS). Groups in the order the open items first name them, as
legacy. Server test.
Screen (frontend), replacing every "_adhoc only" place found by `grep -n "adHocGoalLabel\|_adhoc" apps/web/src`:
- Pickers with real goals (goalOpts order and labels): CreateItemModal "Goal", ItemDrawer "Goal" (drop "Goal <id>"), CreateRequestModal
  goal, RequestDrawer goal (save the real id; null for no goal), ConvertRequestModal goal (default the request's goal), BulkEditModal goal
  (sends the chosen id; its summary "Goal → <title>"), FilterBar "Goal" filter options (items) and the Pipeline goal filter.
- Groupings with one column/group per goal: item Kanban "Goal" (No goal folded, Ad hoc, then each not-archived goal by order; a drop
  saves goalId; drop on No goal stays refused as today), ProjectScorecard and ProjectTimeline goal groups, ItemListTable goal column
  (title, sortable), MyWorkRow detail (goal title).
- Kanban "+" in a goal column pre-fills that goal (KanbanView prefill exists).
- No new route: goals come from `GET /api/goals` (load once per page like members/settings).
