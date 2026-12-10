# SPEC: Marketing Desk

Source artifact: `legacy/marketing-desk.html` (one file, about 5,400 lines; app code runs from line 1067 to 5413).
The page was grown in layers: later blocks (headed "Upgrade Nov 2026", "Update 12 Nov 2026", "Priyanka test", "Update 18 Nov", "Update 25 Nov", "1-Dec-2026", "vg-consistency-v2 05-Dec-2026") replace earlier functions by reassigning them. This spec describes the **final, layered behaviour**, which is what users see today.

**General rule (decided):** copy the old behaviour as it is for parity, except where it is a bug or a security risk; those are fixed and marked "Fixed by design" in section 7. Decisions on every open question are recorded in section 8.

## 1. Purpose and users

Marketing Desk is the work tracker of an in-house marketing team (one company with 11 brands; a small team in India, managed from the US). It holds:

- **Goals** per quarter, a **Plan** (strategies, initiatives) above them.
- **Work items** of three kinds: routines (repeat daily / weekly / monthly / quarterly), one-off tasks, and projects (with milestones).
- A **Pipeline** of work requests from sales, converted into work.
- A **daily check-in** (status light per open task or project, due 18:00 India time, Monday to Friday).
- A **review/approval** flow (members submit, Operations or Admin approve).
- **Measures**: KPIs, content targets, SEO by site, website health, leads and engagement, an Output dashboard, reports with Excel and PDF download.

Users: team members (role `member`), one Operations person (role `ops`), the Admin (role `admin`), and a Manager (an `admin` with the manager flag, who owns no work). In the artifact the Claude account that owns the artifact is treated as admin. On our platform this becomes a first admin seeded from `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` in `.env` at deploy time (Q4: mechanism decided; the real person is OPEN).

The "team day" is the calendar day in `Asia/Kolkata` (`TZ_TEAM`). All `YYYY-MM-DD` dates and "today" are computed in that time zone. A second clock shows `America/Detroit`.

## 2. Features

Ordered most important first. "Core or nice-to-have" was the analyst's proposal; the person's wave decision is in the Wave column (see Open questions Q6).

Wave values: **Launch**, **Wave 2**, **Wave 3**, **Dropped from UI**, **Unassigned: needs decision**. Where a Launch feature contains a part that belongs to a later wave, the part is named in brackets in the Wave cell.

| ID | Screen | User action (how it is triggered in the legacy page) | Expected result | Core or nice-to-have | Wave |
|----|--------|-------------|-----------------|----------------------|------|
| F1 | Home, Daily check-in | Link your account to a team member: click "I am <name>" on Home ("Which team member are you?"), or a name chip in "Link your name once" on Daily check-in, or "Change". Also automatic: an unlinked member whose name matches the signed-in account name is linked; the artifact owner is auto-linked to the first unlinked admin. | The person's account is tied to one member record; all their changes, check-ins, @mentions and "Mine" filters use that member id. Until linked, writes are refused ("Pick your name first"). On our platform: "pick your name" is gone; accounts link only by email (Q41, Q50). A signed-in user with no matching team member sees "No team member is linked to this email" and cannot write. | Core | Launch |
| F2 | Home, Work plan, Projects, Goal drawer, Plan, Calendar, board "+ Task" column buttons | Create a work item: "+ Task", "+ Project", "+ Routine", "+ One-off task", "+ Content piece", column "+" buttons. A modal asks kind (switchable), title, owner, goal (required, or "Ad hoc / business as usual"), work type, brand, activity type (required) and quantity; plus cadence and "when" (routine), due, content type, publish date (task), template, start, due (project). "Create and open". | Item is saved with `status: 'todo'`, `priority: 'medium'`, `source: 'manual'`; a project with a template gets its milestones (dated from start) and a due date from the last milestone offset; owner is notified if not you; the drawer opens. | Core | Launch |
| F3 | Item drawer (right side) | Click any card or row to open the drawer; edit title, owner, priority, due, start/when, work type, brand, goal, initiative, estimate (hours), active/paused (routine), details, deliverables, helpers, content fields, published link, published on. Each field saves on change. | Field saved with `updatedAt/updatedBy` and a history entry (field, old value, new value; shown as e.g. "Owner: A → B"); owner/assignee/new helper is notified; new @mentions in details notify. "Saves as you go" shows "Saved". | Core | Launch (initiative is a plain code, Q37) |
| F4 | Drawer status row, Kanban by Status, card tick, My work "✓ Done / ↑ Submit", drawer footer "Mark done" | Change status: Assigned, In progress, Waiting / blocked, Submitted for review, Revision required, Approved & closed, Dropped. | Members can move only between non-closing statuses; trying to close sends the item for review instead. Done sets `doneAt`, `approvedAt`, `approvedBy`. Waiting sets `blocked`, `blockedSince`; leaving Waiting clears them and `escalatedAt`. | Core | Launch |
| F5 | Drawer "Review" section, Review queue page | Submit for review (optional "what should the reviewer check"), then an approver clicks "Approve & close" (optional note) or "Send back" (note required). | Submit: `status: 'review'`, `reviewAsk`, `reviewAt`, `reviewBy`, reviewers notified, content stage becomes `submitted`. Approve: `status: 'done'`, linked request moves to Delivered, content stage `approved`, owner and submitter notified. Send back: `status: 'revise'`, `reviewNote`, a comment "Review: <note>", content stage `revise`. Activity type is required before submitting. Review queue "Reviewed in the last 14 days" shows approved and sent-back items (fixed, Q34). | Core | Launch |
| F6 | Daily check-in page | For each of my open projects and tasks (owner or helper, not started-in-future tasks), pick On track / At risk / Blocked / Late and type a comment (required unless On track); "Submit check-in". | Saves one check-in per person per day (one entry per item) and updates each item's `health`; `lastCheck` and `streak` are computed from the entries (Q21); non-empty notes are also saved as a comment of kind `checkin`; @mentions notify. Page also shows totals today, a "Flagged" list, and a status-history grid for the last 10/20/30 work days. | Core | Launch |
| F7 | Card "Post today's update", drawer "Post today's update", Kanban grouped by Status light, check-in grid today cell, phone G/Y/R buttons, "Same as yesterday" | Quick check-in on one item: pick a light and type a line (blocker text required for Blocked); or drag a card onto a status-light column (modal asks for the reason unless On track); or click today's square in the grid; or copy yesterday's status for every item not yet checked in. | Same write as F6 for one item. Routines cannot be checked in. Only today can be set. Undo restores the previous light. | Core | Launch |
| F8 | Work plan Checklist, drawer period buttons, My work routines, card tick | Tick a routine for a period: To do / In progress / Done / Skipped (drawer), or click a box to cycle To do → Done → Skipped → To do. | Writes `log[periodKey] = {s, by, at}`. Period keys: day `YYYY-MM-DD`, week `W<Monday YYYY-MM-DD>`, month `YYYY-MM`, quarter `YYYY-Qn`. Past periods left "todo" show as missed. Undo available. | Core | Launch |
| F9 | Work plan | View routines and one-off tasks as Kanban (group by Status, Status light, Person, Work type, Cadence, Brand, Goal, Initiative, Priority, Due date), Checklist (routine grid per cadence with % done) or List. Drag a card (≡ handle, mouse, touch or arrow keys) to another column. | Dropping changes the grouped field (status, owner, type, cadence, brand, goalId, initId, priority, due bucket) with the same rules and confirmations as editing. Order inside a column is saved per person. Folded "No owner" style columns unfold on click. | Core | Launch (group by Initiative uses the plain initiative code, Q37) |
| F10 | Projects | View projects as Timeline (Gantt, group by Person/Goal/Brand/Work type, zoom Months/Weeks), Kanban, Scorecard (rows × columns of Person, Status light, Status, Work type, Brand, Goal; click to list) or List. On the timeline drag the start, due or a milestone dot, click a dot to edit, click an empty spot to add a milestone. | Date changes save (due and dated-milestone moves go through F19 rules). Stats: active, on track, at risk, blocked or late, no check-in today, milestone passed, needs review. | Core | Launch |
| F11 | Drawer "Milestones" (projects), timeline pop-up | Add milestone (name, date), rename, re-date, tick done, remove (with undo), "Apply a template", "Date the undated milestones from the start date". | Milestone entries `{name, date, done, doneAt, order, at, off, del}`; removal sets `del: true`. Project progress = done milestones / all milestones. | Core | Launch |
| F12 | Drawer "Sub-tasks" | Add (Enter), tick done, rename, set owner, set due (quick Today/Friday/Next week), remove (with undo), re-order by drag or arrow keys. | Sub-task entries `{text, done, doneAt, owner, due, order, at, del}`; owner notified. Task progress = done sub-tasks / all. | Core | Launch |
| F13 | Pipeline | "+ New request" (title, request type, brand, requested by, customer, needed by, priority, assign to, goal, purpose, details). View as Kanban (by Stage, Request type, Brand, Assigned to, Priority, Needed by) or List; drag between columns; open a request to edit fields, stage, salesperson, deliverable link, completed on. | Saved with `stage: 'new'`, `source: 'manual'`, `num` (shown `REQ-0001`, allocated by the server, Q29); admins and the assignee are notified. Stages: New, Reviewing, Accepted, On hold, In work, Delivered, Declined. Old declined/converted requests (over 30 days) hidden unless "Show old declined and converted". | Core | Launch |
| F14 | Request drawer | "Convert to work…": choose Project (template, start) or One-off task, owner, goal (required), due, content type, activity type, quantity; "Create and link". Dragging a request to "In work" opens this. | Creates an item with `source: 'pipeline'`, `requestId`, title, brand, priority, description built from purpose, details, brief and requester, a work type mapped from the request type, the request's links and files; then sets the request `stage: 'converted'`, `convertedTo: 'items:<id>'`, goal and assignee. One transaction. | Core | Launch |
| F15 | Goals | Board of goals by quarter (or group by Owner / Status); "+ Goal" (title, quarter, owner); drag a goal to another quarter; column menu: hide, archive quarter, move left/right; "+ Add <next quarter>"; filters; "Show hidden and archived quarters". | Goal saved `{title, quarter, owner, gstatus: 'not', brand: '', desc: '', metric: {}, order}`. Quarter list lives in settings. | Core | Launch |
| F16 | Goal drawer | Set status (Not started, On track, At risk, Off track, Achieved), quarter, owner, brand, strategy, "what success looks like", metric (name, unit, better when, starting value, target, current), link KPIs, see linked work, "+ Project / + Routine / + One-off task" for this goal, "Link existing work…". | Goal progress = metric progress (base → target, direction aware) when target and current are set, else the average progress of linked non-routine work. | Core | Launch (strategy is a plain code, Q49) |
| F17 | Drawer "Discussion" (items, goals, requests) | Write a comment, type `@` to pick a person, "Post comment" or Ctrl/Cmd+Enter; delete own comment (admins may delete any, Q24). | Comment saved; mentioned people get a `mention` notification; the record's owner/assignee get a `comment` notification. Newest first. | Core | Launch |
| F18 | Inbox | Tabs All / Mentions / Assigned / Reviews / Requests / Comments, "Unread only", click a notification, "Mark all read". | Opening marks it read and opens the record (or Home for team updates). Mark all read also deletes my read notifications older than 30 days (kept, Q33). A "Due today or overdue" panel is on top. | Core | Launch |
| F19 | Drawer due field, quick dates, timeline drag, calendar drag, Kanban by Due date | Change a due date, publish date or milestone date that already has a value. | With the `dates` permission: a modal asks for a reason; saves the new date, `dueOrig` (first due), a `dueHist` entry; marks the date green (earlier) or red (later) until closed; owner notified. Without it: a "Request a new date" modal stores `dueReq` and notifies reviewers; approvers see "Approve new date" / "Decline" (with note) on the card. | Core | Launch |
| F20 | Every save | Role and permission check before every write (see section 6). | Refused writes show a toast explaining who may do it. Other people's items open view-only with a banner; you can still comment. Checks run on the server. | Core | Launch |
| F21 | Team & permissions (Admin) | Add member (first name, full name), edit name, full name, role (Member / Operations / Admin), colour; move up/down; remove from team / reactivate (`ACT.mactive`, line 3100); tick permissions per role; tick "Manager". The legacy page has no email field here (Q53). | Members are never hard deleted; removed members keep history and drop out of lists. Managers are left out of workload, team tabs and per-person counts. New on our platform (Q53): an email field when adding a member, and change or clear email. The email links a signed-in account to the member (Q41, Q50). Only admins change or clear an email; the server checks a basic email format, emails are trimmed and unique without regard to case, and each change is written to history (Q52, Q53). An admin cannot change or clear their own email or remove themselves, and the team must keep at least one active admin with an email: the server refuses any change that would leave none (Q53). A refused email field is reset to the saved email, with the server's message shown beside it (Q53). A removed (inactive) member cannot sign in or write (fixed, Q52). | Core | Launch (email change and remove / reactivate in slice 1, Q52) |
| F22 | Home | Header stats (active projects, open tasks, due in 7 days, overdue, routines done %, new requests, needs review, checked in today), each clickable; panels: Today's reminders, Key updates, Needs attention, Milestones in the next 14 days, Marketing brief (AI), Goals this quarter, Team workload, Recent activity. | Read-only summaries computed from the data; clicking jumps to the filtered page. | Core | Launch (Marketing brief panel: Wave 3; Today's reminders panel: see F45) |
| F23 | Home "Key updates this week" | Post an update (with @mentions); admin ticks "Pin to the top" or clicks Pin/Unpin; author or admin deletes. | Shows pinned plus updates since the previous Monday, up to 12. Mentions notify. | Core | Launch |
| F24 | My work | Scope Me / Everyone / a person; groups Overdue, Due today, Next 7 days, Later, No due date; routines this period with tick; done in the last 7 days; "✓ Done" or "↑ Submit" per row; "Weekly sheet". | Weekly sheet downloads a printable HTML page for that person (tiles, open work by goal, routines, done, check-in notes, blank discussion boxes). Kept as HTML (Q13), built on the server like the reports (Q43). | Core | Launch |
| F25 | Drawer "Files & links" (items, requests) | "Add link" (URL, optional label), "Upload file (up to 20 MB)", remove with undo. | Link entries `{url, label, at, by}`; file entries `{assetId, url, name, size, type, at, by}`; removal sets `del: true`. Files go through a storage interface (local folder in development, Q14). | Core | Launch |
| F26 | Drawer "Blocker" (when Waiting or blocked) | Fill what is blocking, who can clear it (member), or department / outside party, expected fix date. | Blocker owner is notified. A blocker escalates when the fix date passes or after N days (setting `reminders.escDays`, default 3): `escalatedAt` is set and admins are notified, once. The check runs as a server job at the time set in `jobs.escalation` (Q16). | Core | Launch |
| F27 | Drawer "Waiting on" | Add or remove items this one depends on. | Shows "Waiting on N", and "may delay" when a dependency is overdue or due after this item; shows "Holding up" on the other side. | Core | Launch |
| F28 | Drawer "⋯" menu | Duplicate, Turn into a project / one-off task, Copy link, Archive / Restore, Delete (30-day trash); admin: Mark as DEMO / real. | Duplicate resets done flags, log, check-ins and history. Delete moves the record to trash (restorable for 30 days; purged by a server job at the time set in `jobs.trashPurge`). DEMO labels kept until after the data migration (Q8). | Core | Launch |
| F29 | Work plan, Projects, Pipeline, Goals, Calendar toolbars; top bar | Search, Person (or "No owner"), Kind, Cadence, Work type, Brand, Goal (incl. "No goal", "Ad hoc"), Status light, Initiative, Request type, Content type, chips Mine / Overdue / Show done, "Clear filters"; sort List columns by clicking headers; top bar "Brand" filter for the whole app. | Filters change the view only. The brand filter limits items, goals and requests on every page except Check-in, Inbox, Settings, Team & permissions, Activity, Brand performance. | Core | Launch (Initiative filter shown only when initiative values exist, Q37) |
| F30 | List views (Work plan, Projects) | Tick rows, "Bulk edit…" (status, priority, owner, due or remove due, work type, brand, goal) with a preview line, "Mark done", "Clear selection". | Applies to each selected item (routines skip status and due); one undo for the whole batch; new owner notified once. Same permission rules as single edits. One transaction (all or nothing). | Core | Launch |
| F31 | Output dashboard, drawer "Output" | Every non-routine card needs an activity type (grouped by area) and a quantity (whole number ≥ 1). Dashboard: period Month/Quarter/Year/Custom, By person / By brand, "Show every activity type", click a number to drill down, set a missing activity type from the drill-down. | Counts approved work (by `approvedAt` or `doneAt`) and routine ticks done, times quantity, excluding archived and DEMO. People table: activities, approved items, routine ticks, on-time %, approval rate (approved vs sent back, from structured history, Q23). Members cannot change type or quantity after approval. Computed on the server (Q31). | Core | Launch |
| F32 | Content calendar | Month grid (Mon–Sun) with publish dates, milestones and task due dates (toggle each); colour by brand or work type; drag a chip to another day; "+" on a day adds a content piece; content-type filter. | Drag moves `publishDate`, `due` or a milestone date (F19 rules apply). Shows "content vs target" per content type (done / scheduled / target) and counts by content stage, with overdue in red. | Nice-to-have | Wave 2 |
| F33 | Drawer "Content" section | Set content type, channel, publish date; content stage buttons (Planned, In progress, Submitted, Revision required, Approved, Published); published link; actually published on. | Published needs a published link and, for members, a prior Approved stage; marking Published fills `publishedOn` with today. Overdue when the publish date passed and it is not published. | Core | Launch |
| F34 | KPIs | Monthly / Quarterly view; level filter (Company, Brand, Employee); month navigation; "Enter values" to type this month's values; admin "Manage KPIs" to add or edit a KPI (name, group, unit, level, brand, person, monthly target, better when, source, headline tile, archived); "KPI insight" (AI). | Values saved per KPI per month. Automatic KPIs (`auto`: ontime, turnaround, checkin, routines, published, requests) are computed on the server (Q31). Headline tiles, 6-month table with colour status (≥ target ok, ≥ 80% risk, else off; reversed for "lower is better") and sparkline. Quarterly view sums counts and spend, averages rates; quarter target = monthly × 3 for summed KPIs. | Core | Launch (KPI insight: Wave 3) |
| F35 | KPIs (content and SEO sections) | In "Enter values" mode type content targets per content type per month, a "done" override, quarter targets per brand, and SEO numbers per brand site (AI visibility, mentions, site health, organic traffic, organic keywords, backlinks). | Content done = content pieces published (or done without a stage) with a publish date in the month, unless overridden. SEO shows change vs previous month. | Nice-to-have | Wave 2 |
| F36 | Reports | Weekly (Mon–Sun) / Monthly / Yearly, previous / next; "Download Excel", "Download PDF". | Sections: summary tiles, content pipeline by stage, by person (with activities and approval rate), output by activity type, projects in progress, projects at risk, issues and dependencies, decisions needed, brand summary, content published, due date changes, requests by salesperson; monthly adds KPIs, leads and engagement, website health. Excel has one sheet per section; PDF is landscape Letter. Data, Excel and PDF are all built on the server (Q12, Q31). | Core | Launch (monthly sections "leads and engagement" and "website health" show "not available yet" until Wave 2, Q38) |
| F37 | Executive dashboard (permission `exec`) | Open the page. | Tiles (open, overdue, blocked, projects at risk, awaiting approval, date requests, escalations, work with no goal, checked in today); decisions needed; projects at risk; goals this quarter with linked KPIs; issues and dependencies; team last 30 days; brands last 30 days. | Nice-to-have | Wave 2 |
| F38 | Team dashboards | Tab "Team" (table per person) or one tab per person. | Per person: open, overdue, in review, revision required, approved in 30 days, on-time %, dates moved; lists; that person's employee-level KPIs. | Nice-to-have | Wave 2 |
| F39 | Brand performance | Open the page; click a brand row. | One row per brand: open, overdue, blocked, completed, published, content late, quarter content vs target, leads, CPL, conversion, website check, PageSpeed mobile, goals. Clicking sets the app-wide brand filter and goes Home. | Nice-to-have | Wave 2 |
| F40 | Activity history | Search, person, kind (Work, Goals, Requests, Comments, Check-ins), period (7/30/90 days, everything); "Download CSV". | Newest-first feed built from record history, comments and check-in entries (newest 400 shown). | Nice-to-have | Wave 2 |
| F41 | Leads & engagement | Month navigation; type spend, leads, customers, likes, shares, comments per brand × channel; "CSV template"; "Upload CSV". | Totals and per-brand cost per lead and lead → customer conversion, vs last month. CSV rows match brand and channel by id or name; unknown rows are skipped and counted. | Nice-to-have | Wave 2 |
| F42 | Website health | Month navigation; per core brand site: broken links, PageSpeed mobile, PageSpeed desktop, outdated pages, SSL valid (yes/no), forms tested (yes/no), indexing issues, notes. | Saved per month per brand with `checkedAt/checkedBy`; trend arrow vs previous month; "N of M sites checked". | Nice-to-have | Wave 2 |
| F43 | Plan | View vision, strategies with goals "measured by", initiatives (expand to see milestones and linked projects, routines, tasks); admin: edit vision and strategy, "+ Initiative" / edit (title, strategy, owner, description, milestones as "name \| date \| done" lines), tick initiative milestones; "+ Task or project here"; "Not linked yet" list with a suggested initiative per item, "Link", admin "Link all as suggested". | Initiative progress = (done linked non-routine items + done initiative milestones) / total. Suggested initiative is a keyword rule on title and work type; nothing is saved until confirmed. | Nice-to-have | Wave 2 (suggestion rules decided with it, Q35) |
| F44 | Settings | Tabs: Lists (activity types; brands with colour and domain; work types with colour; request types; content types; channels; salespeople: rename, hide/use again, add), Quarters (hide, archive, add next), Project templates (name, default work type, milestones "Name \| days after start", add), Check-in (due time India, check-in weekdays), Reminders (pop-up on/off, which groups, due-soon days, milestone days, escalation days), Data & backups, For Vector. | Admin only (Operations may edit activity types; goal editors may arrange quarters). Ids of list values never change; hidden values stay on old records. New on our platform: server job run times (`jobs`, Q16). | Core | Launch (Reminders tab: `escDays` at launch, other reminder settings Wave 2 with F45, Q46; "Data & backups" tab keeps export, trash and DEMO only, see F47; For Vector tab: Wave 3) |
| F45 | Home pop-up and panel | Automatic once per day per device on opening, and always on Home. | Lists overdue, revision required, due soon, waiting for your approval (approvers), today's daily routines, milestones coming up, date-change requests (approvers), blockers (escalations for approvers, "blockers you can clear" for others). | Nice-to-have | Wave 2 |
| F46 | Settings → Data & backups | "Download everything (JSON)", CSVs for items, goals, requests, check-ins, KPIs; database counts; trash list with "Restore"; DEMO list and "Move all DEMO records to the trash". | JSON includes app, schema version, export time, settings, data dictionary and every collection with nested maps turned into lists. Data export kept (Q15). | Core | Launch |
| F47 | Settings → Data & backups | "Back up now", "Download", "Restore…" (admin); automatic daily snapshot the first time an admin opens the app each day; keeps 14. | Replaced by PostgreSQL backups outside the app (Q15). | Nice-to-have | Dropped from UI |
| F48 | Toasts | "Undo" on most changes (moves, field changes, removals, bulk edits, archive, delete, check-ins, order). | Reverses the change by writing the old value back. Refused with 409 and a message if the record changed since (Q44); a later change is never overwritten. | Core | Launch |
| F49 | Address bar, drawer "⋯" | Open `#item-<id>`, `#goal-<id>`, `#request-<id>` or `#<view>`; "Copy link"; ‹ › arrows in the drawer step through the records on the page. | Opens that record or page directly. Old links with artifact ids (`#item-it-…`) keep working through `legacy_id` (Q45). | Core | Launch |
| F50 | Everywhere | View choices (Kanban/List, Group by, scopes, sort, theme, brand filter, column card order, open initiatives) remembered. | Saved per person on the server and synced across devices (Q36); some (check-in grid days, check-in filters, menu collapsed, reminder pop-up shown today) per device only. | Nice-to-have | Launch |
| F51 | Home empty state, Work plan | "Add starter routines": tick from 13 suggested routines. | Creates each ticked routine with `source: 'starter'`, no owner, no goal. | Nice-to-have | Unassigned: needs decision |
| F52 | Text boxes | Formatting bar (bold, bullet list, numbered list, colours black/green/red/amber/blue/grey) and `@` picker in comment, update, detail and notes boxes. | Stored as plain text with light marks: `**bold**`, `• ` bullets, `1. ` numbers, `{green}…{/green}` etc.; mentions stored as `@{memberId}`. Links in text become clickable. | Core | Launch |
| F53 | Drawer and pages (AI buttons) | "Draft" (9 formats: social captions, blog outline, blog draft, video script, Google Ads copy, SEO title/meta, email, landing page outline, step plan), "Break it down", "Suggest milestones", "Draft brief", "Fill the form" from a pasted email, "Write today's brief", "KPI insight", "Summarise today's check-ins", "Check goal coverage". | AI text shown with Copy / Add to details / Save as comment / Clear; suggestions added only after the user ticks them; brief and KPI insight saved for everyone. | Nice-to-have | Wave 3 (not decided; build nothing now, Q10) |
| F54 | Floating button | "Ask Marketing Desk" chat with suggested questions. | Answers from a snapshot of goals, work, check-ins, requests and updates; read-only; streamed. | Nice-to-have | Wave 3 (not decided; build nothing now, Q10) |
| F55 | Email & Teams page, drawer | Search my Outlook and Teams (Email and Teams / Email only / Teams only, last day / 7 / 30 days), "Find alert emails"; "Make a task" from a message; "Add to a task"; in a task "Find related emails and Teams", "Draft an email" (optional AI) opening Outlook on the web. | Only subject, sender, date and link are saved (as an item link). Each person's own Microsoft 365 connection. | Nice-to-have | Wave 3 (not decided; build nothing now, Q11) |
| F56 | Daily check-in | "Pre-fill" from my sent email and Teams since yesterday. | Suggests a summary to copy (AI-shortened when available); nothing saved. | Nice-to-have | Wave 3 (not decided; build nothing now, Q11) |
| F57 | Background | CKX exporter: every 15 seconds, publishes the check-in item list and the last 10 work days of marks to `ckx/*` for another app's "Check-ins" page. | Writes only when changed; only for people who can write. On our platform: an API route (Q17). | Nice-to-have | Wave 3 |
| F58 | Left menu | Collapse menu; badges (unread inbox, check-in Due/Late, new requests, needs review, my open work); check-in countdown; India and Detroit clocks; "Signed in as". | Updated every minute. | Nice-to-have | Launch (the app shell has placeholder badges; each badge is wired up in the slice that owns its data: inbox in slice 7, check-in in slice 3, pipeline in slice 5, review queue in slice 2b, my work in slice 4; Q54) |
| F59 | Settings → For Vector | Read the data dictionary. | Static text. | Nice-to-have | Wave 3 (Vector hooks deferred, Q7) |
| F60 | Top bar | Theme Auto / Light / Dark. | Remembered per person. | Nice-to-have | Unassigned: needs decision |

