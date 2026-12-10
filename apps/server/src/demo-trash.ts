import type { DemoTrashAllResult } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { writeGoalHistory } from "./goals";
import { writeHistory } from "./items";
import { writeRequestHistory } from "./requests";

// Moves every DEMO item, goal and request that is not deleted to the trash (F46, legacy demodel), in one transaction,
// as their own deletes do: deletedAt and deletedBy set, marked changed, and a "deleted" history line each. The route
// checks the caller is an admin. KPIs are not moved: the minimal kpis table has no DEMO label or trash yet (Q39).
// Returns how many records were moved.
export async function trashAllDemoRecords(db: DbWithTransactions, memberId: number): Promise<DemoTrashAllResult> {
  return runInTransaction(db, async (transaction) => {
    const itemIds = await trashDemoRows(transaction, "items", memberId);
    for (const id of itemIds) await writeHistory(transaction, id, memberId, "deleted", null, null, null);
    const goalIds = await trashDemoRows(transaction, "goals", memberId);
    for (const id of goalIds) await writeGoalHistory(transaction, id, memberId, "deleted", null, null, null);
    const requestIds = await trashDemoRows(transaction, "requests", memberId);
    for (const id of requestIds) await writeRequestHistory(transaction, id, memberId, "deleted", null, null, null);
    const result: DemoTrashAllResult = { trashed: itemIds.length + goalIds.length + requestIds.length };
    return result;
  });
}

// Soft-deletes the DEMO rows of one table that are not deleted yet and returns their ids. The update locks each row,
// so a record deleted by someone else at the same moment is deleted once.
async function trashDemoRows(db: Db, table: "items" | "goals" | "requests", memberId: number): Promise<number[]> {
  const result = await db.query(
    `UPDATE ${table} SET deleted_at = now(), deleted_by = $1, updated_at = now(), updated_by = $1
     WHERE demo AND deleted_at IS NULL RETURNING id`,
    [memberId],
  );
  return result.rows.map((row) => Number(row.id));
}
