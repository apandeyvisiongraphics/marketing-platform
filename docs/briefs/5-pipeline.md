# Brief: slice 5, pipeline (F13, F14, F58 pipeline badge, F5 linked request, F25 for requests)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Line numbers: spec `SPEC:`, legacy `L:` (legacy/marketing-desk.html), decisions `DEC:` = docs/DECISIONS.md.

No new library. The Kanban reuses the slice 4 board pieces (`KanbanBoard.tsx`, `useKanbanDrag.ts`, `kanbanColumns.ts`)
where they fit; requests are not items, so add request-specific code only where an item type will not do.

## Pull requests, in order (each with its own e2e test)
1. **5-1 `feat/pipeline-requests`**: migration 016 (the only migration of the slice), `GET/POST/PATCH/DELETE /api/requests`,
   `GET /api/requests/:id`, `GET /api/legacy/requests/:legacyId`, Pipeline page header and List view, filters,
   "+ New request" modal, request drawer, `#request-<id>` links, the Pipeline menu badge.
2. **5-2 `feat/convert-request`**: `POST /api/requests/:id/convert`, the "Convert to work" modal, the drawer banner
   "In work as …", the item drawer line "From pipeline request: …", and approve moving a linked request to Delivered (F5, DEC:14).
3. **5-3 `feat/pipeline-kanban`**: Pipeline Kanban (by Stage, Request type, Brand, Assigned to, Priority, Needed by), cards, drops.
4. **5-4 `feat/request-files`**: Files & links in the request drawer through the existing attachment routes (F25).

Migration 016 needs a person's review, so 5-1 waits; 5-2 is stacked on it. Per the autopilot skill, stop after two waiting.

## 1. Spec quotes
- SPEC:43 (F13) Pipeline: "+ New request" (title, request type, brand, requested by, customer, needed by, priority, assign to,
  goal, purpose, details). View as Kanban (by Stage, Request type, Brand, Assigned to, Priority, Needed by) or List; drag between
  columns; open a request to edit fields, stage, salesperson, deliverable link, completed on. Saved with `stage: 'new'`,
  `source: 'manual'`, `num` (shown `REQ-0001`, allocated by the server, Q29); admins and the assignee are notified. Stages: New,
  Reviewing, Accepted, On hold, In work, Delivered, Declined. Old declined/converted requests (over 30 days) hidden unless
  "Show old declined and converted".
- SPEC:44 (F14) Request drawer "Convert to work…": choose Project (template, start) or One-off task, owner, goal (required), due,
  content type, activity type, quantity; "Create and link". Dragging a request to "In work" opens this. Creates an item with
  `source: 'pipeline'`, `requestId`, title, brand, priority, description built from purpose, details, brief and requester, a work
  type mapped from the request type, the request's links and files; then sets the request `stage: 'converted'`,
  `convertedTo: 'items:<id>'`, goal and assignee. One transaction.
- SPEC:35 (F5) Approve: linked request moves to Delivered. SPEC:599: a system action inside the approve transaction.
- SPEC:55 (F25) Files & links for items and requests. SPEC:506-507: `POST /api/{items|requests}/:id/links|files`, requests need `pipeline`.
- SPEC:88 (F58) badge "new requests", wired in slice 5.
- SPEC:79 (F49) `#request-<id>`, "Copy link", old links `#request-rq-…` through `GET /api/legacy/:type/:legacyId` (SPEC:485).
- SPEC:59 (F29) Pipeline toolbar filters; the top-bar brand filter limits requests too.
- SPEC:326 `requests` table (copy every column and CHECK exactly from there). SPEC:255 audit columns and soft delete
  (`created_at`, `created_by`, `updated_at`, `updated_by`, `deleted_at`, `deleted_by`). SPEC:310 and Q55: add the foreign key
  `items.request_id → requests(id)` now. `num` has no UNIQUE constraint (Q29); default from sequence `request_number_seq`.