Count: 60 features. Core: 39 (F1–F31, F33, F34, F36, F44, F46, F48, F49, F52). Nice-to-have: 21. Launch: 41 (the 39 core features plus F50 and F58, Q54). Wave 2: 10 (F45 added, Q46). Wave 3: 6. Dropped from UI: 1 (F47). Unassigned: 2 (F51, F60).

### 2.1 Launch build order (slices)

Build the Launch features in this order. Each slice ends with passing `pnpm typecheck`, `pnpm test` and its end-to-end tests. CI runs the server tests against a `postgres:16` service, migrating first.

| # | Slice | Feature IDs | Notes |
|---|---|---|---|
| 1 | Identity and roles | F1, F20 | New migration that drops the placeholder `users.role` (`001_users.sql` is never edited); role and manager flag live only on `team_members` (Q41); `app_settings.perms`; `GET /api/me` with `can`; linking accounts to team members by email only (Q41, Q50); Team admin (part of F21): change or clear a member's email (trimmed, case-insensitive unique, written to history; migration 004) and Remove from team / Reactivate (Q52); `Me.status`, the 403 for unlinked and inactive accounts and the check in `requireUser` on every request now come with the foundation, not this slice (Q52); the dev seed, only when `DEV_AUTH=true`, creates the dev users and gives each a team member with the same email: Asha → admin, Manu → ops, Mira → member (Q52); a fourth dev user (admin with the manager flag) is added only when a test needs one; the seed of the first admin from `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` in `.env` (Q4). Every later route uses the permission check from this slice. |
| 2a | Items core | F2, F3, F4, F49, F52, part of F9 | First of five pull requests for slice 2, built in the order 2a to 2e (Q54). Structured history for items. The basic List view of the Work plan (part of F9, moved here from slice 4): rows with title, owner, status and due date, a "+ Task" button, and click to open the drawer. Scope (Q55): one migration creates every `items` column from section 4.2; the `goal_id` and `request_id` foreign keys are added when the goals (slice 6) and requests (slice 5) tables arrive. Until slice 6 a new item's goal can only be "Ad hoc / business as usual" (`is_ad_hoc = true`), which satisfies the "goal required" rule of F2; slice 6 adds the real goal picker. All three kinds can be created: task (including one-off and content piece), project and routine; routine ticking (F8) stays in slice 4 and project milestones (F11) in 2c. No project templates in 2a: creating a project has no template choice, and start and due are typed by hand. 2a creates the `notifications` table and the server writes every notification listed for F2, F3, F4 and F52 (assigned to the owner, mentions and the others in section 2); nothing shows them until the Inbox in slice 7. |
| 2b | Review and dates | F5, F19 | Wires up the review queue menu badge (F58, Q54). |
| 2c | Milestones, sub-tasks and content | F11, F12, F33 | Includes the template picker from F2: creating a project offers the seeded templates, which add the milestones (Q55). |
| 2d | Files, blockers and dependencies | F25, F26, F27 | Includes the storage interface for files (Q14). |
| 2e | Item menu and undo | F28, F48 | Soft delete and trash; undo (Q44). |
| 3 | Check-ins | F6, F7 | Computed `lastCheck` and `streak`. |
| 4 | Work plan and projects | F8, F9, F10, F24, F29, F30 | Routine log, Kanban order in prefs, weekly sheet (HTML, built on the server, Q43), bulk edit. The List view of the Work plan starts in 2a; this slice adds Kanban, Checklist, filters and grouping on top (Q54). |
| 5 | Pipeline | F13, F14 | Request number sequence; convert in one transaction. |
| 6 | Goals | F15, F16 | Quarters, goal metric, goal–KPI links. Builds a minimal `kpis` table and `goal_kpis` so goals can link KPIs by id (Q39). |
| 7 | Discussion and inbox | F17, F18, F23 | Comments, notifications, team updates. |
| 8 | Admin | F21, F44, F46, F50 | Team & permissions (the rest of F21 after slice 1), settings lists, templates, check-in settings, job run times, export, trash, DEMO, view preferences. |
| 9 | Dashboards and reports | F22, F31, F34, F36 | Server-side computation of Home, Output, automatic KPIs and reports; Excel and PDF built on the server. Adds automatic KPIs and targets to the minimal `kpis` table from slice 6, and `kpi_values` (Q39). |

Server jobs (blocker escalation for F26, trash purge for F28/F46, notification cleanup for F18) are built with the slice that owns the feature. Their run times are read from settings (`app_settings` key `jobs`, section 4.2), not from code. The defaults are placeholders until confirmed (Q16).

## 3. Claude-specific dependencies

No `batch`, `transaction` or `serverTimestamp` is used anywhere. All timestamps are `Date.now()` from the browser. On our platform the server sets every timestamp.

