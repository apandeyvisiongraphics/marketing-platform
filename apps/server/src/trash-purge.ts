import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import type { FileStorage } from "./file-storage";
import { writeHistory } from "./items";
import { writeRequestHistory } from "./requests";

// The ids of the records one purge removed, by type.
type PurgedRecords = { items: number[]; goals: number[]; requests: number[] };

// Purges the items, requests and goals deleted more than 30 days ago (F28, F46, spec section 5 server jobs), in one
// transaction: items first, then requests, then goals, each with every row that belongs to it (see the delete
// functions below). Links to a purged item, request or goal from records that stay are cleared first, each with a history
// line by no one (a server job), so no foreign key points at a purged row (DECISIONS 2026-12-09). Rows locked by a
// restore or by another server running the purge are skipped, so two servers never purge the same record. After the
// commit each stored file of a purged item or request is removed, unless another attachment row still uses its key;
// a file that cannot be removed is logged and left, and the others are still removed. Running it twice purges nothing
// the second time. Notifications stay: they have no foreign key, and the Inbox handles missing records.
export async function purgeTrash(db: DbWithTransactions, storage: FileStorage, log: ErrorLog): Promise<PurgedRecords> {
  const purged = await runInTransaction(db, async (transaction) => {
    const records: PurgedRecords = {
      items: await lockExpiredRecords(transaction, "items"),
      requests: await lockExpiredRecords(transaction, "requests"),
      goals: await lockExpiredRecords(transaction, "goals"),
    };
    const files = await transaction.query(
      `SELECT DISTINCT storage_key FROM attachments WHERE storage_key IS NOT NULL
         AND ((record_type = 'items' AND record_id = ANY($1::int[])) OR (record_type = 'requests' AND record_id = ANY($2::int[])))`,
      [records.items, records.requests],
    );
    await deleteItemsAndParts(transaction, records.items);
    await deleteRequestsAndParts(transaction, records.requests);
    await deleteGoalsAndParts(transaction, records.goals);
    return { records, storageKeys: files.rows.map((row) => String(row.storage_key)) };
  });
  for (const storageKey of purged.storageKeys) await removeUnusedFile(db, storage, storageKey, log);
  return purged.records;
}

// Where the purge reports a stored file it could not remove: the server's logger.
type ErrorLog = { error: (details: object, message: string) => void };

// Locks the rows of one table deleted more than 30 days ago, skipping rows another transaction holds, and returns
// their ids.
async function lockExpiredRecords(db: Db, table: keyof PurgedRecords): Promise<number[]> {
  const expired = await db.query(
    `SELECT id FROM ${table} WHERE deleted_at < now() - interval '30 days' ORDER BY id FOR UPDATE SKIP LOCKED`,
  );
  return expired.rows.map((row) => Number(row.id));
}

// Removes a purged record's stored file unless an attachment row still uses its key. A failure is logged with the key
// and does not stop the purge; the file then stays in storage, because its rows are already gone.
async function removeUnusedFile(db: Db, storage: FileStorage, storageKey: string, log: ErrorLog) {
  try {
    if (!(await isStorageKeyInUse(db, storageKey))) await storage.remove(storageKey);
  } catch (error) {
    log.error({ err: error, storageKey }, "Could not remove a purged file from storage");
  }
}

