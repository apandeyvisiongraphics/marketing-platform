import { SubtaskSchema, type Subtask, type SubtaskUpdate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import {
  findUnknownReference,
  lockOwnItem,
  markItemChanged,
  notify,
  writeHistory,
  type Actor,
  type ItemRefusal,
} from "./items";

// The refusals of the sub-task routes. The artifact has no such messages, so they are ours.
const subtaskRefusals = {
  notFound: { statusCode: 404, error: "Sub-task not found." },
  orderChanged: { statusCode: 409, error: "The sub-tasks have changed. Refresh and try again." },
} satisfies Record<string, ItemRefusal>;

// The subtasks columns that make up a Subtask. The due date is read as "YYYY-MM-DD" text.
const subtaskColumns = "id, text, done, done_at, owner_id, due_date::text AS due_date, sort_order, deleted";

// The subtasks column of each field that is saved as sent.
const columnOfField: Record<keyof SubtaskUpdate, string> = {
  text: "text",
  done: "done",
  owner: "owner_id",
  due: "due_date",
  deleted: "deleted",
};

// A stored sub-task, with whether it was removed.
type StoredSubtask = Subtask & { deleted: boolean };

// Adds sub-tasks at the end of an item's list (F12, legacy addSubs), under the owner rule, with one
// history line, in one transaction. Returns the new sub-tasks.
export async function addSubtasks(
  db: DbWithTransactions,
  itemId: number,
  texts: string[],
  actor: Actor,
): Promise<Subtask[] | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const result = await transaction.query(
      `INSERT INTO subtasks (item_id, text, sort_order)
       SELECT $1, new_text,
         (SELECT COALESCE(max(sort_order), 0) FROM subtasks WHERE item_id = $1 AND NOT deleted) + position
       FROM unnest($2::text[]) WITH ORDINALITY AS added(new_text, position)
       ORDER BY position
       RETURNING ${subtaskColumns}`,
      [itemId, texts],
    );
    const added = result.rows.map(toSubtask);
    const addedForHistory = added.map((subtask) => ({ id: subtask.id, text: subtask.text }));
    await writeHistory(transaction, itemId, actor.memberId, "subtasks_added", "subtasks", null, addedForHistory);
    await markItemChanged(transaction, itemId, actor.memberId);
    return added.map(withoutDeleted);
  });
}

// Changes only the sent fields of one sub-task (F12), under the owner rule: one history line per changed field,
// and a new owner is told (legacy subown). Ticking it done records when; removal only marks it deleted.
// A value equal to the stored one is not a change and writes nothing.
export async function updateSubtask(
  db: DbWithTransactions,
  itemId: number,
  subtaskId: number,
  changes: SubtaskUpdate,
  actor: Actor,
): Promise<Subtask | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const before = await lockSubtask(transaction, itemId, subtaskId);
    if (!before || (before.deleted && !isRestoreOnly(changes))) return subtaskRefusals.notFound;
    const changed = (Object.keys(changes) as (keyof SubtaskUpdate)[]).filter((field) => changes[field] !== before[field]);
    if (changed.length === 0) return withoutDeleted(before);
    if (changed.includes("owner")) {
      const unknownOwner = await findUnknownReference(transaction, { owner: changes.owner });
      if (unknownOwner) return { statusCode: 400, error: unknownOwner };
    }
    const after = await updateSubtaskRow(transaction, subtaskId, changes, changed);
    for (const field of changed) {
      const oldValue = { id: subtaskId, text: before.text, value: before[field] };
      const newValue = { id: subtaskId, text: after.text, value: after[field] };
      await writeHistory(transaction, itemId, actor.memberId, "subtask_updated", field, oldValue, newValue);
    }
    if (changed.includes("owner") && after.owner !== null) {
      const text = `assigned you a sub-task: ${after.text} (${item.title})`;
      await notify(transaction, [after.owner], actor.memberId, "assigned", "items", itemId, text);
    }
    await markItemChanged(transaction, itemId, actor.memberId);
    return withoutDeleted(after);
  });
}

