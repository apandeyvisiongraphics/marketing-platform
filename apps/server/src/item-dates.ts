import type { DateChange, DateChangeResult, Item, ItemDetail } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import {
  checkOwnerRule,
  findItemDetail,
  lockItemById,
  notify,
  notifyReviewers,
  refusals,
  writeHistory,
  type Actor,
  type ItemRefusal,
} from "./items";

// A date that moves by request (F19): the due date or the publish date. Milestone dates come in slice 2c.
type MovableDate = DateChange["field"];

// The items column of each movable date, its label in the due history and requests (null for the due date,
// as in the artifact), and the words notifications use for it.
const movableDates = {
  due: { column: "due_date", label: null, words: "due date" },
  publishDate: { column: "publish_date", label: "Publish date", words: "publish date" },
} satisfies Record<MovableDate, { column: string; label: string | null; words: string }>;

// The refusals of the date routes. The artifact only offers these actions when they apply, so the messages are ours.
const dateRefusals = {
  noDateYet: { statusCode: 409, error: "This date is not set yet. Set it in the card instead." },
  sameDate: { statusCode: 409, error: "The date is already set to this day." },
  noRequest: { statusCode: 409, error: "There is no date change request on this item." },
} satisfies Record<string, ItemRefusal>;

// A stored date change request (legacy dueReq), as the approve and decline routes need it.
type DateRequest = { field: MovableDate; from: string; to: string; reason: string; by: number };

// Moves an existing due or publish date (F19), under the owner rule. With `dates` the change is applied
// at once, with its reason in the due history, and the owner is told. Without it a request is stored
// (replacing any earlier one, as in the artifact) and the reviewers are told. One transaction.
export async function changeItemDate(
  db: DbWithTransactions,
  id: number,
  change: DateChange,
  actor: Actor,
): Promise<DateChangeResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    const ownerRefusal = await checkOwnerRule(transaction, before, actor);
    if (ownerRefusal) return ownerRefusal;
    const from = before[change.field];
    if (from === null) return dateRefusals.noDateYet;
    if (from === change.to) return dateRefusals.sameDate;
    const words = movableDates[change.field].words;
    const event = { from, to: change.to, reason: change.reason };
    if (actor.can.dates) {
      await applyDateChange(transaction, before, { field: change.field, ...event, by: actor.memberId }, null);
      await writeHistory(transaction, id, actor.memberId, "date_changed", change.field, null, event);
      const text = `moved the ${words} of ${before.title} to ${change.to}: ${change.reason}`;
      await notify(transaction, before.owner === null ? [] : [before.owner], actor.memberId, "assigned", id, text);
      return { applied: true, item: (await findItemDetail(transaction, id)) as ItemDetail };
    }
    await storeDateRequest(transaction, id, { field: change.field, ...event, by: actor.memberId });
    await writeHistory(transaction, id, actor.memberId, "date_change_requested", change.field, null, event);
    const text = `asks to move the ${words} of ${before.title} to ${change.to}: ${change.reason}`;
    await notifyReviewers(transaction, id, text, actor.memberId);
    return { applied: false, item: (await findItemDetail(transaction, id)) as ItemDetail };
  });
}

// Approves an item's pending date change request (F19, legacy drok): the date moves, the due history
// records who asked and who approved, the request is removed and the person who asked is told.
export async function approveDateRequest(db: DbWithTransactions, id: number, actor: Actor): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    const request = await findDateRequest(transaction, id);
    if (!request) return dateRefusals.noRequest;
    const from = before[request.field] ?? request.from;
    await applyDateChange(transaction, before, { ...request, from }, actor.memberId);
    await deleteDateRequest(transaction, id, actor.memberId);
    const event = { from, to: request.to, reason: request.reason };
    await writeHistory(transaction, id, actor.memberId, "date_request_approved", request.field, null, event);
    const text = `approved your new ${movableDates[request.field].words} ${request.to} for ${before.title}`;
    await notify(transaction, [request.by], actor.memberId, "review", id, text);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Declines an item's pending date change request (F19, legacy drno): the date stays, the request is removed,
// and the person who asked is told, with the optional note.
export async function declineDateRequest(
  db: DbWithTransactions,
  id: number,
  note: string,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    const request = await findDateRequest(transaction, id);
    if (!request) return dateRefusals.noRequest;
    await deleteDateRequest(transaction, id, actor.memberId);
    const event = { from: request.from, to: request.to, reason: request.reason, note: note || null };
    await writeHistory(transaction, id, actor.memberId, "date_request_declined", request.field, null, event);
    const text = `declined moving ${before.title} to ${request.to}${note ? `: ${note}` : ""}`;
    await notify(transaction, [request.by], actor.memberId, "review", id, text);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Saves a new date on the item and its line in the due history. The first change of the due date keeps
// the date it had as the original due date (legacy dueOrig). approvedBy is set when a request was approved.
async function applyDateChange(db: Db, item: Item, change: DateRequest, approvedBy: number | null) {
  const date = movableDates[change.field];
  const keepOriginalDue = change.field === "due" ? ", due_original = COALESCE(due_original, due_date)" : "";
  const actingMemberId = approvedBy ?? change.by;
  await db.query(
    `UPDATE items SET ${date.column} = $2${keepOriginalDue}, updated_at = now(), updated_by = $3 WHERE id = $1`,
    [item.id, change.to, actingMemberId],
  );
  await db.query(
    `INSERT INTO due_changes (item_id, field_label, from_date, to_date, "by", approved_by, at, reason)
     VALUES ($1, $2, $3, $4, $5, $6, now(), $7)`,
    [item.id, date.label, change.from, change.to, change.by, approvedBy, change.reason],
  );
}

// Stores the request to move a date, replacing an earlier one (one pending request per item),
// and marks the item as changed so the web app sees the request on its next refresh.
async function storeDateRequest(db: Db, itemId: number, request: DateRequest) {
  await db.query(
    `INSERT INTO date_change_requests (item_id, field, label, from_date, to_date, reason, "by", at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, now())
     ON CONFLICT (item_id) DO UPDATE SET field = EXCLUDED.field, label = EXCLUDED.label, from_date = EXCLUDED.from_date,
       to_date = EXCLUDED.to_date, reason = EXCLUDED.reason, "by" = EXCLUDED."by", at = EXCLUDED.at`,
    [itemId, request.field, movableDates[request.field].label, request.from, request.to, request.reason, request.by],
  );
  await db.query("UPDATE items SET updated_at = now(), updated_by = $2 WHERE id = $1", [itemId, request.by]);
}

// Reads an item's pending date change request, or null when there is none.
async function findDateRequest(db: Db, itemId: number): Promise<DateRequest | null> {
  const result = await db.query(
    `SELECT field, from_date::text AS from_date, to_date::text AS to_date, reason, "by"
     FROM date_change_requests WHERE item_id = $1`,
    [itemId],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    field: row.field as MovableDate,
    from: String(row.from_date),
    to: String(row.to_date),
    reason: String(row.reason),
    by: Number(row.by),
  };
}

// Removes an item's pending date change request once it is approved or declined,
// and marks the item as changed by the approver.
async function deleteDateRequest(db: Db, itemId: number, approverId: number) {
  await db.query("DELETE FROM date_change_requests WHERE item_id = $1", [itemId]);
  await db.query("UPDATE items SET updated_at = now(), updated_by = $2 WHERE id = $1", [itemId, approverId]);
}
