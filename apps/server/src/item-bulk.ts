import type { Item, ItemBulkResult, ItemBulkUpdate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import {
  checkOwnerRule,
  findFieldRefusal,
  findUnknownReference,
  keepNewReferences,
  listChangedFields,
  lockItemsByIds,
  notify,
  notifyReviewersOfReview,
  refusals,
  saveItemChanges,
  type Actor,
  type ItemChanges,
  type ItemRefusal,
} from "./items";

// One item's part of a bulk edit, once it passed every rule: the item before, what it gets, and what really changes.
type PlannedChange = { before: Item; wanted: ItemChanges; changed: (keyof ItemChanges)[] };

// Applies the same changes to every listed item (F30) in one transaction, all or nothing. Every item gets the
// owner rule and the field rules of a single PATCH; routines skip status and due. Nothing is written until
// every item passed, and the first refusal is the answer. Each item gets its own history lines, and a new owner
// is notified once for the whole batch. There is no undo (slice 4 brief, decision 4).
export async function bulkUpdateItems(
  db: DbWithTransactions,
  { ids, changes }: ItemBulkUpdate,
  actor: Actor,
): Promise<ItemBulkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const items = await lockItemsByIds(transaction, ids);
    if (items.length !== new Set(ids).size) return refusals.notFound;
    const plans: PlannedChange[] = [];
    for (const before of items) {
      const plan = await planBulkChange(transaction, before, changes, actor);
      if ("statusCode" in plan) return plan;
      if (plan.changed.length > 0) plans.push(plan);
    }
    for (const plan of plans) await saveBulkChange(transaction, plan, actor.memberId);
    await notifyNewOwner(transaction, plans, changes.owner, actor.memberId);
    return { updated: plans.map((plan) => plan.before.id) };
  });
}

// Checks one item of a bulk edit against the rules of a single PATCH, without writing anything.
// A due date already set is refused for the whole batch (slice 4 brief, decision 8); clearing it follows PATCH.
async function planBulkChange(
  db: Db,
  before: Item,
  changes: ItemBulkUpdate["changes"],
  actor: Actor,
): Promise<PlannedChange | ItemRefusal> {
  const ownerRefusal = await checkOwnerRule(db, before, actor);
  if (ownerRefusal) return ownerRefusal;
  const wanted = before.kind === "routine" ? withoutStatusAndDue(changes) : changes;
  const unknownReference = await findUnknownReference(db, keepNewReferences(before, wanted));
  if (unknownReference) return { statusCode: 400, error: unknownReference };
  const changed = listChangedFields(before, wanted);
  if (changed.includes("due") && before.due !== null && wanted.due != null) return refusals.bulkMoveDue;
  const fieldRefusal = findFieldRefusal(before, wanted, changed, actor);
  if (fieldRefusal) return fieldRefusal;
  return { before, wanted, changed };
}

// Leaves out status and due, which a bulk edit never changes on a routine (legacy bulkgo).
function withoutStatusAndDue({ status, due, ...rest }: ItemBulkUpdate["changes"]): ItemChanges {
  return rest;
}

// Saves one item's bulk change with a history line per changed field, as a single PATCH does, and tells the
// reviewers when it moved to Review. Status Done records when and by whom it was approved, like approve (decision 9).
async function saveBulkChange(db: Db, { before, wanted, changed }: PlannedChange, changedBy: number) {
  await saveItemChanges(db, before, wanted, changed, changedBy, { isUndo: false, submittedForReview: false, undoesApproval: false });
  await notifyReviewersOfReview(db, before, wanted, changed, changedBy, false);
}

// Tells the new owner once about every item they were given (legacy bulkgo), linked to the first of them.
async function notifyNewOwner(db: Db, plans: PlannedChange[], owner: number | null | undefined, from: number) {
  const assigned = plans.filter((plan) => plan.changed.includes("owner"));
  if (owner == null || assigned.length === 0) return;
  const count = assigned.length === 1 ? "1 item" : `${assigned.length} items`;
  await notify(db, [owner], from, "assigned", "items", assigned[0].before.id, `assigned you ${count} (bulk edit)`);
}
