# Brief: slice 2e, item menu and undo (F28, F48)

Written by the main session for every agent. docs/SPEC.md stays the source of truth: check field names there.
Facts and line numbers come from the research draft (spec `SPEC:`, legacy `L:`, decisions `DEC:` = docs/DECISIONS.md).

Two pull requests, built in this order:
- **2e-1 `feat/item-menu`**: F28, the ⋯ menu, soft delete, trash routes, the trash purge job, and hiding deleted items from `dependsOn`.
- **2e-2 `feat/undo`**: F48, guarded undo (Q44) for the item-level changes legacy can undo in slices 2a–2e.
  Stacked on 2e-1 if 2e-1 is waiting for the person.

No new library. No migration: `items` already has `deleted_at`, `deleted_by`, `updated_at`, `archived`, `demo` (008:47-57).

## Spec that applies
- F28 (SPEC:58): Duplicate, Turn into a project / one-off task, Copy link, Archive / Restore, Delete (30-day trash); admin: Mark as DEMO / real. Duplicate resets done flags, log, check-ins and history. Delete moves to trash, restorable 30 days, purged by a job at `jobs.trashPurge`. DEMO kept (Q8).
- F48 (SPEC:78): Undo writes the old value back; refused with 409 if the record changed since (Q44).
- Undo paragraph (SPEC:466): an undo is a normal PATCH/PUT/restore that also sends `expectedUpdatedAt`; compared with the stored `updated_at` inside the transaction; 409 `{ error: "This was changed by someone else after your change, so it cannot be undone." }`.
- Routes (SPEC:489-492, 544-545): PATCH `/api/items/:id` accepts `kind`, `archived`, `demo`; POST `/api/items/:id/duplicate` `{}` → `ItemDetail` (owner rule); DELETE `/api/items/:id` → `{ ok: true }` (`delete`); GET `/api/trash` → `{ type, id, title, at, by }[]` (last 30 days, signed in); POST `/api/trash/:type/:id/restore` `{}` → `{ ok: true }` (same permission as deleting).
- Jobs (SPEC:552, 349): trash purge, records with `deleted_at` older than 30 days, default 02:00 daily India time.
- Restore clears `deleted_at` and does not overwrite later changes (SPEC:628).
- Permissions (SPEC section 6): DEMO labels are admin only (SPEC:591).

