# Brief: slice 8, admin (F21, F44, F46, F50)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.
No new library (CSV and JSON are built by hand). No migration is expected: `team_members` (role, color, mgr, sort_order,
full_name), `list_values`, `project_templates`, `project_template_milestones`, `quarters` and `app_settings` exist since
migration 003. If a part finds it needs one, it stops and says why (a migration makes the PR wait for the person).

## Pull requests, in order (each with its own e2e test)
1. **8-1 `feat/team-admin`** (F21): add member, edit name / full name / role / colour, move up/down, Manager flag, the
   permission matrix. Remove from team / Reactivate and email already exist (slice 1, `TeamPage.tsx`).
2. **8-2 `feat/settings-lists`** (F44): the Settings page (menu id `setup`) with its tabs, and the Lists, Quarters and
   Project templates tabs.
3. **8-3 `feat/settings-checkin-jobs`** (F44): the Check-in tab, the Reminders tab (`escDays` only, Q46) and the server job
   run times (Q16).
4. **8-4 `feat/data-backups`** (F46): the Data & backups tab: export JSON, CSVs, database counts, trash with Restore,
   DEMO list and "Move all DEMO records to the trash".
5. **8-5 `feat/view-prefs`** (F50): theme saved per person on the server; the per-device choices that are still missing.

## 1. Spec quotes
- SPEC:51 (F21) add member (first name, full name), edit name, full name, role (Member / Operations / Admin), colour;
  move up/down; remove / reactivate; tick permissions per role; tick "Manager". Members are never hard deleted. Managers are
  left out of workload, team tabs and per-person counts. Email on add is new (Q53); email rules as built in slice 1.
- SPEC:74 (F44) tabs Lists, Quarters, Project templates (name, default work type, milestones "Name | days after start", add),
  Check-in (due time India, weekdays), Reminders (at launch `escDays` only, Q46), Data & backups (export, trash, DEMO only,
  F47), For Vector (Wave 3: not built). Admin only; Operations may edit activity types; goal editors may arrange quarters.
  Ids of list values never change; hidden values stay on old records. New: server job run times (`jobs`, Q16).
- SPEC:76 (F46) "Download everything (JSON)", CSVs for items, goals, requests, check-ins, KPIs; database counts; trash list
  with "Restore"; DEMO list and "Move all DEMO records to the trash". JSON: app, schema version, export time, settings, data
  dictionary, every collection with nested maps turned into lists.
- SPEC:80 (F50) view choices remembered per person on the server (Q36); check-in grid days, check-in filters, menu collapsed,
  reminder pop-up shown today stay per device.
- SPEC:446-461 `ListName`, `ListValue`, `Template`, `JobSchedule`, `Settings` (every field name).
- SPEC:472-484 routes: `POST /api/members`, `PATCH /api/members/:id` (now also `name, fullName, role, color, mgr, order`),
  `PUT /api/settings/lists/:list/:code`, `PUT /api/settings/lists/:list/order`, `PUT /api/settings/templates/:code`,
  `PUT /api/settings/quarters/:id` (exists), `PATCH /api/settings/checkin`, `PATCH /api/settings/reminders`,
  `PUT /api/settings/perms/:permission/:role`, `PUT /api/settings/jobs/:job`.
- SPEC:544-548 `GET /api/trash` and restore (exist), `POST /api/demo/trash-all`, `GET /api/export.json`,
  `GET /api/export/:collection.csv`; SPEC:555 CSV columns.
- SPEC:575-603 permission matrix and roles; SPEC:591 admin may change team, roles, manager flag, matrix, lists, templates,
  check-in and reminder settings, job run times, DEMO; SPEC:592 Operations may edit the activity-types list.

## 2. Decisions (the main session records them in DECISIONS.md)
1. **Refusals** keep the legacy/slice-1 voice: team writes by a non-admin → 403 "Only Amit can change team members."
   (exists); permission matrix → 403 "Only Amit can change permissions."; settings (lists, templates, check-in, reminders,
   jobs) → 403 "Only Amit can change settings." (activity types: admin or role `ops`). DEMO → 403 "Only Amit can change DEMO
   labels." (exists for records). A role change that leaves no active admin with an email → 400 "The team must keep at least
   one active admin with an email." (SPEC:475).