- SPEC:430-436 `Request` type (every field name; `attachmentCount`, `commentCount`; `convertedTo: Id | null`).
- SPEC:515-520 routes and who may call. SPEC:580 `reassign`, SPEC:584 `pipeline`, SPEC:597 "Requests: everyone may create;
  change and delete need `pipeline`."
- SPEC:464 every write: structured history (`record_type = 'requests'`), `updatedAt`, `updatedBy`, notifications, one transaction;
  PATCH changes only the fields in the body.

## 2. Decisions (recorded in DECISIONS.md by the main session)
1. **Goal on a request** until slice 6: only `"_adhoc"` (`is_ad_hoc = true`) or `null` ("No goal"); `goal_id` stays NULL with no
   foreign key, as Q55 does for items. Any other goalId answers 400.
2. **commentCount** counts rows of `comments` with `record_type = 'requests'` (zero until slice 7 adds the Discussion).
   **attachmentCount** counts not-deleted attachments of the request.
3. **completedAt** is set by the server, never sent: a move to stage `done` sets it to now when it is empty (L:1572); a PATCH of
   `completedOn` with a date sets it to now when empty, and clearing `completedOn` clears it (L:3785).
4. **Delete** is a soft delete (`deleted_at`, `deleted_by`); deleted requests leave every list and `GET /api/requests/:id` answers 404.
   The trash list and Restore come with slice 8. Confirm text (L:1790): title "Delete this?", body "It goes to the trash for 30 days.
   You can restore it from Settings → Data & backups.", button "Delete".
5. **Undo of request moves** (legacy toast with Undo, L:1585): not built. The spec names `expectedUpdatedAt` only for items (BLOCKED row).
6. **Brief**: shown read-only; "Draft brief" (AI) is Wave 3 (F53). Empty text "No brief yet." (L:1985).
7. **Drawer stage "In work"** button and a Kanban drop on "In work" open "Convert to work" when the request has no linked work
   (L:2888). In 5-1 (before convert exists) the button sets the stage directly, as legacy's drawer does.
8. **Converting twice** is refused: 409 "This request is already in work." (legacy hides the button, L:1980).
9. **Convert** needs `actType` (SPEC:519; the spec adds activity type and quantity to the legacy modal). Defaults copy L:2056-2058:
   Project when `reqType` matches `video|landing|ads|event|webfix|print|deck|photo|email`, else One-off task; template by
   `{video, landing, ads, event, blog, case→blog, social}` else `quick`; content type by `{blog→blog, case→case_study,
   social→social_post, video→video, landing→landing_page, email→email}`; owner = assignee; goal = request goal; due = neededBy;
   start = today (India). Work type map L:2070. Description L:2069 (purpose, details, "Brief:\n"+brief, "Requested by X for Y",
   joined by blank lines). Links and files are copied as new attachment rows of the item with the same `storage_key` (013 allows it).
   Request: `stage: 'converted'`, `convertedTo`, `goalId` = chosen goal, `assignee` = owner, or the old assignee when no owner.
   History action `converted` on the request (SPEC:325) and `created` on the item. Notification to the owner, kind `assigned`,
   "assigned you (from a pipeline request): <title>" (L:2077). A project with a template gets milestones as `POST /api/items` does.
10. **Approve closes the linked request** (F5, replaces DEC:14): inside the approve transaction, when the item has `requestId` and the
    request is not `done`: `stage: 'done'`, `completedAt` now, `completedOn` today (India), history action `delivered`, by the approver.
11. **Badge** = number of not-deleted requests with stage `new` (L:1486); the brand filter does not change it (legacy).
12. **Permission messages** (legacy, L:3660-3664, L:3686, ASK = " Ask Priyanka or Amit."): 403 "Your role cannot change pipeline
    requests. Ask Priyanka or Amit." (PATCH, convert, links, files without `pipeline`); 403 "Only Priyanka or Amit can assign requests."
    (an `assignee` change without `reassign`; checked first); 403 "Your role cannot delete requests. Ask Priyanka or Amit."; convert
    with an owner other than self without `reassign`: the existing item message "Only Priyanka or Amit can assign or reassign work.".
