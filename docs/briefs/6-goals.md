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
