import {
  RequestDetailSchema,
  RequestSchema,
  type OkResult,
  type Request,
  type RequestCreate,
  type RequestDetail,
  type RequestUpdate,
} from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { isLinkableGoal } from "./goals";
import {
  areActiveMembers,
  attachmentJson,
  findMentionedMemberIds,
  indiaTodaySql,
  isListCode,
  refusals as itemRefusals,
  toAttachment,
  toTimestamp,
  type Actor,
  type ItemRefusal,
} from "./items";
import { readRequestHistory } from "./request-history";

// The artifact's refusal toasts for request writes (legacy denied and deniedDel), plus our own "not found".
export const requestRefusals = {
  notFound: { statusCode: 404, error: "Request not found." },
  change: { statusCode: 403, error: "Your role cannot change pipeline requests. Ask Priyanka or Amit." },
  assign: { statusCode: 403, error: "Only Priyanka or Amit can assign requests." },
  delete: { statusCode: 403, error: "Your role cannot delete requests. Ask Priyanka or Amit." },
} satisfies Record<string, ItemRefusal>;

// The requests columns that make up a Request. Dates are read as "YYYY-MM-DD" text; attachment_count counts the
// links and files that are not removed, comment_count the comments.
const requestColumns = `id, num, title, request_type, stage, brand, priority, salesperson, requester, account,
  needed_by::text AS needed_by, assignee_id, goal_id, is_ad_hoc, purpose, details, brief, converted_item_id, source,
  external_ref, deliverable_url, completed_at, completed_on::text AS completed_on, sort_order, demo,
  (SELECT count(*)::int FROM attachments
   WHERE record_type = 'requests' AND record_id = requests.id AND NOT deleted) AS attachment_count,
  (SELECT count(*)::int FROM comments WHERE record_type = 'requests' AND record_id = requests.id) AS comment_count,
  created_at, created_by, updated_at, updated_by`;

// The requests column of each field that is saved as sent. goalId is saved through is_ad_hoc and goal_id.
const columnOfField: Partial<Record<keyof RequestUpdate, string>> = {
  title: "title",
  reqType: "request_type",
  stage: "stage",
  brand: "brand",
  priority: "priority",
  salesperson: "salesperson",
  requester: "requester",
  account: "account",
  neededBy: "needed_by",
  assignee: "assignee_id",
  purpose: "purpose",
  details: "details",
  brief: "brief",
  deliverableUrl: "deliverable_url",
  completedOn: "completed_on",
  demo: "demo",
};

// The settings list each list-coded request field must come from.
const listOfField = { reqType: "requestTypes", brand: "brands", salesperson: "salespeople" } as const;

// Lists the requests that are not deleted, in every stage, in creation order (F13).
export async function listRequests(db: Db): Promise<Request[]> {
  const result = await db.query(`SELECT ${requestColumns} FROM requests WHERE deleted_at IS NULL ORDER BY sort_order, id`);
  return result.rows.map(toRequest);
}

// Reads one request that is not deleted, with its links and files and its history. Returns null when there is none.
export async function findRequestDetail(db: Db, id: number): Promise<RequestDetail | null> {
  const request = await findRequest(db, id);
  if (!request) return null;
  const attachments = await db.query(
    `SELECT ${attachmentJson} AS attachment FROM attachments
     WHERE record_type = 'requests' AND record_id = $1 AND NOT deleted ORDER BY created_at, id`,
    [id],
  );
  return RequestDetailSchema.parse({
    ...request,
    attachments: attachments.rows.map((row) => toAttachment(row.attachment)),
    history: await readRequestHistory(db, id),
  });
}

// Reads one request that is not deleted, or null.
export async function findRequest(db: Db, id: number): Promise<Request | null> {
  const result = await db.query(`SELECT ${requestColumns} FROM requests WHERE id = $1 AND deleted_at IS NULL`, [id]);
  return result.rows.length > 0 ? toRequest(result.rows[0]) : null;
}

// Finds the new id of a request that is not deleted from its old artifact id (`rq-…`), or null (F49, Q45).
export async function findRequestIdByLegacyId(db: Db, legacyId: string): Promise<number | null> {
  const result = await db.query("SELECT id FROM requests WHERE legacy_id = $1 AND deleted_at IS NULL", [legacyId]);
  return result.rows.length > 0 ? Number(result.rows[0].id) : null;
}