// Puts an item's sub-tasks in a new order (F12, legacy drag or arrow keys), under the owner rule.
// The ids must be exactly the item's sub-tasks that are not removed; otherwise someone changed them meanwhile.
export async function reorderSubtasks(
  db: DbWithTransactions,
  itemId: number,
  ids: number[],
  actor: Actor,
): Promise<Subtask[] | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    const current = await listSubtasks(transaction, itemId);
    const currentIds = current.map((subtask) => subtask.id);
    const sameSubtasks = ids.length === currentIds.length && new Set(ids).size === ids.length && ids.every((id) => currentIds.includes(id));
    if (!sameSubtasks) return subtaskRefusals.orderChanged;
    if (ids.some((id, position) => id !== currentIds[position])) {
      await transaction.query(
        `UPDATE subtasks SET sort_order = wanted.position, updated_at = now()
         FROM unnest($2::int[]) WITH ORDINALITY AS wanted(id, position)
         WHERE subtasks.id = wanted.id AND subtasks.item_id = $1 AND subtasks.sort_order <> wanted.position`,
        [itemId, ids],
      );
      await writeHistory(transaction, itemId, actor.memberId, "subtasks_reordered", "subtasks", currentIds, ids);
      await markItemChanged(transaction, itemId, actor.memberId);
    }
    return listSubtasks(transaction, itemId);
  });
}

// Tells whether a change only restores a removed sub-task ({ deleted: false }), the one change a removed sub-task accepts.
function isRestoreOnly(changes: SubtaskUpdate): boolean {
  return Object.keys(changes).length === 1 && changes.deleted === false;
}

// Reads one sub-task of an item and locks its row until the transaction ends, or null when the item has no such sub-task.
async function lockSubtask(db: Db, itemId: number, subtaskId: number): Promise<StoredSubtask | null> {
  const result = await db.query(`SELECT ${subtaskColumns} FROM subtasks WHERE id = $1 AND item_id = $2 FOR UPDATE`, [
    subtaskId,
    itemId,
  ]);
  return result.rows.length > 0 ? toSubtask(result.rows[0]) : null;
}

// Lists an item's sub-tasks that are not removed, in their saved order.
async function listSubtasks(db: Db, itemId: number): Promise<Subtask[]> {
  const result = await db.query(
    `SELECT ${subtaskColumns} FROM subtasks WHERE item_id = $1 AND NOT deleted ORDER BY sort_order, id`,
    [itemId],
  );
  return result.rows.map(toSubtask).map(withoutDeleted);
}

// Saves the changed fields of a sub-task and when it changed; done records when it was ticked, reopening clears it.
async function updateSubtaskRow(
  db: Db,
  subtaskId: number,
  changes: SubtaskUpdate,
  changed: (keyof SubtaskUpdate)[],
): Promise<StoredSubtask> {
  const values: unknown[] = [subtaskId];
  const assignments = ["updated_at = now()"];
  for (const field of changed) {
    values.push(changes[field]);
    assignments.push(`${columnOfField[field]} = $${values.length}`);
  }
  if (changed.includes("done")) assignments.push(changes.done ? "done_at = now()" : "done_at = NULL");
  const result = await db.query(`UPDATE subtasks SET ${assignments.join(", ")} WHERE id = $1 RETURNING ${subtaskColumns}`, values);
  return toSubtask(result.rows[0]);
}

// Turns a subtasks row into a stored sub-task.
function toSubtask(row: Record<string, unknown>): StoredSubtask {
  return {
    ...SubtaskSchema.parse({
      id: row.id,
      text: row.text,
      done: row.done,
      doneAt: row.done_at instanceof Date ? row.done_at.toISOString() : null,
      owner: row.owner_id,
      due: row.due_date,
      order: row.sort_order,
    }),
    deleted: row.deleted === true,
  };
}

// Leaves out whether a sub-task was removed, which the Subtask contract does not hold.
function withoutDeleted(subtask: StoredSubtask): Subtask {
  return SubtaskSchema.parse(subtask);
}