| Call in the artifact (quote the line) | Used for | Replace with (decided) |
|---|---|---|
| `var cl = window.claude; for (...) { ... cl = window.claude; }` and `S.db = await T(cl.use('db'), 12000);` (boot, line 1698–1701) | Getting the shared database | Our API (`apps/server`) and PostgreSQL. |
| `db.collection('members').onSnapshot(snapList('members', ...))` and the same for `items`, `goals`, `requests`, `kpis`, `trash`, `webhealth`, `chmetrics`, `kpivals`, `seo`, `config` (lines 1715–1729) | Loads every record of each collection into memory and re-renders on any change by anyone | `GET` list routes (section 5). The web app re-fetches the data on screen every 15 seconds (Q9). No push. |
| `db.collection('comments').orderBy('at', 'desc').limit(1000).onSnapshot(...)` | Comments and comment counts | `GET /api/comments?type=&id=` and counts returned with items. No 1,000 cap. |
| `db.collection('notifs').orderBy('at', 'desc').limit(500).onSnapshot(...)` | Inbox (loads everyone's 500 newest and filters `to === me` in the browser) | `GET /api/notifications` returning only mine. |
| `db.collection('checkins').where('date', '>=', addD(today(), -50)).onSnapshot(...)` | Check-ins of the last 50 days | `GET /api/checkins?from=&to=`. |
| `db.collection('updates').orderBy('at', 'desc').limit(60).onSnapshot(...)` | Home key updates | `GET /api/updates`. |
| `db.collection('data/users/' + S.me.uid).doc('prefs').onSnapshot(...)` and `.set({pref: S.pref, seen: S.seen \|\| 0})` | Per-person view preferences | `GET/PUT /api/me/prefs`, table `user_prefs` (Q36). |
| `await S.db.collection(c).doc(id).update(p);` (`patch`) | Every field change; relies on nested maps being deep-merged (see Risks) | Field-level `PATCH` routes per resource and child routes for sub-tasks, milestones, links, files, routine log. Only the sent fields change. |
| `await S.db.collection(c).doc(id).set(data);` (`create`) | Creating records with browser-made ids (`uid('it')` → `it-<base36 time><4 random>`) | `POST` routes; the database makes new integer ids; imported records keep their old id in `legacy_id` (Q22). |
| `await ref.update({entries: e, at: now}); } catch (er) { ... await ref.set({date: t, member: who, ...})` (`recordCheckin`) | Check-in upsert | `POST /api/checkins`: one row per entry, `INSERT … ON CONFLICT … DO UPDATE` in one transaction. No full replace. |
| `S.db.collection('trash').doc(id).set({coll: c, rid: id, title: ..., data: d, at: ..., by: ...}); ... .doc(id).delete();` | Soft delete to trash | `DELETE` routes set `deleted_at`; `GET /api/trash`, `POST /api/trash/:type/:id/restore`; a server job purges after 30 days (time in `jobs.trashPurge`). |
| `S.db.collection('backups').doc(id + '~' + j).set({part: j, of: chunks.length, data: chunks[j]})` and `config/backups` | Daily JSON snapshot split into 180,000-character parts, last 14 kept | Dropped. PostgreSQL backups outside the app (Q15). |
| `db.doc("ckx/" + id).get()` / `.set(o)` (CKX exporter) | Feeding another app's check-in page | Wave 3: an API route (Q17). Not built at launch. |
| `S.db.collection('config').doc('settings' \| 'content' \| 'plan' \| 'aibrief' \| 'aikpi' \| 'backups')` | Settings, content targets, plan, AI outputs, backup list | Tables in section 4 and settings routes. `aibrief`/`aikpi` Wave 3; `backups` dropped. |
| `S.user = await T(cl.use('user'), 8000);` then `S.user.me()` → `{id, name, isOwner, avatarUrl}` | Who is signed in; artifact owner counts as admin | `requireUser` in `auth.ts` (dev user switcher now, Microsoft Entra later); `GET /api/me`. The owner becomes a first admin seeded from `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` in `.env` (Q4). |
| `var cw = await T(S.user.can('data.write'), 6000); S.canWrite = cw !== false;` | Read-only viewers (whole UI disabled, body class `ro`) | Dropped: no read-only viewer (Q2). |
| `S.user.profiles(need)` → `{name, avatarUrl}` per uid | Avatars and Claude account names in Team list | Name from `users`; initials only, no photos (Q26). |
| `cl.use('assets')` and `var r = await S.assets.upload(f);` → `{id, url, sizeBytes, contentType}` | File upload up to 20 MB | A storage interface in the server; local folder in development; cloud storage later (Q14). `POST /api/{items\|requests}/:id/files`, download through `GET /api/files/:id`. |
| `cl.use('downloads')` and `S.downloads.save({filename: filename, data: new Blob([data], {type: ...})})` | JSON, CSV, HTML weekly sheet, XLSX, PDF downloads | Normal browser download of a file served by the API. |
| `cl.use('sample')`, `S.sample.json(input, opts)`, `(await S.sample(input, opts)).text`, `S.sample(turns, {onText: ..., cache: false})`, `{modelTier: 'quick'}` | All AI helpers, chat with streaming | Wave 3, not decided. Build nothing now; AI buttons are not shown (Q10). |
| `cl.use('mcp')` and `S.mcp.callTool(MS365, 'outlook_email_search', m)` / `S.mcp.callTool(MS365, 'chat_message_search', q)` with `MS365 = 'Microsoft 365'` | Reading each person's own Outlook and Teams | Wave 3, not decided. Build nothing now (Q11). |
| `function store(k, v) { ... localStorage.getItem('mdesk_' + k) ... }` and `localStorage.getItem('ckf_' + k)` | Device-only settings: `pref`, `view`, `railmini`, `theme`, `ckdays`, `rem-<date>`, check-in filters | Keep in browser `localStorage` (no server needed). |
| Error codes `quota_exceeded`, `revoked`, `not_granted`, `rate_limited`, `declined`, `server_not_connected`, `needs_reauth` | Messages such as "The shared database is full", "Sign in to claude.ai" | Our own API error responses. |
| `loadLib('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js', ...)`, `jspdf 2.5.1`, `jspdf-autotable 3.8.2`; Google Fonts "Michroma" | Excel and PDF reports; brand font | An Excel library and a PDF library installed with pnpm in `apps/server`; files built on the server from the same numbers as the reports (Q12). Library choice is the backend agent's, stated in its PR. The brand font Michroma is self-hosted with the app, with its SIL OFL licence alongside it; there is no call to Google Fonts (Q54). |
| Help text: "Sign in to claude.ai", "Share the artifact with each person at Contributor or Editor level", "Linked to a Claude account", "Turn on Microsoft 365 in Claude" | User guidance | Rewrite for our platform. Other messages, including hard-coded names, are copied as they are (Q30). |

## 4. Data model

### 4.1 Stored data in the artifact (as the code writes it)

This is the source for the import. Every record in `members`, `items`, `goals`, `requests`, `kpis` carries `createdAt`, `createdBy`, `updatedAt`, `updatedBy` (epoch ms, member id). `history` is a map `id → {at, by, t}` written on most changes. Empty string `''` is used for "not set" almost everywhere.

| Collection (doc id) | Field | Type in code | Example value from the code |
|---|---|---|---|
| `members` (`mb-…`) | `name` | string, first name | `n.split(/\s+/)[0]` |
| | `fullName` | string | `$('#m-full').value.trim() \|\| n` |
| | `role` | `'member' \| 'ops' \| 'admin'` | `role: 'member'` |
| | `color` | hex string | `'#3f6b00'` |
| | `active` | boolean | `true` |
| | `uid` | string, Claude user id, `''` when unlinked | `uid: ''` |
| | `order` | number | `S.members.length + 1` |
| | `linkedAt` | epoch ms | `Date.now()` |
| | `linkedBy` | `'name'` | `linkedBy: 'name'` |
| | `mgr` | boolean | `{mgr: el.checked}` |
| `items` (`it-…`) | `kind` | `'routine' \| 'task' \| 'project'` | `kind: kind` |
| | `title` | string | `'Post to social channels for each brand'` |
| | `status` | `'todo' \| 'doing' \| 'waiting' \| 'review' \| 'revise' \| 'done' \| 'dropped'` | `status: 'todo'` |
| | `health` | `'' \| 'on' \| 'risk' \| 'blocked' \| 'late'`; legacy `'off'` (= blocked), `'done'` (= on) | `health: ''` |
| | `priority` | `'urgent' \| 'high' \| 'medium' \| 'low'` | `priority: 'medium'` |
| | `owner` | member id or `''` | `owner: $('#n-owner').value` |
| | `helpers` | member id array | `helpers: []` |
| | `type` | work type id | `'tseo'` |
| | `brand` | brand id | `'qow'` |
| | `goalId` | goal id, `'_adhoc'` or `''` | `goalId: '_adhoc'` |
| | `initId` | initiative id or `''` | `'in-hygiene'` |
| | `cadence` | `'daily' \| 'weekly' \| 'monthly' \| 'quarterly'` | `cadence: 'weekly'` |
| | `when` | free text | `'Every Monday, by 11 AM'` |
| | `active` | boolean (routine paused when false) | `active: true` |
| | `log` | map periodKey → `{s: 'todo'\|'doing'\|'done'\|'skip', by, at}` | `log: {}` |
| | `start`, `due` | `YYYY-MM-DD` or `''` | `addD(d.start, tp.ms[...][1])` |
| | `dueOrig` | `YYYY-MM-DD` | `x.dueOrig \|\| x.due` |
| | `dueHist` | map id → `{from, to, by, at, reason, approvedBy, field}` (`field` holds a label such as "Publish date") | `{from: x.due, to: v, by: meM(), at: Date.now(), reason: why}` |
| | `dueReq` | `{from, to, reason, by, at}` or `{field: 'publishDate' \| 'ms:<id>', label, from, to, reason, by, at}` or `null` | `dueReq: null` |
| | `estHours` | number or `''` | `+v` |
| | `desc` | text with `@{memberId}` and marks | `desc: ''` |
| | `deliverables` | text, one per line | |
| | `contentType` | content type id | `'blog'` |
| | `channel` | channel id | `'li'` |
| | `publishDate`, `publishedOn` | `YYYY-MM-DD` | `publishedOn: today()` |
| | `cstage` | `'planned' \| 'inprogress' \| 'submitted' \| 'revise' \| 'approved' \| 'published'` | `cstage: 'submitted'` |
| | `publishedUrl` | string URL | |
| | `subtasks` | map id → `{text, done, doneAt, owner, due, order, at, del}` | `{text: t, done: false, owner: '', due: '', order: max + 1 + i, at: Date.now()}` |
| | `milestones` | map id → `{name, date, off, done, doneAt, order, at, del}` | `{name: r[0], date: ..., off: r[1], done: false, order: i, at: Date.now()}` |
| | `links` | map id → `{url, label, at, by, del}` | `{url: u, label: l, at: Date.now(), by: meM()}` |
| | `files` | map id → `{assetId, url, name, size, type, at, by, del}` | `{assetId: r.id, url: r.url, name: f.name, size: ..., type: ...}` |
| | `requestId` | request id | `requestId: r.id` |
| | `template` | template id | `template: tp.id` |
| | `actType` | activity type id | `'c_blog'` |
| | `qty` | integer ≥ 1 | `qty: n` |
| | `reviewAsk`, `reviewNote` | text | |
| | `reviewAt`, `approvedAt`, `doneAt` | epoch ms | `doneAt: Date.now()` |
| | `reviewBy`, `approvedBy` | member id | `approvedBy: meM()` |
| | `blocked` | boolean | `p.blocked = true` |
| | `blockedSince`, `escalatedAt` | epoch ms (0 = none) | `p.blockedSince = 0` |
| | `blockNote` | text | |
| | `blockWho` | member id | |
| | `blockDept` | text | `'e.g. Sales, IT, printer, client'` (placeholder) |
| | `blockEta` | `YYYY-MM-DD` | |
| | `lastCheck` | `{date, h, note, blocker, by, at}` | `{date: t, h: h, note: note, blocker: blk, by: who, at: now}` |
| | `streak` | number | `lc.date === t ? (x.streak \|\| 1) : (lc.date === prevWork(t) ? (x.streak \|\| 0) + 1 : 1)` (line 2343) |
| | `dependsOn` | item id array | |
| | `archived`, `demo` | boolean | `{archived: v}` |
| | `source` | `'manual' \| 'pipeline' \| 'starter' \| 'email' \| 'teams' \| 'vector'` | `source: 'starter'` |
| | `order` | number (epoch ms at creation) | `order: Date.now()` |
| | `history` | map id → `{at, by, t}` | `{at: Date.now(), by: meM(), t: 'Created'}` |
| `goals` (`gl-…`) | `title`, `quarter` (`YYYY-Qn`), `owner`, `gstatus` (`'not' \| 'on' \| 'risk' \| 'off' \| 'done'`), `brand`, `stratId`, `desc`, `order`, `archived`, `demo`, `history` | as named | `{title: t, quarter: $('#g-q').value, owner: ..., gstatus: 'not', brand: '', desc: '', metric: {}, order: Date.now()}` |
| | `metric` | `{name, unit: '#'\|'$'\|'%'\|'dec', dir: 'up'\|'down', base, target, current}` (numbers or `''`) | `metric: {}` |
| | `kpiIds` | KPI id array | |
| `requests` (`rq-…`) | `title`, `reqType`, `brand`, `requester`, `account`, `neededBy`, `priority`, `assignee`, `goalId`, `purpose`, `details`, `stage`, `source`, `externalRef`, `order`, `num` | as named | `{..., stage: 'new', source: 'manual', externalRef: '', order: Date.now(), num: nextReqNo()}` |
| | `stage` | `'new' \| 'review' \| 'accepted' \| 'hold' \| 'converted' \| 'done' \| 'declined'` | |
| | `salesperson` | salesperson list id | |
| | `brief` | text (AI or team) | |
| | `convertedTo` | `'items:<id>'` | `convertedTo: 'items:' + id` |
| | `deliverableUrl` | URL | |
| | `completedAt` (epoch ms), `completedOn` (`YYYY-MM-DD`) | | `{stage: 'done', completedAt: Date.now(), completedOn: today()}` |
| | `links`, `files`, `history`, `demo` | as on items | |
| `comments` (`c-…`) | `ref` (`'items:<id>' \| 'goals:<id>' \| 'requests:<id>'`), `by`, `text`, `mentions` (member ids), `at`, `kind` (`'comment' \| 'checkin' \| 'ai'`), `h` (on `checkin` kind) | | `{ref: ref, by: meM(), text: text, mentions: ids, at: Date.now(), kind: kind \|\| 'comment'}` |
| `notifs` (`n-…`) | `to`, `from`, `kind` (`'mention' \| 'assigned' \| 'comment' \| 'review' \| 'request'`), `ref` (also `'updates:<id>'`), `text` (max 600 chars), `at`, `read` | | `{to: list[i], from: meM(), kind: kind, ref: ref, text: ..., at: Date.now(), read: false}` |
| `checkins` (`YYYY-MM-DD_<memberId>`) | `date`, `member`, `by`, `at`, `note` (always `''` in this code), `entries` map itemId → `{h, note, blocker, kind, at}` | | `{date: t, member: who, by: who, at: now, note: '', entries: e}` |
| `updates` (`up-…`) | `text`, `by`, `at`, `pinned` | | `{text: v, by: meM(), at: Date.now(), pinned: ...}` |
| `kpis` (`kpi-…`) | `name`, `group`, `unit` (`'#' \| '$' \| '%' \| 'dec' \| 'x' \| 'd'`), `target`, `dir`, `source`, `headline`, `level` (`'company' \| 'brand' \| 'employee'`), `brand`, `member`, `archived`, `order`, `freq` (`'monthly'`), `auto`, `suggested`, `demo` | | `Object.assign(d, {order: Date.now(), freq: 'monthly'})` |
| `kpivals` (id = KPI id) | `vals` map `YYYY-MM` → `{v, by, at}` | | `o[m] = {v: v, by: meM(), at: Date.now()}` |
| `seo` (id = brand id) | `vals` map `YYYY-MM` → `{aivis, mentions, health, traffic, keywords, backlinks}` | | |
| `webhealth` (`YYYY-MM_<brandId>`) | `month`, `brand`, `checkedAt`, `checkedBy`, `broken`, `psMobile`, `psDesktop`, `outdated`, `ssl` (`'yes'\|'no'\|''`), `forms`, `index`, `notes` | | `{month: m, brand: ..., checkedAt: Date.now(), checkedBy: meM()}` |
| `chmetrics` (`YYYY-MM_<brandId>_<channelId>`) | `month`, `brand`, `channel`, `at`, `by`, `spend`, `leads`, `customers`, `likes`, `shares`, `comments` | | `Object.assign({month: m, brand: b, channel: c, at: Date.now(), by: meM()}, p)` |
| `config/settings` | `brands` `[{id, name, color, domain, hidden}]`, `workTypes` `[{id, name, color, hidden}]`, `requestTypes`, `contentTypes`, `channels`, `salespeople` `[{id, name, hidden}]`, `templates` `[{id, name, kind, type, ms: [[name, days]]}]`, `checkin` `{due: '18:00', tz, days: [1..5]}`, `quarters` `[{id: 'YYYY-Qn', hidden, archived}]`, `reminders` `{popup, soonDays, msDays, escDays, show: {overdue, soon, revise, review, routines, milestones, datereq, blocked}}`, `perms` `{<perm>: {ops: 0\|1, member: 0\|1}}`, `activityTypes` `[{id, name, area, hidden}]` | | defaults in `DEF` and `ATDEF` |
| `config/content` | `targets` `{YYYY-MM: {contentTypeId: n}}`, `manual` `{YYYY-MM: {contentTypeId: n \| ''}}`, `brandTargets` `{YYYY-Qn: {brandId: n}}` | | |
| `config/plan` | `vision`, `why`, `strategies` `[{id, title, desc, order}]`, `initiatives` `[{id, title, stratId, owner, desc, order, milestones: [{id, name, date, done, doneAt, order}]}]` | | `{id: uid('in'), order: l.length, ...}` |
| `config/aibrief` | `summary`, `risks[]`, `actions[]`, `at`, `by`, `date` | | |
| `config/aikpi` | `summary`, `risks[]`, `actions[]`, `at`, `by`, `month` | | |
| `config/backups` | `last` (`YYYY-MM-DD`), `list` `[{id, at, by, parts, counts}]` | | |
| `backups` (`bk-YYYY-MM-DD~n`) | `part`, `of`, `data` | | |
| `trash` (id = record id) | `coll`, `rid`, `title`, `data`, `at`, `by` | | |
| `data/users/<uid>/prefs` | `pref` (object of view settings), `seen` | | |
| `ckx/items_md`, `ckx/m_md_<date>` | `v, app, period, every, start, off, items[{id, t, o, u, g}]`, `marks{itemId: {s: 'g'\|'y'\|'r'\|'l', c, ts, by}}`, `h`, `at` | | |

### 4.2 PostgreSQL tables

Principles (decided unless marked):
- **Ids (Q22).** Every record table gets `id SERIAL PRIMARY KEY` (same style as `users` in `001_users.sql`) and `legacy_id TEXT UNIQUE NULL` holding the artifact id (`it-…`, `gl-…`, `rq-…`, `mb-…`, `kpi-…`, `c-…`, `n-…`, `up-…`, and the map keys of sub-tasks, milestones, links, files, history and due changes). The exception is `record_history`: its `legacy_id` is nullable and not unique, with a normal index (migration 007, Q53). New records have `legacy_id` NULL. References between tables use the new integer ids. Settings list values (brands, work types, activity types and so on), quarters and templates keep their text codes as keys; the existing `name` column is the display label, and quarters show their code as it is, for example `2026-Q1` (Q40, Q48). The item's initiative and the goal's strategy are plain nullable codes without a foreign key (Q37, Q49).
- `''` becomes `NULL`. Epoch ms become `TIMESTAMPTZ`. `YYYY-MM-DD` become `DATE`. Months stay `TEXT` `YYYY-MM`, quarters `TEXT` `YYYY-Qn`, routine period keys stay `TEXT` as written.
- Nested maps (sub-tasks, milestones, links, files, history, routine log, due history, check-in entries, KPI values) become their own tables. Every write changes only the fields sent (Fixed by design, section 7).
- Main entities people report on get real columns. `items`, `goals`, `requests` each get one `extra JSONB NOT NULL DEFAULT '{}'` for rarely used fields: on `items` it holds `template`, `when`, `estHours`; on all three it also holds any field found on import that is not listed here. Why: these are never filtered, grouped or counted in any report, and the import must not drop fields the dictionary did not mention.
- Audit columns on `team_members`, `items`, `goals`, `requests`, `kpis`: `created_at TIMESTAMPTZ`, `created_by INTEGER` (team member id), `updated_at TIMESTAMPTZ`, `updated_by INTEGER`. Soft delete on `items`, `goals`, `requests`, `kpis`: `deleted_at TIMESTAMPTZ`, `deleted_by INTEGER` (replaces `trash`). `team_members` has no `deleted_at` or `deleted_by`: members are never deleted, only made inactive (`active = false`, Q52).
- **Undo check (Q44).** Every table whose rows can be undone has `updated_at TIMESTAMPTZ NOT NULL`, set by the server on every write: the tables with audit columns above, and the child tables `subtasks`, `milestones`, `attachments`, `routine_log` and `checkin_entries`. Helpers and dependencies are checked through the parent item's `updated_at`.
- All timestamps are set by the server.

Wave column: tables marked Launch are in the first migrations. Wave 2 and Wave 3 tables are written when their features are built.

| Table | Column | Type | Notes (artifact field) | Wave |
|---|---|---|---|---|
| `users` (exists) | `role` | dropped by a new migration (`001_users.sql` is never edited) | `users` holds only login identity; role and manager flag live on `team_members` (Q41) | Launch |
| `team_members` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE | | doc id | Launch |
| | `user_id` | INTEGER NULL UNIQUE REFERENCES users(id) | replaces `uid` | |
| | `email` | TEXT NULL; the server trims it; a CHECK that the email is trimmed and a unique index on `lower(email)` (migration 004); compared case-insensitively when linking (Q52) | new (Q3); links users to team members (Q41), and finds the first admin (`FIRST_ADMIN_EMAIL`, Q4); filled for imported members from `legacy/data/member-emails.csv` (Q47, Q51); changed or cleared only by an admin, and every change is written to `record_history` with who, old value and new value (Q52) | |
| | `name` | TEXT NOT NULL | `name` | |
| | `full_name` | TEXT | `fullName` | |
| | `role` | TEXT NOT NULL CHECK IN ('admin','ops','member') | `role` (Q1) | |
| | `color` | TEXT | `color` | |
| | `active` | BOOLEAN NOT NULL DEFAULT true | `active` (`false` = removed from team; the member cannot sign in or write, Q52) | |
| | `is_manager` | BOOLEAN NOT NULL DEFAULT false | `mgr` | |
| | `sort_order` | INTEGER | `order` | |
| | `linked_at` | TIMESTAMPTZ | `linkedAt` | |
| | `linked_by` | TEXT | `linkedBy` (`'name'` on imported rows; `'email'` for every link made on our platform, Q50) | |
| `list_values` | `list` | TEXT CHECK IN ('brands','workTypes','requestTypes','contentTypes','channels','salespeople','activityTypes') | settings list name | Launch |
| | `code` | TEXT | value id from the artifact (e.g. `'qow'`, `'tseo'`, `'c_blog'`); PK (`list`, `code`) | |
| | `name` | TEXT NOT NULL | `name` | |
| | `color` | TEXT | `color` (brands, work types) | |
| | `domain` | TEXT | `domain` (brands) | |
| | `area` | TEXT CHECK IN ('content','creative','website','crm','seo','ads','other') | `area` (activity types) | |
| | `hidden` | BOOLEAN NOT NULL DEFAULT false | `hidden` | |
| | `sort_order` | INTEGER | array position | |
| `project_templates` | `code` TEXT PK, `name` TEXT, `kind` TEXT, `work_type` TEXT, `sort_order` INTEGER | | `templates[]` (`id` → `code`, `type` → `work_type`) | Launch |
| `project_template_milestones` | `template_code` TEXT, `position` INTEGER, `name` TEXT, `days_after_start` INTEGER; PK (`template_code`, `position`) | | `ms: [[name, days]]` | Launch |
| `quarters` | `id` TEXT PK (`YYYY-Qn`), `hidden` BOOLEAN, `archived` BOOLEAN, `sort_order` INTEGER | | `quarters[]` | Launch |
| `app_settings` | `key` TEXT PK, `value` JSONB | | keys `checkin`, `reminders`, `perms`, `jobs` (new, see below). Writes change one key at a time (and one permission cell at a time for `perms`). | Launch |
| `strategies` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE, `title` TEXT, `description` TEXT, `sort_order` INTEGER | | `plan.strategies[]` | Wave 2 (links the goals' strategy codes, Q49) |
| `initiatives` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE, `strategy_id` INTEGER REFERENCES strategies, `title` TEXT, `owner_id` INTEGER REFERENCES team_members, `description` TEXT, `sort_order` INTEGER | | `plan.initiatives[]` | Wave 2 (links the items' initiative codes, Q37) |
| `initiative_milestones` | `id` SERIAL PK, `legacy_id` TEXT, `initiative_id` INTEGER, `name` TEXT, `date` DATE, `done` BOOLEAN, `done_at` TIMESTAMPTZ, `sort_order` INTEGER | | `initiatives[].milestones[]` | Wave 2 |
| `plan_vision` | single row: `vision` TEXT, `why` TEXT | | `config/plan.vision`, `.why` | Wave 2 |
| `goals` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE | | | Launch |
| | `title` TEXT NOT NULL, `quarter` TEXT REFERENCES quarters, `owner_id` INTEGER, `gstatus` TEXT CHECK IN ('not','on','risk','off','done'), `brand` TEXT, `strategy` TEXT NULL (plain code, no foreign key, Q49), `description` TEXT, `sort_order` BIGINT, `archived` BOOLEAN, `demo` BOOLEAN | | `title, quarter, owner, gstatus, brand, stratId, desc, order, archived, demo` | |
| | `metric_name` TEXT, `metric_unit` TEXT CHECK IN ('#','$','%','dec'), `metric_dir` TEXT CHECK IN ('up','down'), `metric_base` NUMERIC, `metric_target` NUMERIC, `metric_current` NUMERIC | | `metric.name/unit/dir/base/target/current` (each updated on its own) | |
| | `extra` JSONB | | unknown fields | |
| `goal_kpis` | `goal_id` INTEGER, `kpi_id` INTEGER, PK both | | `kpiIds` | Launch (slice 6, Q39) |
| `items` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE | | | Launch (one migration in slice 2a creates every column below; the `goal_id` and `request_id` foreign keys come later, Q55) |
| | `kind` TEXT CHECK IN ('routine','task','project') NOT NULL | | `kind` | |
| | `title` TEXT NOT NULL (max 200, Q57) | | `title` | |
| | `status` TEXT CHECK IN ('todo','doing','waiting','review','revise','done','dropped') NOT NULL | | `status` | |
| | `health` TEXT CHECK IN ('on','risk','blocked','late') | | `health` (legacy `off` → `blocked`, `done` → `on` on import, logged, Q20) | |
| | `priority` TEXT CHECK IN ('urgent','high','medium','low') | | `priority` | |
| | `owner_id` INTEGER REFERENCES team_members | | `owner` | |
| | `work_type` TEXT, `brand` TEXT, `initiative` TEXT NULL (plain code, no foreign key, Q37) (max 200, Q57) | | `type`, `brand`, `initId` | |
| | `goal_id` INTEGER NULL (foreign key to `goals` added in slice 6, Q55), `is_ad_hoc` BOOLEAN NOT NULL DEFAULT false | | `goalId` (`'_adhoc'` → `is_ad_hoc = true`, Q19). Until slice 6 every new item is Ad hoc (`is_ad_hoc = true`, `goal_id` NULL), Q55. | |
| | `cadence` TEXT CHECK IN ('daily','weekly','monthly','quarterly'), `active` BOOLEAN | | `cadence`, `active` | |
| | `start_date` DATE, `due_date` DATE, `due_original` DATE | | `start`, `due`, `dueOrig` | |
| | `description` TEXT (max 20,000, Q57), `deliverables` TEXT (max 20,000, Q57) | | `desc`, `deliverables` | |
| | `content_type` TEXT, `channel` TEXT, `publish_date` DATE, `content_stage` TEXT CHECK IN ('planned','inprogress','submitted','revise','approved','published'), `published_url` TEXT, `published_on` DATE | | `contentType`, `channel`, `publishDate`, `cstage`, `publishedUrl`, `publishedOn` | |
| | `request_id` INTEGER NULL (foreign key to `requests` added in slice 5, Q55) | | `requestId` | |
| | `activity_type` TEXT, `quantity` INTEGER CHECK (quantity >= 1) | | `actType`, `qty` | |
| | `review_ask` TEXT, `review_note` TEXT, `review_at` TIMESTAMPTZ, `review_by` INTEGER, `approved_at` TIMESTAMPTZ, `approved_by` INTEGER, `done_at` TIMESTAMPTZ | | `reviewAsk, reviewNote, reviewAt, reviewBy, approvedAt, approvedBy, doneAt` | |
| | `blocked` BOOLEAN, `blocked_since` TIMESTAMPTZ, `block_note` TEXT, `block_who` INTEGER, `block_dept` TEXT, `block_eta` DATE, `escalated_at` TIMESTAMPTZ | | `blocked, blockedSince, blockNote, blockWho, blockDept, blockEta, escalatedAt` | |
| | `archived` BOOLEAN, `demo` BOOLEAN, `source` TEXT CHECK IN ('manual','pipeline','starter','email','teams','vector'), `sort_order` BIGINT | | `archived, demo, source, order` | |
| | `extra` JSONB | | `template`, `when` (max 200, Q57), `estHours`, unknown fields | |
| | (no `last_check_*`, no `streak`) | | `lastCheck` and `streak` are computed from `checkin_entries` (Q21) | |
| `item_helpers` | `item_id` INTEGER, `member_id` INTEGER, PK both | | `helpers[]` | Launch |
| `item_dependencies` | `item_id` INTEGER, `depends_on_id` INTEGER, PK both | | `dependsOn[]` | Launch |
| `subtasks` | `id` SERIAL PK, `legacy_id` TEXT, `item_id` INTEGER, `text` TEXT, `done` BOOLEAN, `done_at` TIMESTAMPTZ, `owner_id` INTEGER, `due_date` DATE, `sort_order` INTEGER, `deleted` BOOLEAN, `created_at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ | | `subtasks{id: {text, done, doneAt, owner, due, order, del, at}}`; `updated_at` for the undo check (Q44) | Launch |
| `milestones` | `id` SERIAL PK, `legacy_id` TEXT, `item_id` INTEGER, `name` TEXT, `date` DATE, `offset_days` INTEGER, `done` BOOLEAN, `done_at` TIMESTAMPTZ, `sort_order` BIGINT, `deleted` BOOLEAN, `created_at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ | | `milestones{id: {name, date, off, done, doneAt, order, del, at}}`; `updated_at` for the undo check (Q44) | Launch |
| `attachments` | `id` SERIAL PK, `legacy_id` TEXT, `record_type` TEXT CHECK IN ('items','requests'), `record_id` INTEGER, `kind` TEXT CHECK IN ('link','file'), `url` TEXT, `label` TEXT, `name` TEXT, `storage_key` TEXT, `size_bytes` BIGINT, `content_type` TEXT, `deleted` BOOLEAN, `created_at` TIMESTAMPTZ, `created_by` INTEGER, `updated_at` TIMESTAMPTZ | | `links{url, label, at, by, del}`, `files{assetId, url, name, size, type, at, by, del}`; `storage_key` is the key in the storage interface (Q14); `updated_at` for the undo check (Q44) | Launch |
| `routine_log` | `item_id` INTEGER, `period_key` TEXT, `state` TEXT CHECK IN ('todo','doing','done','skip'), `by` INTEGER, `at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ; PK (`item_id`, `period_key`) | | `log{periodKey: {s, by, at}}`; `updated_at` for the undo check (Q44) | Launch |
| `due_changes` | `id` SERIAL PK, `legacy_id` TEXT, `item_id` INTEGER, `field_label` TEXT, `from_date` DATE, `to_date` DATE, `by` INTEGER, `approved_by` INTEGER, `at` TIMESTAMPTZ, `reason` TEXT | | `dueHist{id: {field, from, to, by, approvedBy, at, reason}}` | Launch |
| `date_change_requests` | `item_id` INTEGER PK, `field` TEXT (`'due' \| 'publishDate' \| 'ms:<milestoneId>'`), `label` TEXT, `from_date` DATE, `to_date` DATE, `reason` TEXT, `by` INTEGER, `at` TIMESTAMPTZ | | `dueReq` (one pending per item; row deleted on approve/decline) | Launch |
| `record_history` | `id` SERIAL PK, `legacy_id` TEXT NULL (not unique), `record_type` TEXT CHECK IN ('items','goals','requests','members','kpis'), `record_id` INTEGER NOT NULL, `at` TIMESTAMPTZ NOT NULL, `by` INTEGER NULL REFERENCES team_members(id), `action` TEXT, `field` TEXT, `old_value` JSONB, `new_value` JSONB, `legacy_text` TEXT, `legacy_parse_status` TEXT NULL CHECK IN ('parsed','unparsed'). Migration 006 adds `record_id NOT NULL`, `at NOT NULL` and the foreign key on `by`; migration 007 adds a normal index on `legacy_id` and an index on (`record_type`, `record_id`) (Q53). | | New changes fill `action` (e.g. `created`, `updated`, `approved`, `sent_back`, `converted`), `field`, `old_value`, `new_value`; display text is made from them. Imported rows keep `history.t` in `legacy_text` (Q23); lines that follow a clear pattern also get `action` and `legacy_parse_status = 'parsed'`, the rest are `'unparsed'` (Q42). NULL on new rows. | Launch |
| `requests` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE, `num` INTEGER NOT NULL (default from sequence `request_number_seq`), `title` TEXT, `request_type` TEXT, `stage` TEXT CHECK IN ('new','review','accepted','hold','converted','done','declined'), `brand` TEXT, `priority` TEXT, `salesperson` TEXT, `requester` TEXT, `account` TEXT, `needed_by` DATE, `assignee_id` INTEGER, `goal_id` INTEGER, `is_ad_hoc` BOOLEAN, `purpose` TEXT, `details` TEXT, `brief` TEXT, `converted_item_id` INTEGER, `source` TEXT, `external_ref` TEXT, `deliverable_url` TEXT, `completed_at` TIMESTAMPTZ, `completed_on` DATE, `sort_order` BIGINT, `demo` BOOLEAN, `extra` JSONB | | `num, title, reqType, stage, brand, priority, salesperson, requester, account, neededBy, assignee, goalId, purpose, details, brief, convertedTo ('items:<id>' → id), source, externalRef, deliverableUrl, completedAt, completedOn, order, demo`. `num` has no UNIQUE constraint until the import duplicates are resolved (Q29); the sequence starts after the highest imported number. | Launch |
| `comments` | `id` SERIAL PK, `legacy_id` TEXT, `record_type` TEXT CHECK IN ('items','goals','requests'), `record_id` INTEGER, `by` INTEGER, `text` TEXT, `mentions` INTEGER[], `kind` TEXT CHECK IN ('comment','checkin','ai'), `health` TEXT, `at` TIMESTAMPTZ | | `ref` split in two, `by, text, mentions, kind, h, at` (`ai` only on imported rows until Wave 3) | Launch |
| `notifications` | `id` SERIAL PK, `legacy_id` TEXT, `to_member` INTEGER, `from_member` INTEGER, `kind` TEXT CHECK IN ('mention','assigned','comment','review','request'), `ref_type` TEXT CHECK IN ('items','goals','requests','updates'), `ref_id` INTEGER, `text` VARCHAR(600), `read` BOOLEAN, `at` TIMESTAMPTZ | | `to, from, kind, ref, text, read, at` | Launch (created in slice 2a, where the server starts writing the notifications for F2, F3, F4 and F52; nothing shows them until the Inbox in slice 7, Q55) |
| `daily_checkins` | `date` DATE, `member_id` INTEGER, `by` INTEGER, `at` TIMESTAMPTZ; PK (`date`, `member_id`) | | doc id `YYYY-MM-DD_<memberId>`, `date, member, by, at`. `note` dropped (Q25). | Launch |
| `checkin_entries` | `date` DATE, `member_id` INTEGER, `item_id` INTEGER, `health` TEXT CHECK IN ('on','risk','blocked','late'), `note` TEXT, `blocker` TEXT, `item_kind` TEXT, `by` INTEGER, `at` TIMESTAMPTZ, `updated_at` TIMESTAMPTZ; PK (`date`, `member_id`, `item_id`) | | `entries{itemId: {h, note, blocker, kind, at}}`; `by` from the parent document; `updated_at` for the undo check (Q44) | Launch |
| `team_updates` | `id` SERIAL PK, `legacy_id` TEXT, `text` TEXT, `by` INTEGER, `pinned` BOOLEAN, `at` TIMESTAMPTZ | | `updates` | Launch |
| `kpis` | `id` SERIAL PK, `legacy_id` TEXT UNIQUE, `name` TEXT, `kpi_group` TEXT, `unit` TEXT CHECK IN ('#','$','%','dec','x','d'), `target` NUMERIC, `dir` TEXT, `source` TEXT, `headline` BOOLEAN, `level` TEXT CHECK IN ('company','brand','employee'), `brand` TEXT, `member_id` INTEGER, `auto` TEXT, `freq` TEXT, `archived` BOOLEAN, `demo` BOOLEAN, `sort_order` BIGINT | | `name, group, unit, target, dir, source, headline, level, brand, member, auto, freq, archived, demo, order`. `suggested` dropped (Q27). | Launch: minimal table in slice 6 (`id`, `legacy_id`, `name`, `archived`, `sort_order`); the other columns in slice 9 (Q39) |
| `kpi_values` | `kpi_id` INTEGER, `month` TEXT, `value` NUMERIC, `by` INTEGER, `at` TIMESTAMPTZ; PK (`kpi_id`, `month`) | | `kpivals/<kpiId>.vals{YYYY-MM: {v, by, at}}` | Launch (slice 9, Q39) |
| `content_targets` | `month` TEXT, `content_type` TEXT, `target` INTEGER, `done_override` INTEGER NULL; PK both | | `config/content.targets`, `.manual` | Wave 2 |
| `brand_content_targets` | `quarter` TEXT, `brand` TEXT, `target` INTEGER; PK both | | `config/content.brandTargets` | Wave 2 |
| `seo_metrics` | `brand` TEXT, `month` TEXT, `aivis` NUMERIC, `mentions` NUMERIC, `health` NUMERIC, `traffic` NUMERIC, `keywords` NUMERIC, `backlinks` NUMERIC; PK both | | `seo/<brandId>.vals{YYYY-MM: {...}}` | Wave 2 |
| `website_health` | `month` TEXT, `brand` TEXT, `broken` NUMERIC, `ps_mobile` NUMERIC, `ps_desktop` NUMERIC, `outdated` NUMERIC, `ssl` TEXT CHECK IN ('yes','no'), `forms` TEXT CHECK IN ('yes','no'), `index_issues` NUMERIC, `notes` TEXT, `checked_at` TIMESTAMPTZ, `checked_by` INTEGER; PK both | | `webhealth` (`index` renamed because it is a SQL word) | Wave 2 |
| `channel_metrics` | `month` TEXT, `brand` TEXT, `channel` TEXT, `spend` NUMERIC, `leads` NUMERIC, `customers` NUMERIC, `likes` NUMERIC, `shares` NUMERIC, `comments` NUMERIC, `by` INTEGER, `at` TIMESTAMPTZ; PK all three keys | | `chmetrics` | Wave 2 |
| `ai_summaries` | `kind`, `period`, `summary`, `risks`, `actions`, `by`, `at` | | `config/aibrief`, `config/aikpi` | Wave 3 (only if AI is kept, Q10) |
| `user_prefs` | `user_id` INTEGER PK REFERENCES users, `prefs` JSONB | | `data/users/<uid>/prefs.pref` (Q36) | Launch |

**`app_settings` keys** (types match `Settings` in section 5; defaults are seeded once, never written by a browser):

| Key | Type | Default | Source |
|---|---|---|---|
| `checkin` | `{ due: "HH:MM", tz: "Asia/Kolkata", days: number[] }` (0 = Sunday … 6 = Saturday, as in the artifact) | `{ due: "18:00", tz: "Asia/Kolkata", days: [1, 2, 3, 4, 5] }` | artifact `DEF.checkin` (Q32) |
| `reminders` | `{ popup: boolean, soonDays: number, msDays: number, escDays: number, show: Record<group, 0 \| 1> }` | artifact `DEF.reminders` (`escDays` 3) | artifact. At launch Settings (F44) edits only `escDays`; the other fields are used from Wave 2 with F45 (Q46). |
| `perms` | `Record<Permission, { ops: 0 \| 1, member: 0 \| 1 }>` | the defaults in section 6 | artifact |
| `jobs` | `{ escalation: JobSchedule, trashPurge: JobSchedule, notificationCleanup: JobSchedule }` where `JobSchedule = { time: "HH:MM", days: number[] }` in `Asia/Kolkata` (days: 0 = Sunday … 6 = Saturday) | `{ escalation: { time: "18:30", days: [1, 2, 3, 4, 5] }, trashPurge: { time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] }, notificationCleanup: { time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] } }`. Placeholders until confirmed (Q16, OPEN). | new on our platform |

**Seed of the first admin (Q4, Q47: mechanism decided).** `.env` holds `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL`; `.env.example` lists both without values; the values never go into git. The seed creates the admin team member (role `admin`) with that name and email, and makes sure a `users` row with that email exists for the dev user switcher. If either value is missing, the seed fails with a clear message. The dev seed runs only when `DEV_AUTH=true`: it creates the dev users and gives each a team member with the same email, Asha → `admin`, Manu → `ops`, Mira → `member`, so every role can be tested (Q50, Q52).

**Import rules for the data-migrator** (from the decisions; the source, target, script and cutover are decided in Q18):
- Map every artifact id to the new id through `legacy_id`. Rewrite references: `owner`, `helpers`, `goalId`, `requestId`, `dependsOn`, `convertedTo`, comment and notification `ref`, check-in doc ids and entry keys, `by` fields. `initId` and `stratId` are copied as plain codes (Q37, Q49).
- Imported history must map every legacy `by` to a real team member id, or store NULL: `record_history.by` has a foreign key to `team_members(id)` (migration 006, Q53).
- Rewrite mentions inside text (`desc`, comments, updates, notes): `@{<old member id>}` → `@{<new member id>}`.
- Team members get their email from `legacy/data/member-emails.csv` (not in git) with the columns `legacy_id,name,email`. Match on `legacy_id` only; the `name` column is only for a human to check (Q51). If two rows share an email, the import stops with a clear list. Members with no match are reported and stay without an account until an admin adds their email in Team & permissions (Q47).
- When an imported member's email matches the seeded admin, the import merges into the existing admin: it keeps the imported `legacy_id`, keeps role `admin`, and never creates a duplicate (Q47).
- Normalise `health` `off` → `blocked`, `done` → `on` on items and check-in entries; `''` → NULL. Write a log of every changed value (Q20).
- `goalId: '_adhoc'` → `is_ad_hoc = true`, `goal_id` NULL (Q19).
- Keep request numbers as they are; list every duplicate `num` in the import log for the person to decide (Q29). Requests without `num` get the next sequence number, and the log lists them.
- Keep history lines as `legacy_text` (Q23). Lines that follow a clear pattern ("Approved…", "→ Approved & closed", "Status: Done", "Revision required…", "Converted…") also get `action` and `legacy_parse_status = 'parsed'`; the rest are flagged `'unparsed'` and listed in the import log (Q42).
- Apply the artifact's one-time fix: brand name "Printology" → "Printnology".
- Do not import `backups`, `config/backups`, `config/aibrief`, `config/aikpi` (Wave 3), `ckx/*`, `trash` (or import `trash` into `deleted_at`; `trash` is in the full export, see Q18).

Values the page calculates and never stores (the server computes them, Q31): item progress, goal progress, initiative progress, overdue, due soon, routine "missed", today's check-in state, `lastCheck` (latest check-in entry of the item), `streak` (number of consecutive work days, counted back from the latest entry, that have an entry for the item; work days from `app_settings.checkin.days`, as in `prevWork`, line 1216), "needs attention", workload, KPI automatic values, content done counts, Output counts, report sections, approval rate (count of `approved` vs `sent_back` history actions), request turnaround (time from `created_at` to the `converted` history action). For a period that contains `unparsed` imported history, approval rate and request turnaround show "no data", never a misleading zero (Q42).

## 5. API contract

Shapes are written as TypeScript; they become Zod schemas in `packages/shared`. Field names keep the artifact's names so nobody has to guess a mapping. Conventions: `Day` = `"YYYY-MM-DD"`, `Month` = `"YYYY-MM"`, `Quarter` = `"YYYY-Qn"`, `Timestamp` = ISO 8601 string, `Id` and `MemberId` = number (new database ids, Q22). Settings list values, quarters and templates are referenced by their text code (`string`). "Not set" is `null` (never `''`). Errors: `{ error: string }` with 400 (validation), 401 (not signed in), 403 (permission, message as in the artifact toast), 404, 409 (conflict). A malformed member id in the path (for example `/api/members/abc`) answers 400; an unknown numeric member id answers 404 (Q53).

Refresh: the web app re-fetches the queries for the page on screen every 15 seconds (Q9). There is no push route. Exception: the minimal Team page of slice 1 does not poll; the full Team page in slice 8 does (Q53).

```ts
type Role = "admin" | "ops" | "member";
type Permission = "approve" | "reassign" | "dates" | "editOthers" | "goals" | "pipeline" | "numbers" | "delete" | "exec";
type Health = "on" | "risk" | "blocked" | "late";
type Status = "todo" | "doing" | "waiting" | "review" | "revise" | "done" | "dropped";
type Priority = "urgent" | "high" | "medium" | "low";
type RecordRef = { type: "items" | "goals" | "requests" | "updates"; id: Id };

type Member = { id: Id; name: string; fullName: string; email: string | null; role: Role; color: string;
  active: boolean; mgr: boolean; order: number; userId: number | null; linkedAt: Timestamp | null; linkedBy: "name" | "email" | null };

type Me = { user: User; status: "linked" | "unlinked" | "inactive"; memberId: MemberId | null; role: Role | null; mgr: boolean; can: Record<Permission, boolean> };
// User has no role (Q41); role and mgr come from the linked team member. memberId null means the account is unlinked (Q50).
// status "inactive": the linked team member was removed from the team; the account is not usable and every can is false (Q52).

type Subtask = { id: Id; text: string; done: boolean; doneAt: Timestamp | null; owner: MemberId | null; due: Day | null; order: number };
type Milestone = { id: Id; name: string; date: Day | null; off: number | null; done: boolean; doneAt: Timestamp | null; order: number };
type RoutineLogEntry = { periodKey: string; s: "todo" | "doing" | "done" | "skip"; by: MemberId; at: Timestamp };
type LastCheck = { date: Day; h: Health; note: string; blocker: string; by: MemberId; at: Timestamp };
type DueChange = { id: Id; field: string | null; from: Day; to: Day; by: MemberId; approvedBy: MemberId | null; at: Timestamp; reason: string };
type DueRequest = { field: "due" | "publishDate" | `ms:${number}`; label: string | null; from: Day; to: Day; reason: string; by: MemberId; at: Timestamp };
type Attachment = { id: Id; kind: "link" | "file"; url: string; label: string | null; name: string | null;
  size: number | null; type: string | null; at: Timestamp; by: MemberId };
type HistoryEntry = { id: Id; at: Timestamp; by: MemberId | null; action: string | null; field: string | null;
  old: unknown; new: unknown; t: string };   // t = display text, made by the server (legacy_text for imported rows)

type Item = {
  id: Id; kind: "routine" | "task" | "project"; title: string; status: Status; health: Health | null; priority: Priority;
  owner: MemberId | null; helpers: MemberId[]; type: string | null; brand: string | null;
  goalId: Id | "_adhoc" | null; initId: string | null;   // plain initiative code (Q37)
  cadence: "daily" | "weekly" | "monthly" | "quarterly" | null; when: string | null; active: boolean;
  start: Day | null; due: Day | null; dueOrig: Day | null; estHours: number | null;
  desc: string; deliverables: string;
  contentType: string | null; channel: string | null; publishDate: Day | null;
  cstage: "planned" | "inprogress" | "submitted" | "revise" | "approved" | "published" | null;
  publishedUrl: string | null; publishedOn: Day | null;
  requestId: Id | null; template: string | null; actType: string | null; qty: number;
  reviewAsk: string; reviewNote: string; reviewAt: Timestamp | null; reviewBy: MemberId | null;
  approvedAt: Timestamp | null; approvedBy: MemberId | null; doneAt: Timestamp | null;
  blocked: boolean; blockedSince: Timestamp | null; blockNote: string; blockWho: MemberId | null;
  blockDept: string | null; blockEta: Day | null; escalatedAt: Timestamp | null;
  lastCheck: LastCheck | null; streak: number;   // computed by the server (Q21)
  dependsOn: Id[]; dueReq: DueRequest | null; dueHist: DueChange[];
  subtasks: Subtask[]; milestones: Milestone[]; log: RoutineLogEntry[];
  attachmentCount: number; commentCount: number;
  archived: boolean; demo: boolean; source: "manual" | "pipeline" | "starter" | "email" | "teams" | "vector";
  order: number; createdAt: Timestamp; createdBy: MemberId | null; updatedAt: Timestamp; updatedBy: MemberId | null;
};
type ItemDetail = Item & { attachments: Attachment[]; history: HistoryEntry[] };

type GoalMetric = { name: string | null; unit: "#" | "$" | "%" | "dec"; dir: "up" | "down"; base: number | null; target: number | null; current: number | null };
type Goal = { id: Id; title: string; quarter: Quarter | null; owner: MemberId | null;
  gstatus: "not" | "on" | "risk" | "off" | "done"; brand: string | null; stratId: string | null /* plain strategy code, Q49 */; desc: string;
  metric: GoalMetric; kpiIds: Id[]; order: number; archived: boolean; demo: boolean; commentCount: number;
  createdAt: Timestamp; createdBy: MemberId | null; updatedAt: Timestamp; updatedBy: MemberId | null };

