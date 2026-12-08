import { TrashEntrySchema, type ItemDetail, type OkResult, type TrashEntry } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { findItemDetail, lockItemById, lockOwnItem, refusals, writeHistory, type Actor, type ItemRefusal } from "./items";

// The refusal of the restore route for an item that is not in the trash. The artifact has no such message, so it is ours.
const notInTrash = { statusCode: 404, error: "This is not in the trash." } satisfies ItemRefusal;

// Duplicates an item (F28, legacy dup) under the owner rule of the original, in one transaction. The copy is a fresh
// to-do: see copyItemRow for what is reset. Its live sub-tasks and milestones are copied not done, its live links and
// files are copied (file rows share the stored file), and so are its helpers and the live items it waits on.
// The copy's only history line is "Duplicated from <title>". No one is notified.
export async function duplicateItem(db: DbWithTransactions, id: number, actor: Actor): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const original = await lockOwnItem(transaction, id, actor);
    if ("statusCode" in original) return original;
    const copyId = await copyItemRow(transaction, id, actor.memberId);
    await copyItemParts(transaction, id, copyId);
    await writeHistory(transaction, copyId, actor.memberId, "duplicated", "duplicatedFrom", null, { id, title: original.title });
    return (await findItemDetail(transaction, copyId)) as ItemDetail;
  });
}

// Adds the copy's items row: the title gets " (copy)", the original shortened so the copy keeps the 200 character
// limit (Q57); status, health, approval, done time, review ask and note,
// the first due date, escalation, the published link and date are reset, so the copy never counts as approved or
// published work. Leaving Waiting also clears blocked and blockedSince, as a status change does (statusEffects).
// The content stage starts at Planned when a content type is set. Every other field is copied. Returns the new id.
async function copyItemRow(db: Db, id: number, createdBy: number): Promise<number> {
  const result = await db.query(
    `INSERT INTO items (kind, title, status, priority, owner_id, work_type, brand, initiative, goal_id, is_ad_hoc,
       cadence, active, start_date, due_date, description, deliverables, content_type, channel, publish_date,
       content_stage, request_id, activity_type, quantity, block_note, block_who, block_dept, block_eta,
       archived, demo, source, sort_order, extra, created_by, updated_by)
     SELECT kind, left(title, 193) || ' (copy)', 'todo', priority, owner_id, work_type, brand, initiative, goal_id, is_ad_hoc,
       cadence, active, start_date, due_date, description, deliverables, content_type, channel, publish_date,
       CASE WHEN content_type IS NULL THEN NULL ELSE 'planned' END, request_id, activity_type, quantity,
       block_note, block_who, block_dept, block_eta, archived, demo, source, sort_order, extra, $2, $2
     FROM items WHERE id = $1
     RETURNING id`,
    [id, createdBy],
  );
  return Number(result.rows[0].id);
}

// Copies the parts of an item to its copy: live sub-tasks and milestones (not done), live links and files
// (the same stored file), helpers, and the items it waits on that are not deleted.
async function copyItemParts(db: Db, id: number, copyId: number) {
  await db.query(
    `INSERT INTO subtasks (item_id, text, owner_id, due_date, sort_order)
     SELECT $2, text, owner_id, due_date, sort_order FROM subtasks WHERE item_id = $1 AND NOT deleted ORDER BY id`,
    [id, copyId],
  );
  await db.query(
    `INSERT INTO milestones (item_id, name, date, offset_days, sort_order)
     SELECT $2, name, date, offset_days, sort_order FROM milestones WHERE item_id = $1 AND NOT deleted ORDER BY id`,
    [id, copyId],
  );
  await db.query(
    `INSERT INTO attachments (record_type, record_id, kind, url, label, name, storage_key, size_bytes, content_type,
       created_at, created_by)
     SELECT 'items', $2, kind, url, label, name, storage_key, size_bytes, content_type, created_at, created_by
     FROM attachments WHERE record_type = 'items' AND record_id = $1 AND NOT deleted ORDER BY id`,
    [id, copyId],
  );
  await db.query("INSERT INTO item_helpers (item_id, member_id) SELECT $2, member_id FROM item_helpers WHERE item_id = $1", [
    id,
    copyId,
  ]);
  await db.query(
    `INSERT INTO item_dependencies (item_id, depends_on_id)
     SELECT $2, depends_on_id FROM item_dependencies
     JOIN items ON items.id = depends_on_id AND items.deleted_at IS NULL
     WHERE item_id = $1`,
    [id, copyId],
  );
}

// Moves an item to the trash (F28, legacy trashRec): sets deletedAt and deletedBy, marks it changed and writes
// "Moved to trash", in one transaction. The route checks `delete`; there is no owner rule (spec section 5).
export async function deleteItem(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockItemById(transaction, id);
    if (!item) return refusals.notFound;
    await transaction.query(
      "UPDATE items SET deleted_at = now(), deleted_by = $2, updated_at = now(), updated_by = $2 WHERE id = $1",
      [id, actor.memberId],
    );
    await writeHistory(transaction, id, actor.memberId, "deleted", null, null, null);
    return { ok: true } as const;
  });
}

// Restores an item from the trash (F28, legacy restoreTrash); the route checks `delete`, as for deleting.
// It clears deletedAt and deletedBy, marks it changed and writes "Restored from trash", in one transaction.
// Only the deletion is undone, so no later change is overwritten (spec: restore from trash).
// Items deleted more than 30 days ago are refused, as the trash list does not show them.
export async function restoreItem(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    if (!(await lockItemInTrash(transaction, id))) return notInTrash;
    await transaction.query(
      "UPDATE items SET deleted_at = NULL, deleted_by = NULL, updated_at = now(), updated_by = $2 WHERE id = $1",
      [id, actor.memberId],
    );
    await writeHistory(transaction, id, actor.memberId, "restored", null, null, null);
    return { ok: true } as const;
  });
}

// Locks an item's row whether it is deleted or not, then tells whether it is in the trash: deleted in the last
// 30 days. The lock waits for a purge or another restore of the same item, so each happens once.
async function lockItemInTrash(db: Db, id: number): Promise<boolean> {
  const result = await db.query(
    "SELECT deleted_at > now() - interval '30 days' AS in_trash FROM items WHERE id = $1 FOR UPDATE",
    [id],
  );
  return result.rows[0]?.in_trash === true;
}

// Lists the trash (F28, GET /api/trash): the items deleted in the last 30 days, the newest deletion first.
export async function listTrash(db: Db): Promise<TrashEntry[]> {
  const result = await db.query(
    `SELECT id, title, deleted_at, deleted_by FROM items
     WHERE deleted_at > now() - interval '30 days' ORDER BY deleted_at DESC, id DESC`,
  );
  return result.rows.map((row) =>
    TrashEntrySchema.parse({ type: "items", id: row.id, title: row.title, at: (row.deleted_at as Date).toISOString(), by: row.deleted_by }),
  );
}
