import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import type { FileStorage } from "./file-storage";

// Purges the items deleted more than 30 days ago (F28, spec section 5 server jobs). In one transaction it deletes
// their sub-tasks, milestones, links and files, dependency rows (both directions), helpers, due changes, date change
// requests, comments and history, then the items. Rows locked by a restore or by another server running the purge
// are skipped, so two servers never purge the same item. After the commit each stored file of a purged item is
// removed, unless another attachment row still uses its key. Running it twice purges nothing the second time.
// Notifications stay: they have no foreign key, and the Inbox (slice 7) handles missing items. Returns the purged ids.
export async function purgeTrash(db: DbWithTransactions, storage: FileStorage): Promise<number[]> {
  const purged = await runInTransaction(db, async (transaction) => {
    const expired = await transaction.query(
      "SELECT id FROM items WHERE deleted_at < now() - interval '30 days' ORDER BY id FOR UPDATE SKIP LOCKED",
    );
    const itemIds = expired.rows.map((row) => Number(row.id));
    const files = await transaction.query(
      `SELECT DISTINCT storage_key FROM attachments
       WHERE record_type = 'items' AND record_id = ANY($1::int[]) AND storage_key IS NOT NULL`,
      [itemIds],
    );
    await deleteItemsAndParts(transaction, itemIds);
    return { itemIds, storageKeys: files.rows.map((row) => String(row.storage_key)) };
  });
  for (const storageKey of purged.storageKeys) {
    if (!(await isStorageKeyInUse(db, storageKey))) await storage.remove(storageKey);
  }
  return purged.itemIds;
}

// Deletes the items and every row that belongs to them, children first so no foreign key is left pointing at them.
async function deleteItemsAndParts(db: Db, itemIds: number[]) {
  const statements = [
    "DELETE FROM subtasks WHERE item_id = ANY($1::int[])",
    "DELETE FROM milestones WHERE item_id = ANY($1::int[])",
    "DELETE FROM attachments WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM item_dependencies WHERE item_id = ANY($1::int[]) OR depends_on_id = ANY($1::int[])",
    "DELETE FROM item_helpers WHERE item_id = ANY($1::int[])",
    "DELETE FROM due_changes WHERE item_id = ANY($1::int[])",
    "DELETE FROM date_change_requests WHERE item_id = ANY($1::int[])",
    "DELETE FROM comments WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM record_history WHERE record_type = 'items' AND record_id = ANY($1::int[])",
    "DELETE FROM items WHERE id = ANY($1::int[])",
  ];
  for (const statement of statements) await db.query(statement, [itemIds]);
}

// Tells whether any attachment row, removed or not, still uses a stored file's key: a removed link or file
// can be restored, and a duplicated item shares its original's files.
async function isStorageKeyInUse(db: Db, storageKey: string): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM attachments WHERE storage_key = $1 LIMIT 1", [storageKey]);
  return result.rows.length > 0;
}