// Adds a request (F13) in one transaction: the row (stage new, entered by hand, the next number), its "created"
// history line, a "new request" notification to every active admin and the assignee, and a mention notification
// to the people @named in the details (legacy r-go). Everyone may add a request, with any assignee.
export async function createRequest(db: DbWithTransactions, body: RequestCreate, actor: Actor): Promise<Request | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const unknownReference = await findUnknownRequestReference(transaction, body);
    if (unknownReference) return { statusCode: 400, error: unknownReference };
    const id = await insertRequest(transaction, body, actor.memberId);
    await writeRequestHistory(transaction, id, actor.memberId, "created", null, null, null);
    const admins = await transaction.query("SELECT id FROM team_members WHERE role = 'admin' AND active");
    const told = [...admins.rows.map((row) => Number(row.id)), ...(body.assignee ? [body.assignee] : [])];
    await notifyAboutRequest(transaction, told, actor.memberId, "request", id, `new request: ${body.title}`);
    const details = body.details ?? "";
    await notifyAboutRequest(transaction, findMentionedMemberIds(details), actor.memberId, "mention", id, details);
    return (await findRequest(transaction, id)) as Request;
  });
}

// Adds the request row, ordered by its creation time in milliseconds as in the artifact. Returns the new id.
async function insertRequest(db: Db, body: RequestCreate, createdBy: number): Promise<number> {
  const result = await db.query(
    `INSERT INTO requests (title, request_type, brand, requester, account, needed_by, priority, assignee_id, is_ad_hoc,
       purpose, details, sort_order, created_by, updated_by, goal_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, (extract(epoch FROM clock_timestamp()) * 1000)::bigint, $12, $12, $13)
     RETURNING id`,
    [
      body.title,
      body.reqType ?? null,
      body.brand ?? null,
      body.requester ?? null,
      body.account ?? null,
      body.neededBy ?? null,
      body.priority,
      body.assignee ?? null,
      body.goalId === "_adhoc",
      body.purpose ?? "",
      body.details ?? "",
      createdBy,
      typeof body.goalId === "number" ? body.goalId : null,
    ],
  );
  return Number(result.rows[0].id);
}

// Changes only the sent fields of a request (F13) in one transaction: the row, a history line per changed field,
// and the notifications. An assignee change needs `reassign` and is checked first, then `pipeline` (legacy denied);
// the DEMO label is admin only, as on items. A value equal to the stored one is not a change and writes nothing.
export async function updateRequest(
  db: DbWithTransactions,
  id: number,
  changes: RequestUpdate,
  actor: Actor,
): Promise<Request | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockRequestById(transaction, id);
    if (!before) return requestRefusals.notFound;
    const changed = listChangedFields(before, changes);
    if (changed.includes("assignee") && !actor.can.reassign) return requestRefusals.assign;
    if (!actor.can.pipeline) return requestRefusals.change;
    if (changed.includes("demo") && !actor.isAdmin) return itemRefusals.demoLabel;
    const changedValues = Object.fromEntries(changed.map((field) => [field, changes[field]]));
    const unknownReference = await findUnknownRequestReference(transaction, changedValues);
    if (unknownReference) return { statusCode: 400, error: unknownReference };
    if (changed.length > 0) {
      await updateRequestRow(transaction, before, changes, changed, actor.memberId);
      for (const field of changed) {
        const [oldValue, newValue] = [comparable(field, before[field]), comparable(field, changes[field])];
        await writeRequestHistory(transaction, id, actor.memberId, "updated", field, oldValue, newValue);
      }
      await notifyAboutRequestChanges(transaction, before, changes, changed, actor.memberId);
    }
    return (await findRequest(transaction, id)) as Request;
  });
}

// Moves a request to the trash (decision 4): sets deletedAt and deletedBy, marks it changed and writes
// "Moved to trash", in one transaction. The route checks `pipeline`.
export async function deleteRequest(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    if (!(await lockRequestById(transaction, id))) return requestRefusals.notFound;
    await transaction.query(
      "UPDATE requests SET deleted_at = now(), deleted_by = $2, updated_at = now(), updated_by = $2 WHERE id = $1",
      [id, actor.memberId],
    );
    await writeRequestHistory(transaction, id, actor.memberId, "deleted", null, null, null);
    return { ok: true } as const;
  });
}