type Request = { id: Id; num: number; title: string; reqType: string | null;
  stage: "new" | "review" | "accepted" | "hold" | "converted" | "done" | "declined";
  brand: string | null; priority: Priority; salesperson: string | null; requester: string | null; account: string | null;
  neededBy: Day | null; assignee: MemberId | null; goalId: Id | "_adhoc" | null; purpose: string; details: string;
  brief: string | null; convertedTo: Id | null; source: "manual" | "vector"; externalRef: string | null;
  deliverableUrl: string | null; completedAt: Timestamp | null; completedOn: Day | null; order: number; demo: boolean;
  attachmentCount: number; commentCount: number;
  createdAt: Timestamp; createdBy: MemberId | null; updatedAt: Timestamp; updatedBy: MemberId | null };

type Comment = { id: Id; ref: RecordRef; by: MemberId; text: string; mentions: MemberId[]; kind: "comment" | "checkin" | "ai"; h: Health | null; at: Timestamp };
type Notification = { id: Id; to: MemberId; from: MemberId | null; kind: "mention" | "assigned" | "comment" | "review" | "request"; ref: RecordRef; text: string; read: boolean; at: Timestamp };   // from = null when a server job sent it (blocker escalation); the Inbox shows "Someone"
type CheckinEntry = { itemId: Id; h: Health; note: string; blocker: string; kind: "task" | "project"; at: Timestamp };
type Checkin = { date: Day; member: MemberId; by: MemberId; at: Timestamp; entries: CheckinEntry[] };
type Update = { id: Id; text: string; by: MemberId; pinned: boolean; at: Timestamp };
type Kpi = { id: Id; name: string; group: string; unit: "#" | "$" | "%" | "dec" | "x" | "d"; target: number | null; dir: "up" | "down";
  source: string | null; headline: boolean; level: "company" | "brand" | "employee"; brand: string | null; member: MemberId | null;
  auto: "ontime" | "turnaround" | "checkin" | "routines" | "published" | "requests" | null; freq: "monthly";
  archived: boolean; demo: boolean; order: number };
