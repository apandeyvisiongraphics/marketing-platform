# Brief: slice 9, dashboards and reports (F22, F31, F34, F36)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.
Everything is computed on the server (Q31); the web shows what the routes return. Latest migration is 018; the next is 019.
New libraries: `exceljs` 4.4.0 and `pdfmake` 0.3.16 (+ `@types/pdfmake`), only for 9-4, on branch `chore/report-libraries`
(PR #49, waits for the person). No other library.

## Pull requests, in order (each with its own e2e test)
1. **9-1 `feat/kpis`** (F34): migration 019 (the other `kpis` columns, audit and soft-delete columns, `kpi_values`), KPI
   routes, automatic KPI values, the KPIs page, "Manage KPIs", "Enter values", the Quarterly view; also unblocks
   `kpis.csv` (DEC:257), the goal drawer KPI picker (DEC:199, PROGRESS "6-x Link KPIs picker") and full KPIs in the JSON
   export. Has a migration, so its PR waits for the person.
2. **9-2 `feat/output`** (F31): `GET /api/output` and the Output dashboard page with drill-down. The drawer Output
   section, the activity-type requirement and the approved-work lock already exist (ItemDrawer.tsx, items.ts).
3. **9-3 `feat/home-dashboard`** (F22): `GET /api/dashboard/home` and the Home panels around the existing Key updates
   panel.
4. **9-4 `feat/reports`** (F36): `GET /api/reports/:period`, `.xlsx`, `.pdf` and the Reports page. Built after 9-1 and 9-2
   (it reuses the Output computation and the KPI values), on top of `chore/report-libraries`.

## 1. Spec quotes
- SPEC:52 F22, SPEC:61 F31, SPEC:64 F34, SPEC:66 F36 (read the full rows). Out of scope: Marketing brief and KPI insight
  (AI, Wave 3, F53), Today's reminders panel (F45, Wave 2), content and SEO sections of KPIs (F35, Wave 2), leads and
  website health report sections (Q38: shown as "not available yet").
- SPEC:332 `kpis` columns, SPEC:333 `kpi_values`, SPEC:255 audit columns and soft delete apply to `kpis`, SPEC:296
  `goal_kpis`, SPEC:311-312 items `activity_type`, `quantity`, `approved_at`, `done_at`.
- SPEC:366 the server computes needs-attention, workload, automatic KPI values, Output counts, report sections, approval
  rate (`approved` vs `sent_back` history actions), request turnaround (`created_at` to the `converted` action); a period
  that contains `unparsed` imported history shows "no data" (`null`) for approval rate and turnaround (Q42).
- Types SPEC:444-448 `Kpi`, `KpiValue` (every field name; use them exactly).
- Routes SPEC:534-543: `GET/POST /api/kpis`, `PATCH /api/kpis/:id`, `GET /api/kpi-values?from&to`,
  `PUT /api/kpi-values/:kpiId/:month`, `GET /api/dashboard/home`, `GET /api/output?from&to&by`,
  `GET /api/reports/:period?date`, `GET /api/reports/:period.xlsx|.pdf?date`, `GET /api/history`. SPEC:548, 558 kpis CSV
  columns `kpi, group, month, value, target, unit`.
- Permissions SPEC:579 (`approve` changes type or quantity after approval: exists), SPEC:585 (`numbers` enters KPI values),
  SPEC:591-597 (KPI definitions admin only; KPI writes admin only). Home, Output, Reports: any signed-in, linked member.
- Q12, Q23, Q27 (`suggested` dropped, `freq` kept), Q31, Q38, Q39, Q42.

## 2. Decisions (the main session's, written to DECISIONS.md)
1. **Refusals**: KPI definitions by a non-admin → 403 "Only Amit can change KPI definitions." (L:3638). KPI values without
   `numbers` → 403 "Your role cannot enter numbers. Ask Priyanka or Amit." (L:3632). PUT on an automatic KPI → 400
   "This KPI is calculated from Marketing Desk.". Unknown or archived KPI on PUT value → 404 "No such KPI.".
2. **KPI form rules** (L:3059-3071): name required ("name: Name the KPI."); level `brand` needs `brand` ("brand: Choose the
   brand for a brand-level KPI."), level `employee` needs `member` ("member: Choose the person for an employee-level
   KPI."); group one of KGROUPS (L:2995); `brand` a brands list code, `member` an active member; `target` a number or null;
   `dir` up/down. `auto`, `freq` ("monthly"), `demo` are not set by POST (SPEC:535). New KPIs go last in `order`. History
   "created" / per-field changes on `record_history` with `record_type` 'kpis'. No DELETE route (archive instead).
3. **KPI status colour** copies legacy kStatus (L:2976): up: v ≥ t ok, v ≥ 0.8t risk, else off; down: v ≤ t ok,
   v ≤ 1.2t risk, else off. No target → no colour.
4. **Automatic KPIs** copy legacy autoKpi L:2977-2986 (ontime, turnaround, checkin, routines, published, requests) but read
   structured history (Q23): turnaround uses the `converted` action; months with `unparsed` imported history for the
   records involved → `v: null`. Archived and DEMO records are left out. Returned by `GET /api/kpi-values` with
   `auto: true`, `by: null`, `at: null`.
5. **Quarterly view** copies legacy kSum/qTarget (L:3940-3963): summed when unit `#`/`$`, not auto and the name does not
   match /\bper\b|cpl|cpc|cpa|cpm|rate|average|avg|score|share|roas|ratio/i, and for auto `published`/`requests`;
   otherwise the average of the months entered. Quarter target = monthly × 3 when summed. Computed in the web from
   `GET /api/kpi-values` (no new route).
6. **Values**: `PUT /api/kpi-values/:kpiId/:month` `{ v: number | null }`; `null` clears the month (row deleted);
   upsert with `INSERT … ON CONFLICT DO UPDATE` (SPEC:628); `month` "YYYY-MM"; `v` finite, |v| ≤ 1e12.
7. **Output counting** copies legacy outEvents/outPeople (L:4345-4369): approved non-routine work by
   `approvedAt ?? doneAt` in the period and routine ticks done whose period date is in the period, each times its
   quantity; archived and DEMO excluded; deleted excluded. On time = work with a due date finished (that date) by it.
   Approval rate per person = `approved` vs `sent_back` actions in the period on items the person owns, leaving out an
   `approved` action that a later `approval_undone` took back (DEC:98); `null` when there are none or the period has
   `unparsed` history (Q42). `by=brand` keys are brand codes or "none"; `by=person` keys are member ids or "none".
8. **Output area grouping, totals, "Show every activity type" and drill-down** are built in the web: areas from the
   activity types list (`area`), drill-down rows from `GET /api/items` (and the routine log route) with the same rules,
   because the spec route returns counts only (DEC:8 pattern). "Set activity type…" in the drill-down uses
   `PATCH /api/items/:id` `{ actType }` (existing rules).
9. **Brand filter**: the spec routes have no brand query, so Home, Output (except By brand), KPIs and Reports do not apply
   the app-wide brand choice (legacy `withBrand`). Write it as a difference in each PR.
10. **Home stats** copy legacy (L:2088-2105, L:2291): open = not archived, not done or dropped; routines done % = share of
    open routines whose current period is done or skipped (`null` when none); checked in today counts items that need a
    daily check-in and were checked today (legacy counts items), returned with its total
    (frontend shows "n/total"; total comes from the same rules; if the route shape has no total, the web computes it
    from `GET /api/items` like DEC:8 — do not add a field). Needs attention = legacy L:2126-2141 order (blocked, late,
    at risk, overdue, passed milestone), `Id[]` of items. Milestones next 14 days = open projects' undone milestones from
    today to today+14 (India). Workload = per active member except managers (`mgr`, DEC:252): open items owned or helped
    on, overdue among them.
11. **Home panels that use other routes**: Goals this quarter from `GET /api/goals` (current quarter, not archived);
    Recent activity from `GET /api/history` widened to `type` items|goals|requests (the spec query names `type`), newest
    14; comments are not mixed in (no route lists recent comments across records) — a difference.
12. **Home header** copies legacy L:2095-2106: kicker "<long day> · India time", title "Marketing Desk", greeting line
    with the check-in due text, buttons "+ Request", "+ Task", "+ Project" opening the existing create modals.
13. **Reports** copy legacy rPeriod/reportData/RSECT (L:3561-3589, L:4002-4011, L:4478-4510), with legacy titles
    ("Sales requests by salesperson", "Decisions needed from Amit"). Default date: week = this week's Monday, or the
    previous week on a Monday; month = this month, or the previous month on the 1st; year = this year (India).
    Monthly adds "KPIs" (company, brand, employee, status "On target"/"Close"/"Off target"/"—"), "Leads & engagement"
    and "Website health" with `available: false`. Summary tiles and the content pipeline are sections too
    (`id` "summary", "pipeline"), so Excel and PDF use the same data.
14. **Excel**: a "Summary" sheet (title, period, summary and pipeline) then one sheet per section, names cut to 31
    characters, header row bold, autofilter. **PDF**: landscape Letter, legacy look (L:3603-3615): black top bar,
    "VISION GRAPHICS · MARKETING DESK" in green, title "<Weekly|Monthly|Yearly> report · <label>", tiles, one table per
    section (black header, alternating rows), "Nothing in this period." for empty ones, footer
    "Marketing Desk · <label> · page i of n". File names `Marketing-Desk-<week-YYYY-MM-DD | YYYY-MM | year-YYYY>.xlsx|.pdf`.
    Font: pdfmake's standard Helvetica (Michroma is not embedded at launch) — a difference.
15. **kpis.csv** (9-1): columns `kpi, group, month, value, target, unit`, one row per KPI per month with a manual or
    automatic value; same quoting and formula guard as the other CSVs; the Data & backups tab shows the "kpis.csv" button.
16. **JSON export** `kpis` becomes the full `Kpi` list plus `kpiValues` is NOT added (no spec key); keep the collection
    names; update the dictionary entry for kpis.

## 3. Legacy references
Home L:2088-2166 (stat helper L:1516). Output drawer L:4222-4340 (exists), counting L:4344-4407, dashboard L:4409-4477.
KPIs L:2965-3077, L:3940-3974, fmtN L:1241, KGROUPS L:2995. Reports L:3560-3620, L:3983-4011, L:4478-4510.

## 4. Contract
- `KpiSchema`, `KpiCreateSchema` (`Omit<Kpi, "id"|"order"|"auto"|"freq"|"demo">`, strict), `KpiUpdateSchema`
  (`Partial<Omit<Kpi,"id">>`, strict; `auto`, `freq`, `demo` refused with 400 if sent: only fields an admin may edit),
  `KpiValueSchema`, `KpiValueUpdateSchema` `{ v: number | null }`, `MonthSchema` "YYYY-MM".
- `GET /api/kpi-values?from=Month&to=Month` (both required, to ≥ from, at most 36 months; else 400).
- `HomeDashboardSchema`, `OutputSchema` (query `from`, `to` Day, `to` ≥ `from`, at most 366 days; `by` person|brand),
  `ReportSchema` with exactly the SPEC:539-541 shapes. `period` week|month|year else 404 "No such report.".
- Downloads follow the existing download headers (Data & backups).

## 5. Screen (names must match; say in the report if one differs)
- **9-1 KPIs** (menu "KPIs", section Measure): kicker "Monthly marketing scorecard", title "KPIs", legacy subtitle
  (L:2999). Buttons "Manage KPIs" (admin), "Enter values" / "Done entering" (`numbers`). Toolbar buttons (aria-pressed)
  "Monthly", "Quarterly"; "All levels", "Company", "Brand", "Employee"; "◀" (name "Previous month"), "▶" ("Next month"),
  "This month". Edit tag "Entering values for <Month>. Changes save as you type." Empty "No KPIs defined yet" with
  "Add KPIs with Manage KPIs." (admin) or "Ask Amit to set up the KPI list.". Headline tiles; one table per group with
  columns "KPI", "Target", six month headers, "Trend"; "Team delivery" note "calculated from Marketing Desk". Value
  inputs named "<KPI name> for <Month>"; toast "Saved <name> for <Mon>". Dialog "Manage KPIs" (help text L:3055,
  "Close", "+ Add KPI", one button per KPI); form dialog "New KPI" / "Edit KPI" with labels "Name", "Group", "Unit"
  (Count, Dollars, Percent, Score (1 decimal), Multiple (x), Days), "Level", "Brand (brand level)", "Person (employee
  level)", "Target (monthly)", "Better when" (Higher, Lower), "Source", "Headline tile", "Archived" (edit only), buttons
  "Save", "Cancel"; toast "KPI saved". Quarterly note L:3960. Goal drawer: section "Linked KPIs", empty "No KPI linked.
  Link the KPI records that show whether this goal is being met.", select "+ Link a KPI…", remove button "Unlink <name>".
- **9-2 Output** (menu "Output dashboard"): kicker "Measure", title "Output dashboard", legacy subtitle (L:4430). Stats
  "Activities", "Approved work items", "Routine ticks", "On time", "Approval rate", "Approved, no activity type".
  Buttons (aria-pressed) "Month", "Quarter", "Year", "Custom"; "Previous period", "Next period", "This <month|quarter|year>";
  date inputs "From", "To"; "By person", "By brand", select "Person" ("Everyone"); chip "Show every activity type".
  Panels "People · <label>" (columns Person, Activities, Approved work items, Routine ticks, On time, Approval rate; "no
  data" for null) and "Output by activity type · <person|brand>" (area headers, "<Area> total", "No activity type",
  "All activities"); empty "No approved work or ticked routines in <label>." Legacy notes L:4446, L:4456. Drill-down
  dialog "<type> · <column>", "N entries · M activities", rows "approved <date>" / "routine ticked · <period>",
  "Close", select "Set activity type…", toast "<title> · <type>", empty "Nothing here.".
- **9-3 Home**: header per decision 12; stat buttons "Active projects", "Open tasks", "Due in 7 days", "Overdue",
  "Routines done", "New requests", "Needs review", "Checked in today" (each opens its page/filter as L:2103-2105).
  Panels "Key updates" (exists), "Needs attention" (empty "Nothing blocked, late, at risk or overdue.", "See all N"),
  "Milestones in the next 14 days" (empty "No milestones due in the next two weeks."), "Goals · <quarter>" with "All
  goals" (empty "No goals for <quarter> yet."), "Team workload" (rows "N open (M late) · K routines"), "Recent activity"
  (empty "Changes and comments show up here.").
- **9-4 Reports** (menu "Reports"): kicker "Measure", title "Reports", legacy subtitle (L:4490). Buttons "Download Excel",
  "Download PDF"; "Weekly", "Monthly", "Yearly" (aria-pressed); "Previous period", "Next period". Tiles "Completed",
  "Pending", "Overdue", "In review", "Revision required", "Content published", "Routines done", "Due dates moved";
  panel "Content pipeline"; one panel per section, empty "Nothing in this period.", unavailable "Not available yet.",
  null cells "no data". Toasts "Excel export failed: <error>", "PDF export failed: <error>".
- Every number page polls nothing new; it loads on open and on period change.

## 6. Security checklist
- Ids from input (kpiId, item ids): positive 32-bit; month/day strings strictly validated; arrays and text limited.
- KPI writes admin only, values `numbers`, both checked on the server in the same transaction as the write.
- Removed rows: deleted items, goals, requests and KPIs never counted or listed.
- Migration 019: only adds columns (nullable or with defaults) and the new table; no data changed; `legacy_id` stays unique.
- Downloads (9-1 kpis.csv, 9-4 xlsx/pdf): attachment, safe content type, nosniff, CSP sandbox, private no-store.
- Report and dashboard routes: only data a signed-in member may already read (no other person's notifications etc.).