13. **Not found / bad id**: 404 "Request not found."; 400 "The request id must be a whole number." (same style as members, SPEC:475).
14. **Text limits**: title 1-300, requester/account 200, purpose/details/brief 20,000, deliverableUrl 2,000 and must be http(s)
    (same rule as item links, DEC on javascript: links). Unknown list ids (reqType, brand, salesperson) answer 400, as items do.
15. **Old declined/converted**: hidden when stage is `declined` or `converted` and `updatedAt` is older than 30 days, unless the chip
    "Show old declined and converted" is on (L:2861). Done in the browser on the full list.
16. **Prefs keys** (opaque to the server, legacy names): `plView` (`kanban` default, or `list`), `plBy` (`stage` default),
    `plSort`/`plDir` for List sort.

## 3. Contract (packages/shared)
- `RequestSchema` = SPEC:430-436 exactly. `RequestDetailSchema` = Request & `{ attachments: Attachment[]; history: HistoryEntry[] }`.
- `RequestCreateSchema` (strict) = `{ title, reqType?, brand?, requester?, account?, neededBy?, priority, assignee?, goalId?, purpose?, details? }`.
  `goalId` is `"_adhoc" | null`. An assignee other than null needs no permission on create (everyone may add, SPEC:517).
- `RequestUpdateSchema` (strict, at least one field) = SPEC:518 field list.
- `RequestConvertSchema` (strict) = SPEC:519. Response `{ item: ItemDetail, request: Request }`.
- `HistoryEntry` lists for requests come from `record_history` with `record_type = 'requests'`.
- Notifications on create (L:2051): kind `request`, "new request: <title>", to every active admin and the assignee (not the caller);
  kind `mention` to people @named in details. On PATCH of `assignee` to someone: kind `assigned`, "assigned you the request: <title>" (L:1586).
- Status codes: 201 for POST create, 200 otherwise; 400 validation in the existing `"<field>: <message>"` style.

## 4. Screen (exact accessible names; the frontend says so if it must differ)
**Menu**: "Pipeline" with a count badge (hidden at zero), like the Review queue badge.

**Page header** (L:2864): kicker "Marketing work requests", title "Pipeline", text "Sales asks for videos, landing pages, posts and
more. Review each request, then convert it into a project or a work plan task. Later this fills in from the Vector sales app.",
button "+ New request". Stats (L:2865), each a tile: "New", "Reviewing", "Accepted", "On hold", "In work", "Past needed-by"
(needed by before today, India, and stage new/review/accepted/hold).

**Toolbar**: view switch "Kanban" / "List" (5-3 adds Kanban; 5-1 shows List only and keeps `plView` = `list` until then), in Kanban a
select "Kanban by"; select "Request type" (first option "All request types"); the existing filter bar with Search, Person,
Brand, Goal, chip "Mine", chip "Show old declined and converted" (no Overdue chip, no Work type).

**Empty** (L:2870): heading "No requests yet", text "When sales needs a new video, landing page, social post or brochure, add it
here with who asked, for which customer and by when. The team reviews it and converts it into work.", button "+ New request".

**List** (L:2873-2882), sortable headers: "ID" (REQ-0001), "Request", "Type", "Stage", "Brand", "Requested by", "Customer",
"Needed by", "Assigned", "Completed", "Added". Click a row opens the drawer. No bulk select.

**New request modal** (L:2036-2046): dialog "New marketing work request"; fields "What is needed", "Request type" (first option
"Choose a type"), "Brand" ("No brand"), "Requested by", "Customer / account", "Needed by", "Priority" (default Medium), "Assign to"
("Not assigned yet"), "Goal" ("No goal", "Ad hoc / business as usual"), "Purpose and audience", "Details and specs" (@ mentions);
buttons "Cancel", "Add to pipeline". Empty title: "Say what is needed first." and no request. After save: toast "Added to the
pipeline", the drawer opens.