## Decisions (the main session records these in DECISIONS.md)
1. **Trash `type`** is `"items"` (legacy `coll`). Only items until slices 5 and 6.
2. **Restore needs no `expectedUpdatedAt`.** A deleted item cannot be written by anyone (every write locks with `deleted_at IS NULL`), so restore cannot overwrite a later change. The body stays `{}` as SPEC:545.
3. **Undo of a removed sub-task, milestone or attachment needs no `updatedAt`.** Removed rows can only be restored (2c/2d review fix), so nobody can change them in between. The existing `deleted: false` undo is already safe. This closes the DEC lines that deferred it to 2e. No `updatedAt` is added to `Subtask`, `Milestone` or `Attachment` (the spec does not name it).
4. **Undo check precision:** compare at milliseconds (`date_trunc('milliseconds', updated_at)` against the sent timestamp), because the API sends milliseconds and PostgreSQL stores microseconds.
5. **Trash list screen and `POST /api/demo/trash-all`** belong to slice 8 (F46), not 2e. The routes GET `/api/trash` and the restore route are built in 2e-1 (restore is needed for the Delete undo).
6. **Delete confirm text:** "It goes to the trash for 30 days." (legacy adds "You can restore it from Settings → Data & backups.", a screen that comes in slice 8).
7. **Delete and restore history:** "Moved to trash" / "Restored from trash" (legacy writes none; the spec says every write is in history).
8. **Duplicate** (permission: owner rule on the source, SPEC:491, not legacy's create check):
   - Title + " (copy)". `status` todo, `health` null, no `lastCheck`, new history with one line "Duplicated from <original title>". `createdBy`/`updatedBy` = the caller.
   - Reset as well, because a fresh to-do must not count as approved or published work: `approvedAt`, `approvedBy`, `doneAt`, review ask/note/at/by, `dueReq`, `dueHist` (and the first due), `escalatedAt`, `cstage` (to `planned` if a content type is set, else null), `publishedUrl`, `publishedOn`.
   - Copied: every other field, live sub-tasks and milestones (`done` false, `doneAt` null), live links and files (file rows share the stored file), `dependsOn`, helpers, owner, order, archived, demo.
   - Removed sub-tasks, milestones and attachments are not copied. No notification. The web opens the copy.
9. **Turn into:** task ↔ project only (no routines), copying legacy (L:1796). Only `kind` changes; milestones stay stored and show only on projects. History "Changed to Project" / "Changed to One-off task". Owner rule.
10. **Archive / Restore from archive:** owner rule, then the `delete` permission, refusal "Only Priyanka or Amit can archive work." (L:3670). History "Archived" / "Restored from archive".
11. **DEMO:** admin only (403 otherwise). History "Marked as DEMO / placeholder" / "DEMO label removed". A "DEMO" tag shows next to the title in the Work plan list and in the drawer header.
12. **Delete:** `delete` permission only, no owner rule (SPEC:492, L:1681-1687). Refusal "Only Priyanka or Amit can delete work." Sets `deleted_at`, `deleted_by`, bumps `updated_at`.
13. **Deleted items in `dependsOn`:** `Item.dependsOn` lists only items not deleted. A PATCH of `dependsOn` replaces only the live ones; rows pointing at deleted items stay, so a restored item is waited on again. (Closes the 2d decision left for 2e.)
14. **Purge job:** in one transaction, for items deleted more than 30 days ago, delete their sub-tasks, milestones, attachments, dependency rows (both directions), due changes, date-change requests, comments and history rows, then the items. Stored files are removed from storage after the commit, only when no remaining attachment uses the same storage key. Notifications are left (they carry no foreign key; the Inbox in slice 7 handles missing items). Scheduler: copy blocker-escalation.ts, sharing its India-time helpers in one small module rather than duplicating them. It must be safe to run twice and with two server processes.
15. **Undo (2e-2)** covers, as legacy does in slices 2a–2e:
    - drawer Status buttons: toast "<title> · Status: <old> → <new>", Undo = PATCH `{ status: old, expectedUpdatedAt }`, history "Status undone";
    - drawer content-stage buttons: toast "<title> · Content stage: <old> → <new>", Undo = PATCH `{ cstage: old, expectedUpdatedAt }`, history "Content stage undone";
    - review queue Approve: toast "Approved <title>", Undo = PATCH `{ status: "review", expectedUpdatedAt }`, history "Approval undone". Needs `approve`. It also clears `approvedAt`, `approvedBy` and `doneAt`, so the Output dashboard does not count it (legacy left them set, a bug);
    - Archive / Restore from archive: toast "Archived <title>" / "Restored <title>", Undo = PATCH `{ archived: !v, expectedUpdatedAt }`, history "Archive undone";
    - Delete: toast "Moved to trash: <title>", Undo = POST `/api/trash/items/:id/restore`, then toast "Restored <title>" (no Undo).
    `expectedUpdatedAt` is the `updatedAt` of the answer to the change being undone. When it is sent, the history line is "<Label> undone" instead of the usual "old → new" line.
    Not undoable, as legacy: a member's Done that became "submit for review", Duplicate, Turn into, DEMO, field edits.

## Screen (accessible names; the frontend uses these exactly)
- ⋯ button: "More actions" (exists). Menu `role="menu"`, items `role="menuitem"`, in this order:
  "Duplicate"; "Turn into a project" (tasks) or "Turn into a one-off task" (projects), none on routines; "Copy link" (exists);
  "Archive" or "Restore from archive"; separator; "Delete (30-day trash)"; for admins, separator then
  "Mark as DEMO / placeholder" or "Mark as real data (remove DEMO label)".
- Every member sees every entry except DEMO (admin only); the server refuses with its message, shown as a toast.
- Delete confirm: `role="dialog"` named "Delete this?", text "It goes to the trash for 30 days.", buttons "Cancel" and "Delete".
  After deleting, the drawer closes and the item leaves the list.
- Duplicate opens the copy's drawer; no toast.
- Archive closes nothing; the drawer kicker shows " · Archived" (exists); the list hides archived items.
- DEMO tag: text "DEMO" next to the title (list row and drawer header).
- Toast: `role="status"` with button "Undo" (exists); 10 s with Undo, 3.6 s without (exists).
- Undo refused: the toast shows the server's 409 text.

## Security checklist items that apply
- Every new route and field: owner rule or permission checked on the server, in the same transaction as the write.
- Removed rows (deleted items): never readable or editable except to restore. Check every read: list, detail, history feed,
  review queue, downloads, escalation job, `dependsOn`, "Holding up".
- Ids from input: positive 32-bit integers (`RecordIdSchema`), including `:id` and `:type` in the trash routes.
- Server jobs: retried after a failed run; safe with two server processes (lock rows, `FOR UPDATE SKIP LOCKED` or re-check); safe to run twice.
- File removal: storage keys only from the database, never from input; never remove a key still in use.

## Tests the tester writes (e2e, against legacy behaviour)
2e-1: each menu entry (labels per kind and role), Duplicate result and reset fields, Turn into both ways, Archive/Restore and the list,
Delete confirm, a member refused Delete and Archive, DEMO admin only and its tag, trash list API and restore.
2e-2: each undo in "Decisions 15", and the 409 when someone else changed the item in between (second user through the API).
