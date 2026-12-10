import { TrashEntrySchema, type OkResult, type Permission, type TrashEntry } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { goalRefusals, writeGoalHistory } from "./goals";
import { writeHistory, type Actor, type ItemRefusal } from "./items";
import { requestRefusals, writeRequestHistory } from "./requests";

// A kind of record that can be in the trash; its name is also its table's.
type TrashType = TrashEntry["type"];

// The refusal of the restore route for a record that is not in the trash. The artifact has no such message, so it is ours.
const notInTrash = { statusCode: 404, error: "This is not in the trash." } satisfies ItemRefusal;

// The permission that restores each type, the same as deleting it (SPEC:545), and the refusal without it: the
// restore text of items and the delete toasts of goals and requests.
const restoreRules: Record<TrashType, { permission: Permission; refusal: ItemRefusal }> = {
  items: { permission: "delete", refusal: { statusCode: 403, error: "Only Priyanka or Amit can restore deleted work." } },
  goals: { permission: "goals", refusal: goalRefusals.change },
  requests: { permission: "pipeline", refusal: requestRefusals.delete },
};

// Lists the trash (F28, F46, GET /api/trash): the items, goals and requests deleted in the last 30 days, the newest
// deletion first.
export async function listTrash(db: Db): Promise<TrashEntry[]> {
  const result = await db.query(
    `SELECT 'items' AS type, id, title, deleted_at, deleted_by FROM items WHERE deleted_at > now() - interval '30 days'
     UNION ALL
     SELECT 'goals', id, title, deleted_at, deleted_by FROM goals WHERE deleted_at > now() - interval '30 days'
     UNION ALL
     SELECT 'requests', id, title, deleted_at, deleted_by FROM requests WHERE deleted_at > now() - interval '30 days'
     ORDER BY deleted_at DESC, type, id DESC`,
  );
  return result.rows.map((row) =>
    TrashEntrySchema.parse({ type: row.type, id: row.id, title: row.title, at: (row.deleted_at as Date).toISOString(), by: row.deleted_by }),
  );
}

// Restores an item, goal or request from the trash (F28, F46, legacy restoreTrash) with the permission that deletes
// it. In one transaction it clears deletedAt and deletedBy, marks it changed and writes "Restored from trash". Only
// the deletion is undone, so no later change is overwritten (spec: restore from trash). Records deleted more than
// 30 days ago are refused, as the trash list does not show them.
export async function restoreFromTrash(db: DbWithTransactions, type: TrashType, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  const { permission, refusal } = restoreRules[type];
  if (!actor.can[permission]) return refusal;
  return runInTransaction(db, async (transaction) => {
    if (!(await lockRecordInTrash(transaction, type, id))) return notInTrash;
    await transaction.query(
      `UPDATE ${type} SET deleted_at = NULL, deleted_by = NULL, updated_at = now(), updated_by = $2 WHERE id = $1`,
      [id, actor.memberId],
    );
    await writeRestoredHistory(transaction, type, id, actor.memberId);
    const result: OkResult = { ok: true };
    return result;
  });
}

// Locks a record's row whether it is deleted or not, then tells whether it is in the trash: deleted in the last
// 30 days. The lock waits for a purge or another restore of the same record, so each happens once.
async function lockRecordInTrash(db: Db, type: TrashType, id: number): Promise<boolean> {
  const result = await db.query(
    `SELECT deleted_at > now() - interval '30 days' AS in_trash FROM ${type} WHERE id = $1 FOR UPDATE`,
    [id],
  );
  return result.rows[0]?.in_trash === true;
}

// Writes the "restored" history line of a record, with its type's own history writer.
async function writeRestoredHistory(db: Db, type: TrashType, id: number, memberId: number) {
  if (type === "items") await writeHistory(db, id, memberId, "restored", null, null, null);
  if (type === "goals") await writeGoalHistory(db, id, memberId, "restored", null, null, null);
  if (type === "requests") await writeRequestHistory(db, id, memberId, "restored", null, null, null);
}