2. **Add member** (legacy `madd` L:3098): `name` = first word of the typed first name, `fullName` = the full-name field or
   the typed text, role `member`, colour = next of the legacy palette `['#3f6b00', '#2f6f9f', '#8f5600', '#7b3fa0',
   '#b42318', '#0f766e', '#c2185b', '#475569']` by member count, `active: true`, order after the last. Optional email with the
   slice-1 email rules (409 on duplicate). Empty name → 400 "name: Give a first name.". Toast "<name> added." (legacy's
   sharing hint is Claude-specific and dropped).
3. **Edit member**: name trimmed, empty refused (legacy ignores; we answer 400 "name: Give a first name."); fullName empty →
   null; colour `#rrggbb`; role in member/ops/admin; `mgr` boolean; `order` integer. Every change writes member history
   (as email does). Move up/down = two PATCHes of `order` (legacy `mmove`). No "Unlink" button: accounts link by email (Q41).
4. **Manager flag** only stores `mgr` now. Leaving managers out of workload, team tabs and per-person counts applies where
   those screens are built (Home workload slice 9, team dashboard Wave 2). No other screen changes in this slice.
5. **Permission matrix**: one cell per PUT; admin column fixed "✓". Rows and labels from legacy `PERMS` (find it in the
   legacy file) plus the fixed rows of L:4093-4094.
6. **List value codes** for a new value: the browser makes the code as legacy `ladd` (L:3114: lowercase, non-alphanumerics
   to `_`, trimmed, max 24; on a clash append `_<count>`). The server accepts a path code of 1-40 characters
   `[A-Za-z0-9_-]` (seeded codes stay valid), creates or updates, and never renames a code. Unknown list name → 404 "No such
   list.". Name trimmed 1-200. `color` `#rrggbb`; `domain` and `area` free text up to 200 (only brands use `domain`).
   `order` PUT must list exactly the list's codes, else 400 "codes: Send every code of the list once.".
7. **Template codes**: "+ Add template" PUTs a new code `tp_<base36 time>` with name "New template", type null, milestones
   `[["Kick-off",0],["Review",7],["Done",14]]` (legacy `tadd`). `type` must be a work-type code or null. Milestone lines parse
   as legacy `tset` (L:3125): "Name | days", blank names dropped, days whole ≥ 0. Templates are never deleted (legacy has no
   delete).
8. **Check-in**: `due` "HH:MM"; `days` whole numbers 0-6, unique, sorted. Reminders: only `escDays` (1-30) at launch; other
   reminder keys in a PATCH answer 400 "Only escDays can change before Wave 2." (Q46). Jobs: `time` "HH:MM", `days` 0-6.
9. **Jobs screen**: a "Server jobs" panel at the end of the Check-in tab (legacy has none): rows "Blocker escalation",
   "Trash purge", "Notification cleanup", each a time (India) and the seven day checkboxes. Help text "Times are India time.
   The jobs run inside the server once a day."
10. **Export JSON** (`GET /api/export.json`, any linked member): `{ app: "Marketing Desk", schemaVersion: 1, exportedAt,
    exportedBy (member id), timezone: "Asia/Kolkata", settings, dictionary, collections }`. `collections` uses the legacy
    names with our contract shapes: `members` (all, inactive too), `goals`, `items`, `requests`, `comments`, `notifs` (**only
    the caller's own**: other people's inboxes are private; legacy exported everyone's), `checkins`, `updates`, `kpis` (the
    minimal table as it is), `trash` (the `GET /api/trash` entries). Deleted records are not in the collections. Nested maps
    are already lists in our contract. `dictionary`: legacy DICT text (L:3200-3212) adjusted to our field names. Download
    name `marketing-desk-<YYYY-MM-DD>.json`.