// Deletes the items and every row that belongs to them, children first so no foreign key is left pointing at them.
// Requests converted into them, deleted or not, first lose the link, with the history line "Converted to: <id> → —".
async function deleteItemsAndParts(db: Db, itemIds: number[]) {
  const unlinked = await db.query(
    `UPDATE requests SET converted_item_id = NULL, updated_at = now(), updated_by = NULL
     FROM (SELECT id, converted_item_id FROM requests WHERE converted_item_id = ANY($1::int[]) FOR UPDATE) AS before
     WHERE requests.id = before.id RETURNING requests.id, before.converted_item_id`,
    [itemIds],
  );
  for (const row of unlinked.rows) {
    await writeRequestHistory(db, Number(row.id), null, "updated", "convertedTo", Number(row.converted_item_id), null);
  }
  const statements = [
    "DELETE FROM subtasks WHERE item_id = ANY($1::int[])",
    "DELETE FROM milestones WHERE item_id = ANY($1::int[])",
    "DELETE FROM attachments WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM item_dependencies WHERE item_id = ANY($1::int[]) OR depends_on_id = ANY($1::int[])",
    "DELETE FROM item_helpers WHERE item_id = ANY($1::int[])",
    "DELETE FROM due_changes WHERE item_id = ANY($1::int[])",
    "DELETE FROM date_change_requests WHERE item_id = ANY($1::int[])",
    "DELETE FROM checkin_entries WHERE item_id = ANY($1::int[])",
    "DELETE FROM routine_log WHERE item_id = ANY($1::int[])",
    "DELETE FROM comments WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM record_history WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM items WHERE id = ANY($1::int[])",
  ];
  for (const statement of statements) await db.query(statement, [itemIds]);
}

// Deletes the requests with their links, files, comments and history. Items converted from them, deleted or not,
// first lose the link, with the history line "Pipeline request: <id> → —".
async function deleteRequestsAndParts(db: Db, requestIds: number[]) {
  const unlinked = await db.query(
    `UPDATE items SET request_id = NULL, updated_at = now(), updated_by = NULL
     FROM (SELECT id, request_id FROM items WHERE request_id = ANY($1::int[]) FOR UPDATE) AS before
     WHERE items.id = before.id RETURNING items.id, before.request_id`,
    [requestIds],
  );
  for (const row of unlinked.rows) {
    await writeHistory(db, Number(row.id), null, "updated", "requestId", Number(row.request_id), null);
  }
  const statements = [
    "DELETE FROM attachments WHERE record_type = 'requests' AND record_id = ANY($1::int[])",
    "DELETE FROM comments WHERE record_type = 'requests' AND record_id = ANY($1::int[])",
    "DELETE FROM record_history WHERE record_type = 'requests' AND record_id = ANY($1::int[])",
    "DELETE FROM requests WHERE id = ANY($1::int[])",
  ];
  for (const statement of statements) await db.query(statement, [requestIds]);
}

// Deletes the goals with their KPI links, comments and history. Items and requests linked to them, deleted or not,
// first lose the goal, with the history line "Goal: Goal <id> → No goal".
async function deleteGoalsAndParts(db: Db, goalIds: number[]) {
  for (const table of ["items", "requests"] as const) {
    const unlinked = await db.query(
      `UPDATE ${table} SET goal_id = NULL, updated_at = now(), updated_by = NULL
       FROM (SELECT id, goal_id FROM ${table} WHERE goal_id = ANY($1::int[]) FOR UPDATE) AS before
       WHERE ${table}.id = before.id RETURNING ${table}.id, before.goal_id`,
      [goalIds],
    );
    for (const row of unlinked.rows) {
      const write = table === "items" ? writeHistory : writeRequestHistory;
      await write(db, Number(row.id), null, "updated", "goalId", Number(row.goal_id), null);
    }
  }
  const statements = [
    "DELETE FROM goal_kpis WHERE goal_id = ANY($1::int[])",
    "DELETE FROM comments WHERE record_type = 'goals' AND record_id = ANY($1::int[])",
    "DELETE FROM record_history WHERE record_type = 'goals' AND record_id = ANY($1::int[])",
    "DELETE FROM goals WHERE id = ANY($1::int[])",
  ];
  for (const statement of statements) await db.query(statement, [goalIds]);
}

// Tells whether any attachment row, removed or not, still uses a stored file's key: a removed link or file
// can be restored, and a duplicated item shares its original's files.
async function isStorageKeyInUse(db: Db, storageKey: string): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM attachments WHERE storage_key = $1 LIMIT 1", [storageKey]);
  return result.rows.length > 0;
}