type KpiValue = { kpiId: Id; month: Month; v: number | null; auto: boolean; by: MemberId | null; at: Timestamp | null };
type ListName = "brands" | "workTypes" | "requestTypes" | "contentTypes" | "channels" | "salespeople" | "activityTypes";
type ListValue = { id: string; name: string; color?: string; domain?: string; area?: string; hidden: boolean };
type Template = { id: string; name: string; kind: "project"; type: string | null; ms: [string, number][] };
type JobSchedule = { time: string /* "HH:MM", Asia/Kolkata */; days: number[] /* 0 = Sunday … 6 = Saturday */ };
type Settings = { brands: ListValue[]; workTypes: ListValue[]; requestTypes: ListValue[]; contentTypes: ListValue[];
  channels: ListValue[]; salespeople: ListValue[]; activityTypes: ListValue[];
  templates: Template[];
  quarters: { id: Quarter; hidden: boolean; archived: boolean }[];
  checkin: { due: string; tz: "Asia/Kolkata"; days: number[] };
  reminders: { popup: boolean; soonDays: number; msDays: number; escDays: number;
    show: Record<"overdue"|"soon"|"revise"|"review"|"routines"|"milestones"|"datereq"|"blocked", 0 | 1> };
  perms: Record<Permission, { ops: 0 | 1; member: 0 | 1 }>;
  jobs: { escalation: JobSchedule; trashPurge: JobSchedule; notificationCleanup: JobSchedule } };