11. **CSV export** for `items`, `goals`, `requests`, `checkins` with exactly the SPEC:555 columns, RFC 4180 quoting, UTF-8,
    file `<collection>.csv`. **`kpis.csv` is BLOCKED** until slice 9 (no group, unit, target or values exist yet, Q39): the
    route answers 404 "kpis.csv comes with KPIs in slice 9." and the screen shows no kpis.csv button.
12. **Database use** counts each collection of the export (one GET of export.json when the tab opens).
13. **Backups panel** of legacy is not built (F47 dropped, Q15). **For Vector** tab is not built (Wave 3).
14. **DEMO**: list items, goals, requests with `demo = true` (not deleted); admin button "Move all DEMO records to the
    trash" with a confirm; toast "Moved <n> DEMO record(s) to the trash".
15. **Theme** (F50): pref key `theme` (`auto`/`light`/`dark`, legacy `P('theme')` L:3902) saved with the person's prefs;
    localStorage keeps a copy only to paint the first frame. Per-device items already per device stay so.
16. **Non-admins** see Settings and Team & permissions read-only (inputs disabled), as legacy `ro()`; the server refuses
    writes anyway.

## 3. Legacy references
Team L:3086-3101, perms page L:4089-4104, managers L:4556-4604. Settings tabs L:3077-3083, Lists L:3104-3115, Quarters
L:3116-3119, Templates L:3120-3126, Check-in L:3127-3131, Reminders L:3870-3880, Data L:3134-3213, DEMO L:4108-4120, theme
L:3902-3912, store L:1183.

## 4. Security checklist (`.claude/agents/backend.md`)
Every write checks the role on the server; strict Zod bodies; whole-number ids; codes validated; parameterised SQL; one
transaction per action with history for members; export only for linked members and never other people's notifications;
CSV cells starting with `=`, `+`, `-`, `@` are prefixed with `'` (formula injection). E2e: a member is refused each write.

## 5. Screens
Exact texts come from the legacy lines above; where legacy names Amit or Priyanka, keep the text as legacy (Q30).
- **8-1 Team & permissions** (existing page): header help (L:4090). Members list rows: "First name", "Full name" inputs,
  role select ("Member", "Operations", "Admin"; aria "Role"), colour input (aria "Colour"), "↑" / "↓" (aria "Move up <name>"
  / "Move down <name>"), existing email and Remove/Reactivate. Add row: "First name", "Full name (optional)", "Email
  (optional)", button "Add member". Section "Managers" (L:4596-4599) with a checkbox per active member (aria "Manager:
  <full name>"). Section "What each role can do" table with a checkbox per cell (aria "<permission label> for Operations" /
  "for Member"); toast "Permission saved".
- **8-2 Settings**: header "Settings", kicker "Admin", help (L:3079). Tabs (aria-pressed): "Lists", "Quarters", "Project
  templates", "Check-in", "Reminders", "Data & backups". Lists tab as L:3104-3111 ("<n> in use", Name input, colour, domain
  "Website", "id: <code>", "Hide"/"Use again", "Add to <list>" + "Add", toasts "<name> added", "<name> hidden", "<name> back in
  use"). Quarters tab as L:3116-3118 with code labels (DEC 2026-12-09 quarter label = code). Templates tab as L:3120-3124
  (toasts "Template saved", "Template added").
- **8-3** Check-in tab L:3127-3130 (toast "Check-in settings saved"), Reminders tab: only "Escalate a blocker to Amit after
  (days)" (toast "Reminder settings saved"), Server jobs panel (decision 9; toast "Job times saved").
- **8-4** Data & backups L:3160-3166 without Backups: "Download everything (JSON)", "items.csv", "goals.csv",
  "requests.csv", "checkins.csv"; "Trash" ("kept 30 days", rows "<title>" / "<type> · deleted <time> by <name>",
  "Restore", empty "The trash is empty."); "Database use"; DEMO panel L:4108-4120.
- **8-5** theme switch keeps its names; nothing else visible changes.