// Moves the request a piece of work came from to Delivered when the work becomes Done (F5, legacy afterDone): on
// approve, a PATCH or bulk edit to Done, or an undo into Done, as a system action inside that write's transaction.
// Only a request that is not deleted and not Delivered yet moves. completedAt is set when empty (decision 3),
// completedOn is today (India), and the history line "delivered" names the person who closed the work.
export async function deliverLinkedRequest(db: Db, requestId: number, closedBy: number) {
  const request = await lockRequestById(db, requestId);
  if (!request || request.stage === "done") return;
  await db.query(
    `UPDATE requests SET stage = 'done', completed_at = COALESCE(completed_at, now()), completed_on = ${indiaTodaySql},
       updated_at = now(), updated_by = $2 WHERE id = $1`,
    [requestId, closedBy],
  );
  await writeRequestHistory(db, requestId, closedBy, "delivered", "stage", request.stage, "done");
}

// Reads one request that is not deleted and locks its row until the transaction ends,
// so two people saving at once cannot overwrite each other's checks.
export async function lockRequestById(db: Db, id: number): Promise<Request | null> {
  const result = await db.query(`SELECT ${requestColumns} FROM requests WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toRequest(result.rows[0]) : null;
}

// Checks that a goal id is a goal that is not deleted, the assignee is an active team member and the codes are in
// their settings lists. Returns the 400 message for the first one that is not, or null when all are known.
async function findUnknownRequestReference(
  db: Db,
  fields: Partial<Record<"goalId" | "assignee" | keyof typeof listOfField, string | number | null>>,
): Promise<string | null> {
  if (typeof fields.goalId === "number" && !(await isLinkableGoal(db, fields.goalId))) {
    return "goalId: No goal has this id.";
  }
  if (fields.assignee != null && !(await areActiveMembers(db, [Number(fields.assignee)]))) {
    return "assignee: No active team member has this id.";
  }
  for (const field of Object.keys(listOfField) as (keyof typeof listOfField)[]) {
    const code = fields[field];
    if (code != null && !(await isListCode(db, listOfField[field], String(code)))) {
      return `${field}: This code is not in the ${listOfField[field]} list.`;
    }
  }
  return null;
}

// Lists the sent fields whose value differs from the stored one. Clearing completedOn is also a change when only
// completedAt is set (a move to Delivered sets it alone, and the drawer shows its day as Completed on).
function listChangedFields(before: Request, changes: RequestUpdate): (keyof RequestUpdate)[] {
  return (Object.keys(changes) as (keyof RequestUpdate)[]).filter(
    (field) =>
      (field === "completedOn" && changes.completedOn === null && before.completedAt !== null) ||
      JSON.stringify(comparable(field, before[field])) !== JSON.stringify(comparable(field, changes[field])),
  );
}

// Puts a value in the form it is compared, saved and written to history in: an empty brief is no brief (null);
// purpose and details stay text, "" when empty.
function comparable(field: keyof RequestUpdate, value: unknown): unknown {
  if (field === "purpose" || field === "details") return value ?? "";
  return value === "" || value === undefined ? null : value;
}

// Saves the changed fields, updatedAt and updatedBy. completedAt is the server's (decision 3): a date in completedOn
// sets it to now when empty and clearing completedOn clears it; a move to Delivered sets it to now when empty.
async function updateRequestRow(db: Db, before: Request, changes: RequestUpdate, changed: (keyof RequestUpdate)[], changedBy: number) {
  const values: unknown[] = [before.id, changedBy];
  const assignments = ["updated_at = now()", "updated_by = $2"];
  for (const field of changed) {
    const column = columnOfField[field];
    if (!column) continue;
    values.push(comparable(field, changes[field]));
    assignments.push(`${column} = $${values.length}`);
  }
  if (changed.includes("goalId")) {
    values.push(changes.goalId === "_adhoc", typeof changes.goalId === "number" ? changes.goalId : null);
    assignments.push(`is_ad_hoc = $${values.length - 1}`, `goal_id = $${values.length}`);
  }
  if (changed.includes("completedOn")) {
    assignments.push(changes.completedOn === null ? "completed_at = NULL" : "completed_at = COALESCE(completed_at, now())");
  } else if (changed.includes("stage") && changes.stage === "done") {
    assignments.push("completed_at = COALESCE(completed_at, now())");
  }
  await db.query(`UPDATE requests SET ${assignments.join(", ")} WHERE id = $1`, values);
}

// Tells the people a change concerns (legacy moveField and CHG.fld): a new assignee is "assigned", and people newly
// @mentioned in the purpose or details get a "mention" with that text.
async function notifyAboutRequestChanges(
  db: Db,
  before: Request,
  changes: RequestUpdate,
  changed: (keyof RequestUpdate)[],
  from: number,
) {
  if (changed.includes("assignee") && changes.assignee != null) {
    const title = changes.title ?? before.title;
    await notifyAboutRequest(db, [changes.assignee], from, "assigned", before.id, `assigned you the request: ${title}`);
  }
  for (const field of ["purpose", "details"] as const) {
    if (!changed.includes(field)) continue;
    const text = changes[field] ?? "";
    const alreadyMentioned = findMentionedMemberIds(before[field]);
    const added = findMentionedMemberIds(text).filter((memberId) => !alreadyMentioned.includes(memberId));
    await notifyAboutRequest(db, added, from, "mention", before.id, text);
  }
}

// Marks a request as changed now by the given member, after a change to one of its links or files.
export async function markRequestChanged(db: Db, requestId: number, memberId: number) {
  await db.query("UPDATE requests SET updated_at = now(), updated_by = $2 WHERE id = $1", [requestId, memberId]);
}

// Records one line of a request's history: who, what action, and for a change the field, old and new value.
// "converted" is the convert to work (F14), "delivered" the move to Delivered when its work becomes Done (F5),
// and the link and file actions are the ones items write (F25).
export async function writeRequestHistory(
  db: Db,
  requestId: number,
  by: number,
  action:
    | "created"
    | "updated"
    | "deleted"
    | "converted"
    | "delivered"
    | "link_added"
    | "file_added"
    | "attachment_removed"
    | "attachment_restored",
  field: string | null,
  oldValue: unknown,
  newValue: unknown,
) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
     VALUES ('requests', $1, now(), $2, $3, $4, $5, $6)`,
    [requestId, by, action, field, field === null ? null : JSON.stringify(oldValue), field === null ? null : JSON.stringify(newValue)],
  );
}