**Request drawer** (L:1976-1990): dialog named "Edit" as the item drawer; kicker "REQ-0001 · Pipeline request · <type name or
Request>"; Title field "Title"; "⋯" menu "More actions" with "Copy link" and "Delete (30-day trash)"; section "Stage" with one
button per stage (pressed state on the current one). 5-2: banner "In work as <title> · <kind> · owner <name> · <status>" or button
"Convert to work…" with text "Creates a project or a one-off work plan task, linked back to this request.". Fields: "Request type",
"Brand", "Priority", "Salesperson" ("Choose a salesperson"), "Requested by (notes)", "Customer / account", "Needed by", "Assigned to"
("Not assigned"), "Goal", "Source" (read-only: "Entered by hand" or "Vector sales app"), "Deliverable link", "Completed on";
"Purpose and audience", "Details and specs"; section "Creative brief"; History. Saves as you go, like the item drawer.

**Convert modal** (5-2, L:2059-2063): dialog "Convert to work"; the request title; pressed buttons "Project (with milestones)" /
"One-off task in the work plan"; "Owner", "Goal", "Template" ("No template") and "Start" (project only), "Due", "Content type"
("Not a content piece"), "Activity type", "Quantity"; buttons "Cancel", "Create and link". No goal: "Pick a goal, or Ad hoc /
business as usual.". After save: toast "Created <project|one-off task> and linked it to the request", the item drawer opens.
Item drawer (L:1928): "From pipeline request: <title button> · requested by <requester or sales>".

**Kanban** (5-3): columns per grouping; Stage uses the seven stage labels with Declined folded; Request type and Brand add a folded
"No type" / "No brand"; Assigned to adds a folded "Not assigned"; Priority Urgent/High/Medium/Low; Needed by "Past date", "This week",
"Next week", "Later", "No date" (L:5021-5022, India weeks from Monday). Card (L:5205-5216): "REQ-0001 <title>", priority tag for
urgent/high, stage, type, brand, assignee or "Not assigned", needed-by chip, "From <requester> · <account>" or "No requester yet",
and "→ <Kind>: <status>" when converted. Drop on a Needed by bucket sets a date like the item Due buckets do in slice 4.

## 5. Security checklist (see `.claude/agents/backend.md`)
Server-side permission on every write; strict Zod bodies; whole-number ids; parameterised SQL; http(s) only for deliverableUrl;
text limits; one transaction per action; no request data from another record leaks into a 404 answer; e2e covers a member
without `pipeline` and an unlinked account.

## 6. Part 5-4 details (request files and links, F25)
- Routes (SPEC:506-508): `POST /api/requests/:id/links` `{ url, label? }`, `POST /api/requests/:id/files` (multipart field `file`, one file ≤ 20 MB, DEC 2026-12-08), `PATCH /api/attachments/:attachmentId` `{ deleted }` for an attachment of a request. Who may call: `pipeline` (403 "Your role cannot change pipeline requests. Ask Priyanka or Amit."). `GET /api/files/:id` downloads a request's file like an item's (signed in).
- Same rules, limits and messages as the item routes in `item-attachments.ts` (http(s) only links, size limit, "Choose a file to upload.", undo check with `updated_at`). A deleted or unknown request answers 404 "Request not found.".
- History on the request (`record_type = 'requests'`), like items write for links and files; `attachmentCount` on `Request` counts them.
- Screen: the request drawer gets the same "Files & links" section the item drawer has (`FilesSection.tsx`), placed after "Creative brief" and before History (L:1986 `filesSec(x)`), with the same labels: "Add link", "Upload file (up to 20 MB)", remove with Undo.
- Copied files (5-2 convert) share a `storage_key`: removing the request's file must not touch the item's copy.