```

Permission names in "Who may call" refer to section 6. "Owner rule" = the caller owns the item (or it has no owner and the caller created it), or has `editOthers`. Every route except `GET /api/me` requires a signed-in user linked to an active team member (`Me.status` is `"linked"`). An unlinked account gets 403 "No team member is linked to this email." (Q50); a member who was removed from the team (`active = false`) gets 403 "Your access is turned off. Please contact an admin." (Q52). `requireUser` checks this on every request, so a valid session does not help; this check, the 403 rule and `Me.status` are built in the foundation, not in slice 1 (Q52). Tests cover all three states (linked, unlinked, inactive) against `GET /api/me` and against one data route. Every write records a structured history entry, `updatedAt` and `updatedBy`, and creates the notifications listed in section 2, all in one transaction. Every PATCH/PUT changes only the fields in the body.

Undo (Q44): an undo is a normal PATCH/PUT/restore that also sends `expectedUpdatedAt: Timestamp`, the `updatedAt` the web app received from the change it is undoing. The server compares it with the stored `updated_at` of the row (the record, or the child row for sub-tasks, milestones, attachments, routine log and check-in entries) inside the transaction. If they differ, it changes nothing and returns 409 `{ error: "This was changed by someone else after your change, so it cannot be undone." }`; the web app shows that message. A later change is never overwritten. Bulk undo is all or nothing.

Launch routes:

| Method | Path | Request body | Response | Who may call |
|---|---|---|---|---|
| GET | `/api/me` | | `Me` (for an unlinked account: `status: "unlinked"`, `memberId: null`, `role: null`, every `can` false; for a removed member: `status: "inactive"`, `role: null`, every `can` false; built in the foundation, Q52) | Signed in (the only route open to unlinked and inactive accounts) |
| GET | `/api/members` | `?all=true` includes inactive | `Member[]` | Signed in |
| POST | `/api/members` | `{ name: string, fullName?: string, email?: string }` | `Member` (role `member`, next colour, `active: true`) | Admin |
| PATCH | `/api/members/:id` | `Partial<{ name, fullName, email: string \| null, role, color, active, mgr, order }>` (`email` is trimmed, checked against the shared Zod email schema in `packages/shared` (basic format) and compared lowercased; `email: null` clears it; an email already used by another member, compared without regard to case, is refused with 409; every email change is written to history; a change in capitals only is saved and written to history but keeps the account link; any other email change, or clearing it, unlinks the account; `active: false` = Remove from team, `active: true` = Reactivate, Q52. Refused (Q53), with these exact `{ error }` messages: 400 "You cannot change your own email. Ask another admin." (an admin sends `email` for their own member, even unchanged); 400 "You cannot remove yourself from the team. Ask another admin." (`active: false` on their own member); 400 "The team must keep at least one active admin with an email." (a change would leave no active admin with an email: deactivating them, clearing their email, or removing their admin role once slice 8 adds role changes); 400 "email: Enter a valid email address." (bad format, including `""`); 400 "The member id must be a whole number." (malformed `:id`); 404 "Team member not found." (unknown numeric `:id`); 409 "Another team member already has this email."; 403 "Only Amit can change team members." (caller is not an admin; legacy text, Q30). The Team page shows the message beside the field.) | `Member` | Admin (others get 403 "Only Amit can change team members.") |
| GET | `/api/settings` | | `Settings` | Signed in |
| PUT | `/api/settings/lists/:list/:code` | `{ name: string, color?: string, domain?: string, area?: string, hidden?: boolean }` (creates or updates one value) | `ListValue` | Admin; `activityTypes` also role `ops` |
| PUT | `/api/settings/lists/:list/order` | `{ codes: string[] }` | `ListValue[]` | as above |
| PUT | `/api/settings/templates/:code` | `{ name: string, type: string \| null, ms: [string, number][] }` | `Template` | Admin |
| PUT | `/api/settings/quarters/:id` | `{ hidden?: boolean, archived?: boolean, order?: number }` (creates if missing) | quarter | Admin or `goals` |
| PATCH | `/api/settings/checkin` | `Partial<{ due: string, days: number[] }>` | `Settings["checkin"]` | Admin |
| PATCH | `/api/settings/reminders` | `Partial<Settings["reminders"]>` (at launch only `escDays`, Q46) | `Settings["reminders"]` | Admin |
| PUT | `/api/settings/perms/:permission/:role` | `{ allowed: boolean }` (`role` is `ops` or `member`) | `Settings["perms"]` | Admin |
| PUT | `/api/settings/jobs/:job` | `:job` in `escalation`, `trashPurge`, `notificationCleanup`; body `Partial<JobSchedule>` | `Settings["jobs"]` | Admin |
| GET | `/api/legacy/:type/:legacyId` | `:type` in `items`, `goals`, `requests` | `{ type, id: Id }` (404 if unknown) | Signed in. The web app calls it when the address holds an old artifact id (for example `#item-it-…`) and then opens `#item-<id>` (Q45). |
| GET | `/api/items` | `?kind=&archived=&brand=` | `Item[]` | Signed in |
| GET | `/api/items/:id` | | `ItemDetail` | Signed in |
| POST | `/api/items` | `{ kind, title, owner?, goalId: Id \| "_adhoc", type?, brand?, actType?: string, qty?: number, cadence?, when?, due?, contentType?, publishDate?, templateId?: string, start?, requestId?, initId?, priority?, source? }` | `ItemDetail` | Signed in; `owner` other than self needs `reassign`; `goalId` required; `actType` required except starter routines and email/Teams tasks (as in the page) |
| PATCH | `/api/items/:id` | `Partial<Pick<Item, "title"\|"owner"\|"helpers"\|"priority"\|"type"\|"brand"\|"goalId"\|"initId"\|"cadence"\|"when"\|"active"\|"start"\|"due"\|"estHours"\|"desc"\|"deliverables"\|"contentType"\|"channel"\|"publishDate"\|"cstage"\|"publishedUrl"\|"publishedOn"\|"actType"\|"qty"\|"status"\|"blockNote"\|"blockWho"\|"blockDept"\|"blockEta"\|"dependsOn"\|"kind"\|"archived"\|"demo">>` | `ItemDetail` | Owner rule plus field rules in section 6; changing an existing `publishDate` here is refused with 409 for callers without `dates` (use the date-change route); moving a `due` that is already set is refused with 409 for everyone and goes through `POST /api/items/:id/date-change` (F19), with the message "Due dates move by request. Open the card and request a new date." without `dates` and "Changing a set date needs a reason. Use Change date in the card." with `dates`; setting an empty `due` stays a normal PATCH; clearing a set `due` is allowed with `dates` and refused for others, as legacy (lines 1811 and 3669) (autopilot decision, see docs/DECISIONS.md) |
| POST | `/api/items/bulk` | `{ ids: Id[], changes: Partial<{ status, priority, owner, due, type, brand, goalId }> }` | `{ updated: Id[] }` | Rules of section 6 for every id (all or nothing) |
| POST | `/api/items/:id/duplicate` | `{}` | `ItemDetail` | Owner rule |
| DELETE | `/api/items/:id` | | `{ ok: true }` (soft delete) | `delete` |
| POST | `/api/items/:id/submit-review` | `{ ask?: string }` | `ItemDetail` | Owner rule; `actType` must be set |
| POST | `/api/items/:id/approve` | `{ note?: string }` | `ItemDetail` | `approve` |
| POST | `/api/items/:id/send-back` | `{ note: string }` (non-empty) | `ItemDetail` | `approve` |
| POST | `/api/items/:id/date-change` | `{ field: "due" \| "publishDate" \| "milestone", milestoneId?: Id, to: Day, reason: string }` | `{ applied: boolean, item: ItemDetail }` (`applied: false` = request stored) | Owner rule; applied directly only with `dates` |
| POST | `/api/items/:id/date-request/approve` | `{}` | `ItemDetail` | `dates` |
| POST | `/api/items/:id/date-request/decline` | `{ note?: string }` | `ItemDetail` | `dates` |
| PUT | `/api/items/:id/log/:periodKey` | `{ s: "todo" \| "doing" \| "done" \| "skip" }` | `RoutineLogEntry` | Owner rule; item kind `routine` |
| POST | `/api/items/:id/subtasks` | `{ texts: string[] }` | `Subtask[]` | Owner rule |
| PATCH | `/api/items/:id/subtasks/:subtaskId` | `Partial<{ text, done, owner, due, deleted: boolean }>` | `Subtask` | Owner rule |
| PUT | `/api/items/:id/subtasks/order` | `{ ids: Id[] }` | `Subtask[]` | Owner rule |
| POST | `/api/items/:id/milestones` | `{ name: string, date?: Day }` or `{ templateId: string }` or `{ fromStart: true }` | `Milestone[]` | Owner rule |
| PATCH | `/api/items/:id/milestones/:milestoneId` | `Partial<{ name, done, deleted: boolean, date }>` (`date` only when empty before, or with `dates`) | `Milestone` | Owner rule |
| PUT | `/api/items/order` | `{ a: Id, b: Id }` (swap `order` of two items, one transaction) | `Item[]` | Owner rule on both |
| POST | `/api/{items\|requests}/:id/links` | `{ url: string, label?: string }` | `Attachment` | Items: owner rule. Requests: `pipeline` |
| POST | `/api/{items\|requests}/:id/files` | multipart, one file ≤ 20 MB | `Attachment` | as above |
| PATCH | `/api/attachments/:attachmentId` | `{ deleted: boolean }` | `Attachment` | as above for its record |
| GET | `/api/files/:attachmentId` | | file bytes (through the storage interface) | Signed in and able to see the record (Q14; today every signed-in user sees every record) |
| GET | `/api/members/:id/weekly-sheet.html` | `?week=Day` (Monday) | HTML file | Signed in (built on the server like the reports, Q13, Q43) |
| GET | `/api/goals` | | `Goal[]` | Signed in |
| POST | `/api/goals` | `{ title: string, quarter: Quarter, owner?: MemberId }` | `Goal` | `goals` |
| PATCH | `/api/goals/:id` | `Partial<Pick<Goal, "title"\|"quarter"\|"owner"\|"gstatus"\|"brand"\|"stratId"\|"desc"\|"kpiIds"\|"order"\|"archived"\|"demo">> & { metric?: Partial<GoalMetric> }` (only the sent metric fields change) | `Goal` | `goals` (`demo`: admin) |
| DELETE | `/api/goals/:id` | | `{ ok: true }` | `goals` |
| GET | `/api/requests` | | `Request[]` | Signed in |
| GET | `/api/requests/:id` | | `Request & { attachments: Attachment[]; history: HistoryEntry[] }` | Signed in |
| POST | `/api/requests` | `{ title, reqType?, brand?, requester?, account?, neededBy?, priority, assignee?, goalId?, purpose?, details? }` | `Request` (server assigns `num` from `request_number_seq`) | Signed in (everyone may add requests) |
| PATCH | `/api/requests/:id` | `Partial<Pick<Request, "title"\|"reqType"\|"stage"\|"brand"\|"priority"\|"salesperson"\|"requester"\|"account"\|"neededBy"\|"assignee"\|"goalId"\|"purpose"\|"details"\|"brief"\|"deliverableUrl"\|"completedOn"\|"demo">>` | `Request` | `pipeline`; `assignee` change also `reassign` |
| POST | `/api/requests/:id/convert` | `{ kind: "project" \| "task", owner?: MemberId, goalId: Id \| "_adhoc", templateId?: string, start?: Day, due?: Day, contentType?: string, actType: string, qty?: number }` | `{ item: ItemDetail, request: Request }` (one transaction) | `pipeline`; owner other than self needs `reassign` |
| DELETE | `/api/requests/:id` | | `{ ok: true }` | `pipeline` |
| GET | `/api/comments` | `?type=&id=` | `Comment[]` newest first | Signed in |
| POST | `/api/comments` | `{ ref: RecordRef, text: string }` | `Comment` (kind `comment`) | Signed in, linked |
| DELETE | `/api/comments/:id` | | `{ ok: true }` | Author or admin (Q24) |
| GET | `/api/notifications` | `?unread=true&kind=` | `Notification[]` (caller's only) | Signed in |
| POST | `/api/notifications/:id/read` | `{}` | `Notification` | Recipient |
| POST | `/api/notifications/read-all` | `{}` | `{ marked: number }` (also deletes the caller's read notifications older than 30 days, Q33) | Signed in |
| GET | `/api/checkins` | `?from=Day&to=Day` | `Checkin[]` | Signed in |
| POST | `/api/checkins` | `{ entries: { itemId: Id, h: Health, note?: string, blocker?: string }[] }` (today in India only; note required unless `on`; blocker or note required for `blocked`) | `{ saved: Id[], items: Item[] }` | Owner rule per item (helpers refused, Q5); items must be open tasks or projects |
| POST | `/api/checkins/same-as-yesterday` | `{}` | `{ saved: Id[] }` | Signed in, linked |
| GET | `/api/updates` | | `Update[]` | Signed in |
| POST | `/api/updates` | `{ text: string, pinned?: boolean }` | `Update` | Signed in, linked; `pinned` admin only |
| PATCH | `/api/updates/:id` | `{ pinned: boolean }` | `Update` | Admin |
| DELETE | `/api/updates/:id` | | `{ ok: true }` | Author or admin |
| GET | `/api/kpis` | | `Kpi[]` | Signed in |
| POST | `/api/kpis` | `Omit<Kpi, "id"\|"order"\|"auto"\|"freq"\|"demo">` | `Kpi` | Admin |
| PATCH | `/api/kpis/:id` | `Partial<Omit<Kpi, "id">>` | `Kpi` | Admin |
| GET | `/api/kpi-values` | `?from=Month&to=Month` | `KpiValue[]` (manual values, plus automatic values computed by the server with `auto: true`) | Signed in |
| PUT | `/api/kpi-values/:kpiId/:month` | `{ v: number \| null }` | `KpiValue` | `numbers`; refused for automatic KPIs |
| GET | `/api/dashboard/home` | | `{ stats: { activeProjects, openTasks, dueIn7Days, overdue, routinesDonePct, newRequests, needsReview, checkedInToday: number }, needsAttention: Id[], milestonesNext14Days: { itemId: Id, milestoneId: Id }[], workload: { member: MemberId, open: number, overdue: number }[] }` | Signed in |
| GET | `/api/output` | `?from=Day&to=Day&by=person\|brand` | `{ rows: { key: string, actType: string, count: number }[], people: { member: MemberId, activities, approvedItems, routineTicks: number, onTimePct: number \| null, approvalRatePct: number \| null }[] }` (`null` = no data, Q42) | Signed in |
| GET | `/api/reports/:period` | `:period` in `week`, `month`, `year`; `?date=Day` | `{ period, from: Day, to: Day, sections: { id: string, title: string, available: boolean, columns: string[], rows: (string \| number \| null)[][] }[] }` (`available: false` is shown as "not available yet": leads and engagement, website health until Wave 2, Q38; `null` cells are shown as "no data", Q42) | Signed in |
| GET | `/api/reports/:period.xlsx` and `/api/reports/:period.pdf` | `?date=Day` | file, built on the server from the same sections | Signed in |
| GET | `/api/history` | `?since=Timestamp&type=&memberId=` | `HistoryEntry & { ref: RecordRef }[]` (used by Home "Recent activity") | Signed in |
| GET | `/api/trash` | | `{ type: string, id: Id, title: string, at: Timestamp, by: MemberId }[]` (last 30 days) | Signed in |
| POST | `/api/trash/:type/:id/restore` | `{}` | `{ ok: true }` | Same permission as deleting that type |
| POST | `/api/demo/trash-all` | `{}` | `{ trashed: number }` | Admin (Q8) |
| GET | `/api/export.json` | | `{ app: "Marketing Desk", schemaVersion: 1, exportedAt, exportedBy, timezone: "Asia/Kolkata", settings, collections: {...} }` | Signed in |
| GET | `/api/export/:collection.csv` | `:collection` in `items`, `goals`, `requests`, `checkins`, `kpis` | CSV with the artifact's columns (below) | Signed in |
| GET | `/api/me/prefs` | | `{ prefs: Record<string, unknown> }` | Signed in |
| PUT | `/api/me/prefs` | `{ prefs: Record<string, unknown> }` | same | Signed in |

Server jobs (no route; run on a schedule inside the server at the times in `app_settings.jobs`, India time; defaults are placeholders, Q16): blocker escalation (`escalatedAt` + admin notifications, once per item; default 18:30, Monday to Friday), trash purge (records with `deleted_at` older than 30 days; default 02:00 daily), notification cleanup (read notifications older than 30 days; default 02:00 daily).

Wave 2 routes (shapes as in the earlier draft, to be confirmed when built): `/api/content-targets`, `/api/brand-content-targets/:quarter/:brand`, `/api/seo`, `/api/website-health`, `/api/channel-metrics` (and `/import` CSV), `/api/plan` (vision, strategies, initiatives, initiative milestones), `/api/dashboard/exec`, `/api/dashboard/team`, `/api/dashboard/brands`, `/api/history.csv`. All number writes need `numbers`; plan writes are admin only.

Wave 3 routes (not built now): `/api/ai/*` (Q10), Microsoft 365 search (Q11), the CKX feed route (Q17), Vector hooks (Q7).

CSV columns (artifact): items `id, kind, title, status, health, priority, owner, helpers, cadence, start, due, workType, brand, goal, contentType, publishDate, progressPct, subtasks, milestones, requestId, archived, createdAt, details`; goals `id, title, quarter, status, owner, brand, progressPct, metric, target, current, linkedWork`; requests `id, title, type, stage, brand, requester, account, neededBy, priority, assignee, convertedTo, source, createdAt`; checkins `date, member, item, status, note`; kpis `kpi, group, month, value, target, unit`; activity `when, person, kind, record, change`.

## 6. Roles and permissions

The page checks these in the browser before each save (functions `denied`, `deniedNew`, `deniedDel`, `bulkDenied`, `can`, `canEditItem`, `numOk`, `saveSettings`, `savePlan`). **On our platform every check runs on the server** (Fixed by design). The web app only hides or disables buttons using `GET /api/me` (`role`, `mgr`, `can`).

Roles (decided, Q1/Q2):
- **Admin**: `team_members.role = 'admin'`. Can do everything. The first admin is created by the seed from `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` (from `.env` at deploy time, never in git) (Q4).
- **Operations**: `team_members.role = 'ops'`.
- **Member**: `team_members.role = 'member'`.
- **Manager flag** (`is_manager = true`, used with role admin): same rights as their role; hidden from the Helper picker, workload, team tabs and per-person counts, but still listed in the Owner pickers and the @mention picker (Q56); "My work" opens on Everyone; new work they create starts with no owner.
- **Unlinked** (`status: "unlinked"`, Q50, Q52): signed in but no team member has the user's email; every route except `GET /api/me` returns 403 "No team member is linked to this email."; `GET /api/me` answers with `status: "unlinked"`, `memberId: null`, `role: null` and every `can` false. The check runs on every request in `requireUser`, built in the foundation.
- **Inactive** (removed from team, `active = false`, Q52): cannot sign in or write; every route except `GET /api/me` returns 403 "Your access is turned off. Please contact an admin."; `GET /api/me` answers with `status: "inactive"`, `role: null` and every `can` false. The check runs on every request in `requireUser` (built in the foundation), so an inactive member is refused even with a valid session. The member's history stays. Fixed: in the legacy page a removed member who is already linked can still write.
- No read-only viewer role (Q2).

Foundation change (Q41): a new migration drops the placeholder `users.role` (`001_users.sql` is never edited). `users` holds only login identity; the role and the manager flag live only on `team_members`, with `RoleSchema = z.enum(["admin", "ops", "member"])`. A signed-in user is linked to a team member by email.

Permission matrix (stored in `app_settings.perms`; Admin edits it in Team & permissions; admin always yes):

| Permission key | What it allows | Ops default | Member default |
|---|---|---|---|
| `approve` | Approve and close work, send back, reopen, drop; set content stage Approved; bulk "Mark done"; change type or quantity after approval | yes | no |
| `reassign` | Set or change item owner, helpers, request assignee; create work owned by someone else | yes | no |
| `dates` | Change an existing due date, publish date or milestone date without a request (a due date moves with a reason through the date-change step; clearing a set due date is a plain change); approve or decline date-change requests | yes | no |
| `editOthers` | Edit items they do not own | yes | no |
| `goals` | Create, edit, delete goals; arrange quarter columns | yes | no |
| `pipeline` | Change or delete requests, convert them | yes | yes |
| `numbers` | Enter KPI values, content targets, SEO, website health, leads numbers | yes | yes |
| `delete` | Archive or delete work | yes | no |
| `exec` | See the Executive dashboard (Wave 2) | yes | no |

| Role | Can | Cannot |
|---|---|---|
| Admin | Everything: team members (including changing or clearing email, Remove from team / Reactivate), roles, manager flag, permission matrix, all settings lists, templates, check-in and reminder settings, job run times, KPI definitions, plan (Wave 2), pin updates, delete anyone's update or comment, DEMO labels and "Move all DEMO records to the trash". | Change or clear their own email; remove themselves from the team; make any change that would leave the team without at least one active admin with an email (deactivate the last active admin with an email, clear that admin's email, or remove that admin's role once slice 8 adds role changes). The server enforces all three (Q53). |
| Operations | Defaults above (all nine permissions). Edit the activity-types list. Receives review, date-request and escalation notifications. | Change team, roles, settings lists other than activity types, templates, check-in/reminder settings, job run times, KPI definitions, plan. |
| Member | Edit own items (owner, or creator of unowned work); create work for themselves; submit for review; request date changes; check in on own items; tick own routines; comment and @mention anywhere; add pipeline requests and (by default) edit them; enter numbers (by default); post updates; delete own comments and updates. | Approve/close/send back/reopen/drop; set status to done, dropped or revise; move a closed item; change owner or helpers; change an existing date; archive or delete work; edit goals; edit other people's items (view only with comment); change type or quantity of approved work; set content stage Approved; set Published unless the stage is Approved; move approved or published content back; open the Executive dashboard. |

Additional rules found in the code (copied unless marked):
- Helpers can view and comment but cannot edit or check in (final `ownRec` override, line 4145), even though they see the item in their check-in list and "Mine". Copied as is; the person will confirm with the team (Q5).
- Members, KPIs: writes and deletes admin only. Requests: everyone may create; change and delete need `pipeline`.
- Settings writes: admin only, except quarters (with `goals`) and activity types (role ops). Plan writes: admin only (`canPlan = isAdmin`), although the toast says "Only Amit or Stacy" (message copied, Q30).
- When approved work closes its linked request, or the daily escalation runs, the page sets a bypass flag (`S.permBypass`). On the server these are system actions inside the approve transaction or the server job; no bypass flag exists.
- The Review queue shows approve buttons by role (`isOps()`: admin or ops) while the save checks `can('approve')`. Fixed: buttons use `Me.can.approve`, the same rule the server enforces.
- Pinning updates, deleting updates and deleting comments: the server enforces admin for pinning and author-or-admin for deleting (Q24).
- Linking: the server links a signed-in user to the team member with the same email (Q41). "Pick your name" is gone at launch (Q50); an admin sets a member's email in Team & permissions (F21). There is no separate unlink: an admin changes or clears the email instead, and only admins may change an email; each change is written to history (Q52).
- Remove from team / Reactivate (`ACT.mactive`, line 3100) is copied: it sets `active` and never deletes the member (Q52).

## 7. Risks

Each risk is marked **Fixed by design**, **Reduced**, **Copied as is** or **Deferred**.

**Live updates. Reduced.** The page subscribes to 16 collections with `onSnapshot` and re-renders everything whenever anyone changes anything (re-render is skipped while you type and done on blur). Our web app re-fetches what is on screen every 15 seconds (Q9). Other people's changes can be up to 15 seconds late. The web app must not replace a field the user is typing in when a refresh arrives (same as the page).

**Deep merging of nested data. Fixed by design.** Most writes send only one key inside a nested map and rely on `update()` deep-merging it:
- `patch(..., {subtasks: {<sid>: {done: true}}})`, the same for `milestones`, `links`, `files`, `log`, `history`, `dueHist` (one new key per change).
- `ref.update({entries: {<itemId>: {...}}})` for check-ins.
- `ref.update({vals: {<month>: {...}}})` for `kpivals` and `seo` (an SEO edit sends one field inside the month: `{vals: {m: {aivis: 5}}}`).
- `config/content` updates three levels deep: `{targets: {<month>: {<contentType>: n}}}`.
- Removal is `{del: true}` on the entry, never a delete. "Apply a template" adds the template's milestones next to existing ones (it does not replace).
- If the old database replaced maps instead, existing data may already be missing entries. The import reads the raw documents from the full export (Q18), so it sees the data exactly as stored.
- `goal.metric`: the page copies the whole object and sends it back, so two people editing different metric fields at once can lose one change.

Fix: child tables for every nested map, separate metric columns, and field-level PATCH routes that change only the sent fields.

**Updates that fall back to a create. Fixed by design.**
- `recordCheckin`: `ref.update({entries, at})`, and on any error `ref.set({date, member, by, at, note: '', entries})` (a full replace). Same in `ckSet`'s `put`.
- `kpivals`, `seo`, `webhealth`, `chmetrics`, `config/content`, `config/settings`, `activityTypes`: choose `update` or `set` from the browser's cached copy. If two people write the first value of a month at the same time, the second `set` overwrites the first.
- `saveSettings` when `config/settings` does not exist writes the full default lists plus the change.
- `restoreTrash` and backup restore `set` the old copy over whatever is there now.

Fix: every write is a row-level `INSERT … ON CONFLICT DO UPDATE` of only the sent columns (check-in entries, KPI values, SEO, website health, leads numbers), or one settings value / one list value / one permission cell / one job schedule at a time. Default settings (including `jobs`) are seeded once by migration or seed, never written by a browser. Restore from trash clears `deleted_at` and does not overwrite later changes. Backup restore is dropped (Q15).

**Ordering and limits.**
- Comments: only the newest 1,000 across the whole app are loaded; notifications: newest 500 of everyone's; updates: newest 60; check-ins: last 50 days. **Fixed by design**: the server has no caps. The import uses the full export with no limit (Q18).
- Card order inside a Kanban column is stored per person in prefs (`kord`, up to 400 ids per column), not shared. **Copied as is** (in `user_prefs`). The ids inside imported prefs must be mapped to new ids (Q22).
- `order` on items, goals, requests, KPIs is `Date.now()` at creation; members swap `order` with two writes. **Fixed by design**: the swap is one transaction (`PUT /api/items/order`).
- History lines are free text parsed with regular expressions: Output approval rate counts `/^Approved\b|→ Approved & closed|^Status: Done/` vs `/^Revision required|→ Revision required/`; request turnaround finds the line starting "Converted"; Review queue "Reviewed in the last 14 days" matches `/^(Approved|Sent back)/` (but send-back writes "Revision required: …", so sent-back items never show there). **Fixed by design**: new history is structured (Q23) and these reports read `action`; the Review queue shows sent-back items (Q34). Imported lines with a clear pattern are parsed; the rest are flagged, and old periods with flagged lines show "no data", never a misleading zero (Q42).
- Request numbers come from `max + 1` in the browser (`nextReqNo`), so two people adding requests at once get the same number. Old requests without `num` are numbered by an admin's browser every 5 seconds. **Fixed by design**: a database sequence (Q29). Imported duplicates are kept and listed (Q29).

**Work done by whoever has the page open. Fixed by design** (server jobs at the times in `app_settings.jobs`), except where marked.
- Daily escalation (every 20 s, once per day, in a session with `approve`): sets `escalatedAt` and notifies admins. Server job; placeholder default 18:30 India, Monday to Friday (Q16).
- Trash purge after 30 days (every 2 min, admin session). Server job; placeholder default 02:00 India, daily (Q16).
- Mark-all-read also deletes read notifications older than 30 days. Kept in the route (Q33), plus the cleanup job; placeholder default 02:00 India, daily (Q16).
- Automatic daily backup and pruning to 14: dropped (PostgreSQL backups, Q15).
- One-time fixes (brand "Printology" → "Printnology", request numbering): done once by the import.
- CKX exporter every 15 s: **Deferred** to Wave 3 (Q17).

**Several writes for one action, no transaction. Fixed by design.** Convert request (create item, then patch request); approve (patch item, then patch request, then content stage, then notifications); check-in (check-in doc, item, comment, notifications); bulk edit and "Same as yesterday" loop one item at a time and stop half-way on an error. Each becomes one server transaction.

**Undo. Fixed by design.** In the artifact, undo writes the old value back; if someone else changed it in between, their change is overwritten. On our platform the undo sends the `updatedAt` it saw; if the record changed since, the server refuses with 409 and the user is told (Q44, section 5).

**Time zone. Copied as is.** "Today", period keys, overdue, check-in due time (18:00, Monday to Friday, Q32), job run times, and every `YYYY-MM-DD` are India dates, computed on the server; the greeting uses the viewer's local clock.

**Legacy values. Fixed by design** (import clean-up with a log, Q20). `health` may be `'off'` or `'done'`; check-in entries may hold `h: on|risk|off|done`; `goalId: '_adhoc'`; `''` for "not set"; numbers may be `''`; `blockedSince: 0`; `dueReq: null`.

**Text formats. Copied as is.** Mentions `@{memberId}` (typed `@FirstName`, matched to the first member whose name equals the word, case-insensitive), marks `**bold**`, `{green}…{/green}` (green, red, amber, black, blue, grey), `• ` and `1. ` lines, auto-linked `http(s)://` URLs. The import rewrites member ids inside mentions (section 4.2).

**New ids break old links. Fixed by design.** Deep links `#item-it-…`, `#goal-gl-…`, `#request-rq-…` saved in emails or bookmarks, links inside text, and ids inside saved prefs point at the old ids. The web app resolves old links with `GET /api/legacy/:type/:legacyId` (Q45); the import maps the ids inside saved prefs.

**Client-only permissions. Fixed by design.** The page warns: "Someone with edit access to the artifact and technical skills could still get around them". All checks run on the server. Existing data may still contain changes the rules forbid; the import keeps them as they are.

**Removed members can still write. Fixed by design.** In the artifact "Remove from team" (`ACT.mactive`, line 3100) only sets `active: false`; a removed member who is already linked can still write. On our platform an inactive member cannot sign in or write: `requireUser` checks `active` on every request, so a valid session does not help, and `GET /api/me` reports the account as not usable (Q52).

**Email takeover. Fixed by design.** With email-only linking, whoever controls a member's email gets that member's rights. Only admins may change or clear an email, emails are trimmed and unique without regard to case (CHECK and unique index on `lower(email)`, migration 004), and every change is written to history with who, old value and new value (Q52).

**Dev login in production. Fixed by design.** The dev user switcher would let anyone act as any user. The server refuses to start when `NODE_ENV=production` and `DEV_AUTH=true`, and the seed creates dev users only when `DEV_AUTH=true` (Q52).

**Secrets. Fixed by design.** The first admin's name and email are read from `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` in `.env` (listed without values in `.env.example`) and never written into code, migrations, seed files or git (Q4). The name-to-email mapping file `legacy/data/member-emails.csv` is not in git (Q51).

**Deferred features with Launch dependencies.** Items store the initiative and goals store the strategy as plain codes until Wave 2 links them to the Plan tables (Q37, Q49). Monthly reports show "not available yet" for leads and website health until Wave 2 (Q38). `reminders.escDays` is in Settings at launch for the blocker escalation; the rest of the reminders feature (F45) is Wave 2 (Q46). Goals link KPIs through a minimal `kpis` table built in slice 6 (Q39).

## 8. Open questions

**Roles and identity**
- Q1. Our platform roles are `admin`, `manager`, `member`. The artifact has `admin`, `ops` (Operations) and `member`, plus a separate `mgr` (Manager) flag used on an admin. How do they map? Is artifact `ops` our `manager`? What is the artifact Manager (admin + mgr flag) on our platform?
  - Decision: Use the artifact's roles `admin`, `ops`, `member`, plus the manager flag on an admin. A new migration replaces the placeholder roles from the foundation (`users` / `RoleSchema` currently use `admin`/`manager`/`member`).
- Q2. Do we keep the editable permission matrix (Team & permissions → per-role ticks for 9 permissions), or fix the defaults in code? Do we need a read-only viewer role (the artifact has one via Claude's `data.write`)?
  - Decision: Keep the editable per-role permission matrix with its 9 permissions. No read-only viewer.
- Q3. Team members vs platform users: members exist without accounts and without email. Do we keep a separate `team_members` table linked to `users` (as proposed), or make every member a `users` row with an email? Is the "pick your name once" linking still wanted once login is Microsoft Entra, or do we link by email?
  - Decision: Keep a `team_members` table and add an `email` column now. When Entra login exists, link users to team members by email instead of "pick your name". Superseded in part by Q41 and Q50: accounts are linked to team members by email only, and "pick your name" is gone at launch.
- Q4. The artifact owner is treated as admin. Who is that on our platform (a seeded admin)?
  - Decision: OPEN only for the real person (name and email). The mechanism is decided: `.env` holds `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL`, `.env.example` lists both, the seed creates the admin team member and fails with a clear message if either is missing, and the values never go into git (see section 4.2 "Seed of the first admin", section 6, and Q47).
- Q5. Helpers see items in their check-in list and "Mine" but cannot edit or check in on them (final rule). Is that intended, or should helpers be able to check in?
  - Decision: Copy as is: helpers see items but cannot check in on them. The person will confirm with the team later.

**Scope**
- Q6. Please confirm the core / nice-to-have split in section 2, and which nice-to-have features must exist at launch.
  - Decision: Launch is confirmed: 41 features (the 39 core features plus F50 and F58, Q54). Wave 2: F32, F35, F37, F38, F39, F40, F41, F42, F43, and F45 (Q46). Wave 3: F53, F54, F55, F56, F57, F59. F47 dropped from the UI (PostgreSQL backups, Q15). F51, F60: Unassigned, needs decision. Core work is built in slices (section 2.1): identity and roles, items and drawer, check-ins, work plan and projects, pipeline, goals, discussion and inbox, admin, dashboards and reports.
- Q7. The "For Vector" tab, the data dictionary and the "Vector" source (`source: 'vector'`, `externalRef`) refer to a future sales app. Keep, drop, or replace with this platform?
  - Decision: Vector hooks are deferred to Wave 3. The `source` value `vector` and `external_ref` column are kept so imported data is not lost.
- Q8. "DEMO" labels and "Move all DEMO records to the trash": keep?
  - Decision: Keep DEMO labels and the "Move all DEMO records to the trash" button until after the data migration.

**Runtime replacements**
- Q9. Live updates: must other people's changes appear without reloading (server-sent events or websockets), is polling every N seconds enough, or is refresh-on-action fine?
  - Decision: Poll every 15 seconds at launch. No push.
- Q10. AI helpers (drafts, break-down, milestones, brief, fill-from-email, daily brief, KPI insight, check-in summary, goal coverage, chat): keep? If yes, which AI provider, which API key owner, and is sending all goals, work and check-ins to it allowed?
  - Decision: Wave 3, not decided. Build no AI.
- Q11. Email & Teams search, "Make a task from an email", related messages, check-in pre-fill: keep? If yes, it needs Microsoft Graph with each user's delegated token (mail and chat read scopes) once Entra login exists.
  - Decision: Wave 3, not decided. Build no Microsoft 365 search.
- Q12. Excel and PDF reports used CDN libraries (SheetJS `xlsx` 0.18.5, `jspdf` 2.5.1 with `jspdf-autotable` 3.8.2). May we add these (or other) libraries, and should files be built in the browser or on the server?
  - Decision: Add Excel and PDF libraries and build the files on the server, so the numbers match the reports.
- Q13. The weekly sheet is a downloaded HTML page with Google Fonts. Keep as HTML, or make it a PDF?
  - Decision: Keep the weekly sheet as HTML at launch.
- Q14. File uploads (20 MB limit): where do files live (local disk in dev, which store in production)? Who may download them?
  - Decision: Store files in a local folder during development, behind a storage interface so they can move to cloud storage later. Only signed-in users who can see the item may download.
- Q15. Backups: the artifact stores JSON snapshots in its own database, restorable from the UI by the admin. Do we rely on PostgreSQL backups instead, and drop "Back up now / Restore…" from the UI?
  - Decision: Rely on PostgreSQL backups. Remove "Back up now / Restore" from the UI. Keep the data export.
- Q16. Background jobs (daily escalation, trash purge after 30 days, notification cleanup after 30 days): run them in the server on a schedule? At what time (India)?
  - Decision: Run the daily jobs (escalation, trash purge, notification cleanup) on the server. Run time: OPEN: awaiting final confirmation. Working decision: run times are stored in settings (`app_settings.jobs`), not in code, editable by the admin. Placeholder defaults: escalation at 18:30 India time, Monday to Friday; trash purge and notification cleanup at 02:00 India time, daily.
- Q17. CKX exporter: another app ("Tasks", "Check-ins" page, "hourly sync") reads `ckx/*`. Does that app still need this feed, and in what form (an API route)?
  - Decision: Wave 3, as an API route.

**Data and migration**
- Q18. How do we get the existing data: "Download everything (JSON)" from Settings → Data & backups (nested maps flattened to lists, but only the newest 1,000 comments, 500 notifications, 60 updates and 50 days of check-ins that the page had loaded), a backup download (raw, same limits), or a direct database export? The browser export loses everything beyond those limits.
  - Decision (2026-12-10): A direct full export. Export: an admin-only "Full export for migration" action is added to the live legacy artifact. It reads every collection of the artifact database with no limit and no date filter (`members`, `items`, `goals`, `requests`, `comments`, `notifs`, `checkins`, `updates`, `kpis`, `kpivals`, `seo`, `config`, `trash`, `webhealth`, `chmetrics`) and downloads one JSON file `{ exportedAt, exportedBy, collections: { <name>: [{ id, data }] } }`. Each person's view settings (`data/users/<uid>/prefs`) are not exported. The existing "Download everything (JSON)" and backups are not used (they hold only what the page loaded). Attachments come as their stored entries (name and link) so the import can copy the files. Target: a new, empty database (for example `marketing_live`), migrated and seeded with the first admin only (no dev users); the dev database `marketing` and its test data are not used or changed. Imported files go to their own storage folder. Emails: the person provides `legacy/data/member-emails.csv` (`legacy_id,name,email`); `legacy/data/` is git-ignored because the repository is public, and the export file lives there too. Cutover: a dry run now (rehearsal); then on switch-over day the team stops editing the artifact, a new full export is taken, the target database is recreated empty and the import runs again; the artifact then stays as a read-only reference. Script: a one-off `apps/server/src/import-marketing-desk.ts` (data-migrator), dry run by default, `--apply` runs in one transaction, safe to run twice, and refuses the `marketing` and `marketing_e2e` databases.
- Q19. `goalId: '_adhoc'` ("Ad hoc / business as usual"): store as a flag `is_ad_hoc` (proposed) or as a real "Ad hoc" goal row?
  - Decision: A flag on the item (`is_ad_hoc`).
- Q20. Normalise legacy `health` values on import (`off` → `blocked`, `done` → `on`) and in check-in entries?
  - Decision: Yes, clean up on import and write a log of what changed.
- Q21. `lastCheck` and `streak` duplicate check-in entries. Store them on the item (as proposed, matches the page) or compute them from `checkin_entries`?
  - Decision: Compute `lastCheck` and `streak` from check-ins; do not store them on the item.
- Q22. Keep the artifact's text ids (`it-…`, `gl-…`, `rq-…`, `mb-…`) as primary keys (proposed), or use new integer ids with a `legacy_id` column?
  - Decision: New ids plus a `legacy_id` column.
- Q23. Should `record_history` keep the free-text lines exactly as the artifact writes them (reports parse them, see Risks), or become structured (field, old, new) with text made for display?
  - Decision: New changes store field, old value and new value. Imported rows keep their old history as text. Rewrite the reports that read the text to use the structured history.
- Q24. Who may delete a comment or a team update on the server: author only, or also admins? (The page only hides buttons.)
  - Decision: The author or an admin may delete.
- Q25. `checkins.note` (a general daily note) is read by the weekly sheet and AI context but never written by any screen. Drop it?
  - Decision: Drop `checkins.note`.
- Q26. Avatars came from Claude profiles. Show initials only, or take photos from Microsoft Entra later?
  - Decision: Initials only.
- Q27. `kpis.suggested` ("proposed by Claude, not yet adopted") and `kpis.freq` are never set by any screen except `freq: 'monthly'`. Keep the columns?
  - Decision: Drop `kpis.suggested` and keep `freq`.
- Q28. Item `blocked` can only be set by moving status to Waiting (the `CHG.blocked` handler has no checkbox on screen). Should there be a separate "Blocked" toggle?
  - Decision: No new Blocked toggle.
- Q29. Request numbers: allocate on the server with a sequence (proposed). Renumber duplicates on import or keep them?
  - Decision: Number requests on the server with a database sequence. On import, keep the existing numbers and list the duplicates for the person to decide.

**Behaviour to confirm**
- Q30. Hard-coded names in messages ("Ask Priyanka or Amit", "Only Amit can…", "Amit or Stacy"), the Vision Graphics context in AI prompts, the 11 default brands with `CORE_BRANDS`, the default lists and 8 templates: copy as seed data and messages, or make every message role-based ("Ask an approver")?
  - Decision: Copy the messages and the default brands, lists and templates as they are.
- Q31. Automatic KPI values, Output counts, report sections and dashboards are computed from all records in the browser. Compute on the server (needed if lists become paged) or keep in the web app with full lists?
  - Decision: Compute KPIs, output and reports on the server.
- Q32. Check-in deadline 18:00 India, work days Mon–Fri by default: confirm. Should the server refuse check-ins for days other than today (the page does), and is a late check-in after 18:00 still allowed (the page allows it, shown as "Late")?
  - Decision: Confirmed: check-ins are due at 18:00 India time, Monday to Friday. (Following the parity rule: the server refuses days other than today and accepts late check-ins, shown as "Late", as the page does.)
- Q33. Should "Mark all read" keep deleting read notifications older than 30 days?
  - Decision: Keep the 30-day cleanup.
- Q34. Review queue "Reviewed in the last 14 days" never shows sent-back items because of the history wording (see Risks). Fix it in the new app, or copy as-is?
  - Decision: Fix the review queue so sent-back items show.
- Q35. Plan initiative suggestions use fixed initiative ids (`in-hygiene`, `in-baseline`, `in-paid`, `in-crm`, `in-ai`, `in-portfolio`, `in-enterprise`, `in-foundation`, `in-seo`) that only exist in the current data. Keep the keyword rules tied to these ids?
  - Decision: Deferred with the Plan page (Wave 2). With new ids, the rules would match on `legacy_id`.
- Q36. Per-person view preferences: keep syncing them on the server (`user_prefs`), or device-only?
  - Decision: Sync view preferences per person on the server.

**New questions raised by the decisions**
- Q37. Initiatives and strategies belong to the Plan page (Wave 2), but Launch features use them: the item "initiative" field (F3), group by Initiative (F9), the Initiative filter (F29) and the goal "strategy" field (F16). Proposal: create `strategies` and `initiatives` at launch and import their data only, keep these fields read-only (or hidden) until Wave 2. Or hide these fields at launch and keep `initId` / `stratId` in `extra` until Wave 2?
  - Decision: Store the initiative on items as a plain nullable code, with no foreign key. Wave 2 links it to the Plan tables. Show the Initiative filter only when initiative values exist. (The goal's strategy works the same way, Q49.)
- Q38. Monthly reports (F36, Launch) include "leads and engagement" and "website health", whose tables arrive in Wave 2 (F41, F42). Leave those sections out of launch reports, or move the two tables (data import only) to Launch?
  - Decision: At launch the monthly report leaves out leads and website health and says "not available yet". Wave 2 adds them.
- Q39. Goals (slice 6) link KPIs (`kpiIds`), but KPIs are built in slice 9. Create `kpis` and `goal_kpis` in slice 6, or hide "link KPIs" until slice 9?
  - Decision: Slice 6 builds a minimal `kpis` table so goals can link by id, plus `goal_kpis`. Slice 9 adds automatic KPIs and targets.
- Q40. Should settings list values (brands, work types, activity types, channels and so on), quarters and project templates also get new integer ids, or keep their text codes (proposed, because records store the codes and the page promises they never change)?
  - Decision: Keep text codes as keys, plus a separate label column for display. (The label is the existing `name` column, Q48.)
- Q41. Where does the role live? The artifact sets roles on team members (members can exist without an account). Proposal: role and manager flag only on `team_members`; the new migration changes `users.role` to `admin`/`ops`/`member` for the dev user switcher, or removes it. Which one?
  - Decision: The role and the manager flag live only on `team_members`. `users` holds only login identity. A new migration drops the placeholder `users.role`; `001_users.sql` is never edited. Users are linked to team members by email.
- Q42. Imported history stays as text, but the approval rate, request turnaround and "reviewed in the last 14 days" will read structured actions. Without help, these numbers drop to zero for every period before the move. Should the import also turn the known lines ("Approved…", "→ Approved & closed", "Status: Done", "Revision required…", "Converted…") into structured actions, keeping the original text in `legacy_text`?
  - Decision: On import, parse the history lines that follow a clear pattern and flag the rest. Reports for old periods show "no data", never a misleading zero.
- Q43. The weekly sheet stays HTML (Q13). Build it on the server like the reports (proposed, matches Q31), or in the web app?
  - Decision: Build the weekly sheet on the server, like the other reports.
- Q44. Undo writes the old value back and can overwrite someone else's later change. Copy as is, or refuse the undo (409) when the record changed since?
  - Decision: Refuse an undo (409) if the record has changed since, and tell the user. Never overwrite a later change. The undo sends `expectedUpdatedAt`; the server compares it with the stored `updated_at` (section 5). Child tables that support undo get `updated_at` (section 4.2).
- Q45. Old deep links (`#item-it-…`) and links inside text use old ids. Should the web app resolve old ids through `legacy_id`, or may old links break?
  - Decision: Keep old `#item-it-…` links working through `legacy_id`, with `GET /api/legacy/:type/:legacyId` (section 5).
- Q46. F45 (reminders) is unassigned, but the Reminders settings tab also holds `escDays`, which the Launch blocker escalation (F26) uses. Keep the `escDays` setting at launch even if F45 is not built?
  - Decision: `escDays` goes in Settings (F44) at launch. F45 reminders move to Wave 2.
- Q47. The seed sets the admin by `FIRST_ADMIN_EMAIL`, but imported team members have no email. When the import runs, which imported admin member gets that email (match by name, or does the person name the member), so the seeded admin and the imported admin are one record and not two? And which name does the seed give the admin when there is no import yet (dev and first deploy)?
  - Decision: For imported members without an email, the import reads a name-to-email mapping file in `legacy/data/` (`legacy/data/member-emails.csv`, Q51). Members with no match stay without an account until an admin adds their email in Team & permissions. `FIRST_ADMIN_EMAIL` gives admin to the matching team member. The seed creates the admin team member with `FIRST_ADMIN_NAME` and `FIRST_ADMIN_EMAIL` (both in `.env`, listed in `.env.example`) and fails with a clear message if either is missing. When the import later finds a member whose email matches, it merges into the existing admin: it keeps the imported `legacy_id`, keeps role `admin`, and never creates a duplicate.
- Q48. Q40 adds a label column for display. Does the label replace `name`, or is it a separate column next to `name`? Quarters have no display name today: what should their label show?
  - Decision: The label is the existing `name` column; no separate label column. Quarters show their code as it is (for example `2026-Q1`). A label column is added only if the codes turn out not to be readable.
- Q49. Does the goal's `stratId` also become a plain nullable code (like the item's initiative, Q37) until Wave 2 links it to the Plan tables?
  - Decision: Yes. The goal's strategy is a plain nullable code (`strategy TEXT NULL`, API `stratId: string | null`) with no foreign key, like the initiative (Q37). Wave 2 links it to the Plan tables.
- Q50. Does "pick your name" (F1) survive at launch with the dev user switcher, or is linking by email only? What happens to a dev user whose email matches no team member?
  - Decision: "Pick your name" is gone at launch; accounts link only by email. `POST /api/members/:id/link` is removed. The dev seed gives each dev user a team member with the same email. A signed-in user with no matching team member gets the message "No team member is linked to this email" and cannot write; `GET /api/me` still answers and says the account is unlinked. An admin can set a member's email in Team & permissions (F21).
- Q51. What is the format of the name-to-email mapping file in `legacy/data/` (file name, columns, how names are matched: first name, full name or artifact member id)?
  - Decision: The file is `legacy/data/member-emails.csv` with the columns `legacy_id,name,email`. Match on `legacy_id` only; the `name` column is only for a human to check. The import stops with a clear list if two rows share an email, and reports unmatched members.
- Q52. How does an admin unlink or remove a member with email-only linking?
  - Decision: There is no unlink: `DELETE /api/members/:id/link` and "unlink account" are removed, because an unlink would just link again at the next sign-in. Instead an admin changes or clears the member's email (`PATCH /api/members/:id` with `email: string | null`). Emails are trimmed and compared case-insensitively, with a unique index on `lower(email)` and a CHECK that the email is trimmed (migration 004). Only admins may change an email, and every change is written to `record_history` (who, old value, new value). Removing a member copies the legacy "Remove from team" / "Reactivate" (`ACT.mactive`, line 3100): it sets `active: false`, members are never hard deleted, and `team_members` has no `deleted_at`/`deleted_by`. Security fix: an inactive member cannot sign in or write; history stays. `Me.status` (`"linked" | "unlinked" | "inactive"`) is confirmed. Unlinked and inactive accounts get the same treatment: 403 on every route except `GET /api/me`, checked on every request in `requireUser`, so a valid session does not help; `GET /api/me` returns `role: null` and every `can` false. Messages, exactly: inactive → "Your access is turned off. Please contact an admin."; unlinked → "No team member is linked to this email." Tests cover all three states against `GET /api/me` and against one data route. The server refuses to start when `NODE_ENV=production` and `DEV_AUTH=true`. The dev seed runs only when `DEV_AUTH=true` and gives the dev users team members with roles Asha → admin, Manu → ops, Mira → member; a fourth dev user (admin with the manager flag) is added only when a test needs one. `Me.status`, the 403 rule and the check in `requireUser` are built in the foundation; the rest is built in slice 1.
- Q53. Which limits apply when an admin edits team members, and how are emails checked?
  - Decision: An admin cannot change or clear their own email, and cannot remove themselves from the team. The team must keep at least one active admin with an email (an admin without an email cannot sign in): the server refuses any change that would leave none, whether deactivating the last active admin with an email, removing that admin's role (applies when slice 8 adds role changes), or clearing that admin's email. The server checks a basic email format with a shared Zod email schema in `packages/shared`; emails are trimmed and compared lowercased. The Team page resets a refused email field to the saved email and shows the server's message beside it. A malformed member id answers 400; an unknown numeric member id answers 404. The minimal slice-1 Team page does not poll every 15 seconds; the full Team page in slice 8 does. `record_history`: migration 006 adds `record_id NOT NULL`, `at NOT NULL` and a foreign key from `by` to `team_members(id)`, so imported history must map every legacy `by` to a real member id or store NULL; migration 007 keeps `legacy_id` nullable and not unique, with a normal index, plus an index on (`record_type`, `record_id`). It is the exception to the `legacy_id TEXT UNIQUE` rule in section 4.2. The legacy page has no email field on Team & permissions (found in the tester's legacy run), so adding, changing and clearing an email is new on our platform. Status codes and exact messages (built by the backend and confirmed by its tests), all from `PATCH /api/members/:id`: 400 "You cannot change your own email. Ask another admin." (an admin sends `email` for their own member, even unchanged); 400 "You cannot remove yourself from the team. Ask another admin."; 400 "The team must keep at least one active admin with an email." (a change would leave no active admin with an email); 400 "email: Enter a valid email address." (bad format, including `""`); 400 "The member id must be a whole number." (malformed id); 404 "Team member not found." (unknown numeric id); 409 "Another team member already has this email."; 403 "Only Amit can change team members." (caller is not an admin; legacy text, Q30). A change in capitals only is saved and written to history but keeps the account link; any other email change, or clearing it, unlinks the account.
- Q54. How is slice 2 split, what are the app's visible name and brand font, and when are the menu badges built?
  - Decision: Slice 2 is built as five pull requests, in this order (section 2.1): 2a items core (F2, F3, F4, F49, F52, structured history for items, and the basic List view of the Work plan, part of F9, moved here from slice 4: rows with title, owner, status and due date, a "+ Task" button, and click to open the drawer; slice 4 adds Kanban, Checklist, filters and grouping on top); 2b review and dates (F5, F19); 2c milestones, sub-tasks and content (F11, F12, F33); 2d files, blockers and dependencies (F25 with the storage interface, F26, F27); 2e item menu and undo (F28 with soft delete and trash, F48). The visible app name is "Marketing Desk", as in the legacy page; the left-menu wordmark reads "MARKETING DESK" at 15px. The brand font Michroma is self-hosted with the app, with its SIL OFL licence alongside it; there is no call to Google Fonts. Menu badges (F58): the app shell has placeholders, and each badge is wired up in the slice that owns its data: inbox in slice 7, check-in in slice 3, pipeline in slice 5, review queue in slice 2b, my work in slice 4. F58 moves from Unassigned to Launch (this updates the Q6 list; Launch is now 41 features).
- Q55. What exactly does slice 2a (items core) build, given that goals, requests and the Inbox come in later slices?
  - Decision: (1) Goal: until slice 6, a new item's goal can only be "Ad hoc / business as usual" (`is_ad_hoc = true`); `items.goal_id` exists, nullable, with no foreign key yet. Slice 6 adds the goals table, the foreign key and the real goal picker. The "goal required" rule of F2 is satisfied by Ad hoc until then. (2) Notifications: 2a creates the `notifications` table (section 4.2), and the server writes each notification the spec lists for F2, F3, F4 and F52 (assigned to the owner, mentions, and the others in section 2). Nothing shows them until the Inbox in slice 7. (3) Items table: one migration in 2a creates every `items` column from section 4.2; the `goal_id` and `request_id` foreign keys are added when the goals (slice 6) and requests (slice 5) tables arrive. (4) Kinds: all three can be created in 2a: task (including one-off and content piece), project and routine. Routine ticking (F8) stays in slice 4, and project milestones (F11) in 2c. (5) Project templates: there are none in 2a. Creating a project has no template choice, and start and due are typed by hand. 2c adds the template picker from F2 together with milestones, using the seeded templates.
- Q56. Managers are hidden from which member pickers?
  - Decision: Copy legacy: managers are hidden only from the Helper picker; the Owner pickers (drawer and create form) and the @mention picker still list them. New work a manager creates still starts with no owner.
- Q57. Should item text fields have length limits? Legacy has none.
  - Decision: Yes (security and robustness fix). The server refuses longer text with "<field>: Keep it under <n> characters." Limits: title 200, initiative (initId) 200, routine when 200, details (desc) 20,000, deliverables 20,000.