// Writes one notification about a request to each listed member, leaving out the sender and anyone who is not an
// active team member, as the artifact's `notify` does. The text is cut to 600 characters like the artifact's.
async function notifyAboutRequest(
  db: Db,
  to: number[],
  from: number,
  kind: "request" | "assigned" | "mention",
  requestId: number,
  text: string,
) {
  await db.query(
    `INSERT INTO notifications (to_member, from_member, kind, ref_type, ref_id, text, at)
     SELECT id, $2::int, $3, 'requests', $4, $5, now() FROM team_members
     WHERE id = ANY($1::int[]) AND id <> $2::int AND active`,
    [to, from, kind, requestId, text.slice(0, 600)],
  );
}

// Turns a requests row into the Request contract. Empty purpose and details become "", "not set" stays null.
function toRequest(row: Record<string, unknown>): Request {
  return RequestSchema.parse({
    id: row.id,
    num: row.num,
    title: row.title,
    reqType: row.request_type,
    stage: row.stage,
    brand: row.brand,
    priority: row.priority,
    salesperson: row.salesperson,
    requester: row.requester,
    account: row.account,
    neededBy: row.needed_by,
    assignee: row.assignee_id,
    goalId: row.is_ad_hoc ? "_adhoc" : row.goal_id,
    purpose: row.purpose ?? "",
    details: row.details ?? "",
    brief: row.brief,
    convertedTo: row.converted_item_id,
    source: row.source,
    externalRef: row.external_ref,
    deliverableUrl: row.deliverable_url,
    completedAt: toTimestamp(row.completed_at),
    completedOn: row.completed_on,
    order: Number(row.sort_order),
    demo: row.demo,
    attachmentCount: row.attachment_count,
    commentCount: row.comment_count,
    createdAt: toTimestamp(row.created_at),
    createdBy: row.created_by,
    updatedAt: toTimestamp(row.updated_at),
    updatedBy: row.updated_by,
  });
}
