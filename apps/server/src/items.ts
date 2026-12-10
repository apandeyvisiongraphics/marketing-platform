import {
  AttachmentSchema,
  ItemDetailSchema,
  ItemSchema,
  type Attachment,
  type Item,
  type ItemCreate,
  type ItemDetail,
  type ItemListQuery,
  type ItemUpdate,
  type Me,
} from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { isLinkableGoal } from "./goals";
import { readItemHistory } from "./item-history";
import { addDays, addTemplateMilestones, findProjectTemplate, type ProjectTemplate } from "./project-templates";
import { deliverLinkedRequest } from "./requests";

// A refused item write: the HTTP status and the message the web app shows.
export type ItemRefusal = { statusCode: 400 | 403 | 404 | 409; error: string };

// The fields of an item PATCH, without the undo's expectedUpdatedAt, which is a check and not a field.
export type ItemChanges = Omit<ItemUpdate, "expectedUpdatedAt">;

// Who is writing: their team member id, what their role may do, and whether they are an admin.
export type Actor = { memberId: number; can: Me["can"]; isAdmin: boolean };

// The artifact's refusal toasts for item writes (spec F20, Q30), plus our own "not found".
export const refusals = {
  notFound: { statusCode: 404, error: "Item not found." },
  createForOthers: {
    statusCode: 403,
    error: "You can create work for yourself. Priyanka or Amit assigns work to others.",
  },
  closeOrReopen: {
    statusCode: 403,
    error: "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.",
  },
  reassign: { statusCode: 403, error: "Only Priyanka or Amit can assign or reassign work." },
  moveDue: { statusCode: 409, error: "Due dates move by request. Open the card and request a new date." },
  dueNeedsReason: { statusCode: 409, error: "Changing a set date needs a reason. Use Change date in the card." },
  bulkMoveDue: { statusCode: 409, error: "Due dates move by request, one card at a time." },
  activityTypeNeeded: {
    statusCode: 400,
    error: "Set the activity type first (in the card, under Output). Every card needs one.",
  },
  approvedLocked: {
    statusCode: 403,
    error: "Approved work is locked. Ask Priyanka or Amit to change its activity type or quantity.",
  },
  movePublishDate: { statusCode: 409, error: "Publish dates move by request. Open the card and request a new date." },
  publishedLinkNeeded: { statusCode: 400, error: "Add the published link first, then mark it Published." },
  publishedLinkKept: { statusCode: 400, error: "Published content needs its published link. Change the link instead of clearing it." },
  approveContent: {
    statusCode: 403,
    error: "Only Priyanka or Amit can approve content. Set it to Submitted and it goes to them for review.",
  },
  publishBeforeApproval: {
    statusCode: 403,
    error: "Content can be marked Published only after Priyanka or Amit approves it.",
  },
  approvedContentLocked: {
    statusCode: 403,
    error: "Approved content can only move to Published. Ask Priyanka or Amit to reopen it.",
  },
  turnIntoRoutine: { statusCode: 400, error: "kind: Only a one-off task and a project can be turned into each other." },
  archive: { statusCode: 403, error: "Only Priyanka or Amit can archive work." },
  demoLabel: { statusCode: 403, error: "Only Amit can change DEMO labels." },
  changedSinceUndo: { statusCode: 409, error: "This was changed by someone else after your change, so it cannot be undone." },
} satisfies Record<string, ItemRefusal>;

// Today's India day in SQL (spec section 1, Q32): "today" is always the India date, computed on the server.
export const indiaTodaySql = "(now() AT TIME ZONE 'Asia/Kolkata')::date";

// The check-in work days (0 = Sunday … 6 = Saturday) from app_settings.checkin.days, as an SQL integer array.
export const checkinWorkDaysSql = `(SELECT ARRAY(SELECT jsonb_array_elements_text(value->'days')::int)
  FROM app_settings WHERE key = 'checkin')`;

// The SQL for the work day before a day (legacy prevWork): the latest of the 7 days before it that is a check-in
// work day, or NULL when no weekday is a work day. `day` is an SQL date expression.
export function previousWorkDaySql(day: string): string {
  return `(SELECT max(${day} - step) FROM generate_series(1, 7) AS step
    WHERE extract(dow FROM ${day} - step)::int = ANY(${checkinWorkDaysSql}::int[]))`;
}

// An item's check-in columns (Q21, computed and never stored): last_check is its latest entry by anyone, by date
// then time; streak is 1 for that entry's day plus 1 for each earlier work day in a row with an entry, 0 with none.
const checkinColumns = `(SELECT json_build_object('date', date::text, 'h', health, 'note', note, 'blocker', blocker,
     'by', "by", 'at', at)
   FROM checkin_entries WHERE item_id = items.id ORDER BY date DESC, at DESC LIMIT 1) AS last_check,
  (WITH RECURSIVE streak_days (day, streak) AS (
     (SELECT date, 1 FROM checkin_entries WHERE item_id = items.id ORDER BY date DESC LIMIT 1)
     UNION ALL
     SELECT previous.day, streak_days.streak + 1
     FROM streak_days CROSS JOIN LATERAL (SELECT ${previousWorkDaySql("streak_days.day")} AS day) AS previous
     WHERE EXISTS (SELECT 1 FROM checkin_entries WHERE item_id = items.id AND date = previous.day))
   SELECT COALESCE(max(streak), 0) FROM streak_days) AS streak`;

// The items columns that make up an Item. Dates are read as "YYYY-MM-DD" text, helpers from item_helpers,
// dependsOn from item_dependencies (only items that are not deleted), attachment_count counts the links
// and files that are not removed, comment_count counts the comments, and routine_log is read for routines only.
const itemColumns = `id, kind, title, status, health, priority, owner_id,
  ARRAY(SELECT member_id FROM item_helpers WHERE item_id = items.id ORDER BY member_id) AS helpers,
  work_type, brand, goal_id, is_ad_hoc, initiative, cadence, extra->>'when' AS "when", active,
  start_date::text AS start_date, due_date::text AS due_date, due_original::text AS due_original,
  extra->'estHours' AS est_hours, description, deliverables, content_type, channel,
  publish_date::text AS publish_date, content_stage, published_url, published_on::text AS published_on,
  request_id, extra->>'template' AS template, activity_type, quantity, review_ask, review_note,
  review_at, review_by, approved_at, approved_by, done_at, blocked, blocked_since, block_note, block_who,
  block_dept, block_eta::text AS block_eta, escalated_at, archived, demo, source, sort_order,
  ARRAY(SELECT depends_on_id FROM item_dependencies
    JOIN items AS waited_on ON waited_on.id = depends_on_id AND waited_on.deleted_at IS NULL
    WHERE item_id = items.id ORDER BY depends_on_id) AS depends_on,
  (SELECT count(*)::int FROM attachments
   WHERE record_type = 'items' AND record_id = items.id AND NOT deleted) AS attachment_count,
  (SELECT count(*)::int FROM comments WHERE record_type = 'items' AND record_id = items.id) AS comment_count,
  CASE WHEN kind = 'routine' THEN (SELECT COALESCE(json_agg(json_build_object('periodKey', period_key, 's', state,
     'by', "by", 'at', at) ORDER BY period_key), '[]')
   FROM routine_log WHERE item_id = items.id) ELSE '[]' END AS routine_log,
  created_at, created_by, updated_at, updated_by,
  (SELECT json_build_object('field', field, 'label', label, 'from', from_date::text, 'to', to_date::text,
     'reason', reason, 'by', "by", 'at', at)
   FROM date_change_requests WHERE item_id = items.id) AS due_request,
  (SELECT COALESCE(json_agg(json_build_object('id', id, 'field', field_label, 'from', from_date::text,
     'to', to_date::text, 'by', "by", 'approvedBy', approved_by, 'at', at, 'reason', COALESCE(reason, ''))
     ORDER BY at, id), '[]')
   FROM due_changes WHERE item_id = items.id) AS due_history,
  (SELECT COALESCE(json_agg(json_build_object('id', id, 'text', text, 'done', done, 'doneAt', done_at,
     'owner', owner_id, 'due', due_date::text, 'order', sort_order) ORDER BY sort_order, id), '[]')
   FROM subtasks WHERE item_id = items.id AND NOT deleted) AS subtasks,
  (SELECT COALESCE(json_agg(json_build_object('id', id, 'name', name, 'date', date::text, 'off', offset_days,
     'done', done, 'doneAt', done_at, 'order', sort_order) ORDER BY date NULLS LAST, sort_order, id), '[]')
   FROM milestones WHERE item_id = items.id AND NOT deleted) AS milestones,
  ${checkinColumns}`;

// The items column of each field that is saved as sent.
const columnOfField: Partial<Record<keyof ItemChanges, string>> = {
  title: "title",
  owner: "owner_id",
  priority: "priority",
  type: "work_type",
  brand: "brand",
  initId: "initiative",
  cadence: "cadence",
  active: "active",
  start: "start_date",
  due: "due_date",
  desc: "description",
  deliverables: "deliverables",
  contentType: "content_type",
  channel: "channel",
  publishDate: "publish_date",
  cstage: "content_stage",
  publishedUrl: "published_url",
  publishedOn: "published_on",
  actType: "activity_type",
  qty: "quantity",
  status: "status",
  blockNote: "block_note",
  blockWho: "block_who",
  blockDept: "block_dept",
  blockEta: "block_eta",
  kind: "kind",
  archived: "archived",
  demo: "demo",
};

// The fields kept in the extra JSON column, because no report uses them (spec section 4.2).
const extraFields: (keyof ItemChanges)[] = ["when", "estHours"];

// The settings list each list-coded field must come from.
const listOfField = {
  type: "workTypes",
  brand: "brands",
  actType: "activityTypes",
  contentType: "contentTypes",
  channel: "channels",
} as const;

// Lists the items that are not deleted, in the artifact's order (creation order).
// Each filter applies only when it is given.
export async function listItems(db: Db, filters: ItemListQuery): Promise<Item[]> {
  const archived = filters.archived === undefined ? null : filters.archived === "true";
  const result = await db.query(
    `SELECT ${itemColumns} FROM items
     WHERE deleted_at IS NULL AND ($1::text IS NULL OR kind = $1)
       AND ($2::boolean IS NULL OR archived = $2) AND ($3::text IS NULL OR brand = $3)
     ORDER BY sort_order, id`,
    [filters.kind ?? null, archived, filters.brand ?? null],
  );
  return result.rows.map(toItem);
}

// Lists the items that are not deleted (so not in the trash) that a member owns or helps on, in the artifact's order.
export async function listItemsOfMember(db: Db, memberId: number): Promise<Item[]> {
  const result = await db.query(
    `SELECT ${itemColumns} FROM items
     WHERE deleted_at IS NULL
       AND (owner_id = $1 OR EXISTS (SELECT 1 FROM item_helpers WHERE item_id = items.id AND member_id = $1))
     ORDER BY sort_order, id`,
    [memberId],
  );
  return result.rows.map(toItem);
}

// One attachments row as an Attachment, built as JSON by PostgreSQL. A file's url is its download route.
export const attachmentJson = `json_build_object('id', id, 'kind', kind,
  'url', CASE WHEN kind = 'file' THEN '/api/files/' || id ELSE url END, 'label', label, 'name', name,
  'size', size_bytes, 'type', content_type, 'at', created_at, 'by', created_by)`;

// Reads one item that is not deleted, with its links and files and its history. Returns null when there is none.
export async function findItemDetail(db: Db, id: number): Promise<ItemDetail | null> {
  const result = await db.query(`SELECT ${itemColumns} FROM items WHERE id = $1 AND deleted_at IS NULL`, [id]);
  if (result.rows.length === 0) return null;
  const attachments = await db.query(
    `SELECT ${attachmentJson} AS attachment FROM attachments
     WHERE record_type = 'items' AND record_id = $1 AND NOT deleted ORDER BY created_at, id`,
    [id],
  );
  return ItemDetailSchema.parse({
    ...toItem(result.rows[0]),
    attachments: attachments.rows.map((row) => toAttachment(row.attachment)),
    history: await readItemHistory(db, id),
  });
}

// Turns an attachment read as JSON into the Attachment contract, with its time in ISO 8601 form.
export function toAttachment(json: unknown): Attachment {
  return AttachmentSchema.parse(withIsoTime(json as { at: string }));
}

// Finds the new id of an item from its old artifact id (`it-…`), or null (F49, Q45).
export async function findItemIdByLegacyId(db: Db, legacyId: string): Promise<number | null> {
  const result = await db.query("SELECT id FROM items WHERE legacy_id = $1 AND deleted_at IS NULL", [legacyId]);
  return result.rows.length > 0 ? Number(result.rows[0].id) : null;
}

// Where a new item comes from: entered by hand, or converted from a pipeline request with the description
// built from it (F14).
type ItemOrigin = { source: "manual" | "pipeline"; requestId: number | null; desc: string };

// Creates an item (F2) with its "created" history line and, when the owner is someone else,
// an "assigned" notification, all in one transaction. Work owned by someone else needs `reassign`.
export async function createItem(
  db: DbWithTransactions,
  body: ItemCreate,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  const owner = body.owner ?? null;
  if (owner !== null && owner !== actor.memberId && !actor.can.reassign) return refusals.createForOthers;
  return runInTransaction(db, async (transaction) => {
    const id = await addItem(transaction, body, { source: "manual", requestId: null, desc: "" }, actor.memberId);
    if (typeof id !== "number") return id;
    if (owner !== null) await notify(transaction, [owner], actor.memberId, "assigned", "items", id, `assigned you: ${body.title}`);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Adds a new item inside the caller's transaction with the rules of POST /api/items (F2): the people and codes
// must be known, only a project uses a template, and a project made from a template gets its milestones and
// defaults (legacy create with tplMilestones). Writes the "created" history line. Returns the new id or the 400 refusal.
export async function addItem(db: Db, body: ItemCreate, origin: ItemOrigin, createdBy: number): Promise<number | ItemRefusal> {
  if (body.templateId !== undefined && body.kind !== "project") {
    return { statusCode: 400, error: "templateId: Only projects use a template." };
  }
  const unknownReference = await findUnknownReference(db, body);
  if (unknownReference) return { statusCode: 400, error: unknownReference };
  const template = body.templateId === undefined ? null : await findProjectTemplate(db, body.templateId);
  if (body.templateId !== undefined && !template) {
    return { statusCode: 400, error: "templateId: No project template has this code." };
  }
  const id = await insertItem(db, template ? withTemplateDefaults(body, template) : body, origin, createdBy);
  if (template) await addTemplateMilestones(db, id, template.code, body.start ?? null);
  await writeHistory(db, id, createdBy, "created", null, null, null);
  return id;
}

// Fills what a template gives a new project when the form leaves it empty (legacy create): the template's
// work type, and a due date that many days after the start as the template's last milestone.
function withTemplateDefaults(body: ItemCreate, template: ProjectTemplate): ItemCreate {
  const daysToLastMilestone = template.lastDaysAfterStart;
  const dueFromTemplate = body.start && daysToLastMilestone !== null ? addDays(body.start, daysToLastMilestone) : null;
  return { ...body, type: body.type ?? template.workType, due: body.due ?? dueFromTemplate };
}

// Adds the item row with its origin and goal ("_adhoc" is Ad hoc, Q19). It starts Assigned,
// and is ordered by its creation time in milliseconds, as in the artifact. An empty description is not set.
// A routine without a cadence is weekly, the artifact's default.
async function insertItem(db: Db, body: ItemCreate, origin: ItemOrigin, createdBy: number): Promise<number> {
  const result = await db.query(
    `INSERT INTO items (kind, title, owner_id, is_ad_hoc, work_type, brand, initiative, cadence, start_date,
       due_date, content_type, publish_date, activity_type, quantity, priority, extra, sort_order, created_by, updated_by,
       source, request_id, description, goal_id)
     VALUES ($1, $2, $3, $20, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
       (extract(epoch FROM clock_timestamp()) * 1000)::bigint, $16, $16, $17, $18, $19, $21)
     RETURNING id`,
    [
      body.kind,
      body.title,
      body.owner ?? null,
      body.type ?? null,
      body.brand ?? null,
      body.initId ?? null,
      body.cadence ?? (body.kind === "routine" ? "weekly" : null),
      body.start ?? null,
      body.due ?? null,
      body.contentType ?? null,
      body.publishDate ?? null,
      body.actType,
      body.qty ?? 1,
      body.priority ?? "medium",
      JSON.stringify({ ...(body.when && { when: body.when }), ...(body.templateId && { template: body.templateId }) }),
      createdBy,
      origin.source,
      origin.requestId,
      origin.desc || null,
      body.goalId === "_adhoc",
      body.goalId === "_adhoc" ? null : body.goalId,
    ],
  );
  return Number(result.rows[0].id);
}

// Changes only the sent fields of an item (F3, F4) in one transaction: the row, its history,
// and the notifications. A value equal to the stored one is not a change and writes nothing.
// An undo (F48) sends expectedUpdatedAt: it is refused when the item changed since, writes "<Label> undone"
// history, and, as the artifact's undo, notifies no one. An undo that leaves Done takes back the approval
// (legacy rvok's undo); an undo into Done is a new approval and needs `approve`, so it is not sent to review.
export async function updateItem(
  db: DbWithTransactions,
  id: number,
  { expectedUpdatedAt, ...changes }: ItemUpdate,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  const isUndo = expectedUpdatedAt !== undefined;
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    const ownerRefusal = await checkOwnerRule(transaction, before, actor);
    if (ownerRefusal) return ownerRefusal;
    const undoRefusal = isUndo && (await checkUndoConflict(transaction, id, expectedUpdatedAt));
    if (undoRefusal) return undoRefusal;
    const unknownReference = await findUnknownReference(transaction, keepNewReferences(before, changes));
    if (unknownReference) return { statusCode: 400, error: unknownReference };
    const dependencyRefusal = changes.dependsOn && (await checkNewDependencies(transaction, before, changes.dependsOn));
    if (dependencyRefusal) return { statusCode: 400, error: dependencyRefusal };
    const wanted = fillPublishedOn(before, isUndo ? changes : sendClosingToReview(before, changes, actor));
    const changed = listChangedFields(before, wanted);
    const fieldRefusal = findFieldRefusal(before, wanted, changed, actor);
    if (fieldRefusal) return fieldRefusal;
    // A member's close turned into a review is the artifact's Submit for review (legacy `submitReview`).
    const submittedForReview = changed.includes("status") && wanted.status !== changes.status;
    const undoesApproval = isUndo && changed.includes("status") && before.status === "done";
    if (changed.length > 0) {
      await saveItemChanges(transaction, before, wanted, changed, actor.memberId, { isUndo, submittedForReview, undoesApproval });
      if (!isUndo) await notifyAboutUpdate(transaction, before, wanted, changed, actor.memberId, submittedForReview);
    }
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Saves the changed fields of one item, its helpers and dependencies, and a history line per changed field.
// Used by a single PATCH and by each item of a bulk edit, so both save and record a change the same way.
// Work that becomes Done moves the pipeline request it came from to Delivered (F5, legacy afterDone from moveField).
export async function saveItemChanges(
  db: Db,
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  changedBy: number,
  { isUndo, submittedForReview, undoesApproval }: { isUndo: boolean; submittedForReview: boolean; undoesApproval: boolean },
) {
  await updateItemRow(db, before, wanted, changed, changedBy, submittedForReview, undoesApproval);
  if (changed.includes("helpers")) await replaceHelpers(db, before.id, wanted.helpers ?? []);
  if (changed.includes("dependsOn")) await replaceDependencies(db, before.id, wanted.dependsOn ?? []);
  for (const field of changed) {
    const [oldValue, newValue] = await describeForHistory(db, field, before, wanted);
    const action = findHistoryAction(field, isUndo, undoesApproval && wanted.status === "review");
    await writeHistory(db, before.id, changedBy, action, field, oldValue, newValue);
  }
  if (changed.includes("status") && wanted.status === "done" && before.requestId !== null) {
    await deliverLinkedRequest(db, before.requestId, changedBy);
  }
}

// The undo check (F48, Q44): refuses with 409 when the item's stored updated_at is not the one the undo saw.
// It runs after the row lock, so no one can write in between. PostgreSQL keeps microseconds and the API sends
// milliseconds, so the stored time is cut to milliseconds before comparing.
async function checkUndoConflict(db: Db, id: number, expectedUpdatedAt: string): Promise<ItemRefusal | null> {
  const result = await db.query(
    "SELECT date_trunc('milliseconds', updated_at) = $2::timestamptz AS unchanged FROM items WHERE id = $1",
    [id, expectedUpdatedAt],
  );
  return result.rows[0].unchanged ? null : refusals.changedSinceUndo;
}

// The history action of one changed field: "updated" for a normal change; for an undo "undone",
// or "approval_undone" for the status of approved work taken back to review.
function findHistoryAction(field: keyof ItemChanges, isUndo: boolean, undoesApprovalToReview: boolean): HistoryAction {
  if (!isUndo) return "updated";
  return field === "status" && undoesApprovalToReview ? "approval_undone" : "undone";
}

// Sends the notifications of a change (F3, F4): the people it concerns, and the reviewers when the work
// moved to Review. The artifact says "submitted for review" when a member's close was turned into a review,
// and "sent for review" when the status was set to Review (legacy `submitReview`, `moveField`).
async function notifyAboutUpdate(
  db: Db,
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  from: number,
  submittedForReview: boolean,
) {
  await notifyAboutChanges(db, before, wanted, changed, from);
  await notifyReviewersOfReview(db, before, wanted, changed, from, submittedForReview);
}

// Tells the reviewers when a change moved the work to Review (F4). The artifact says "submitted for review"
// when a member's close was turned into a review, and "sent for review" when the status was set to Review.
export async function notifyReviewersOfReview(
  db: Db,
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  from: number,
  submittedForReview: boolean,
) {
  if (!changed.includes("status") || wanted.status !== "review") return;
  const verb = submittedForReview ? "submitted for review" : "sent for review";
  await notifyReviewers(db, before.id, `${verb}: ${wanted.title ?? before.title}`, from);
}

// Reads one item that is not deleted and locks its row until the transaction ends,
// so two people saving at once cannot overwrite each other's checks.
export async function lockItemById(db: Db, id: number): Promise<Item | null> {
  const result = await db.query(`SELECT ${itemColumns} FROM items WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toItem(result.rows[0]) : null;
}

// Reads the items that are not deleted among the ids and locks their rows until the transaction ends, in id order,
// so two writes that lock several items at once always lock them in the same order.
export async function lockItemsByIds(db: Db, ids: number[]): Promise<Item[]> {
  const result = await db.query(
    `SELECT ${itemColumns} FROM items WHERE id = ANY($1::int[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
    [ids],
  );
  return result.rows.map(toItem);
}

// Locks an item and applies the owner rule, for the writes on its sub-tasks and milestones.
// Returns the item, or the refusal.
export async function lockOwnItem(db: Db, id: number, actor: Actor): Promise<Item | ItemRefusal> {
  const item = await lockItemById(db, id);
  if (!item) return refusals.notFound;
  return (await checkOwnerRule(db, item, actor)) ?? item;
}

// The owner rule (spec section 5): the caller owns the item, or it has no owner and the caller made it,
// or the caller has `editOthers`. Helpers may not edit (Q5). Otherwise the artifact's toast names the owner.
export async function checkOwnerRule(db: Db, item: Item, actor: Actor): Promise<ItemRefusal | null> {
  const ownsItem = item.owner === actor.memberId || (item.owner === null && item.createdBy === actor.memberId);
  if (ownsItem || actor.can.editOthers) return null;
  const ownerName = item.owner === null ? "no one yet" : await findMemberName(db, item.owner);
  return {
    statusCode: 403,
    error: `You can change your own work only. This belongs to ${ownerName}. Ask Priyanka or Amit.`,
  };
}

// Reads a team member's first name.
async function findMemberName(db: Db, memberId: number): Promise<string> {
  const result = await db.query("SELECT name FROM team_members WHERE id = $1", [memberId]);
  return String(result.rows[0].name);
}

// Checks that a goal id is a goal that is not deleted, the people are active team members and the codes are in their
// settings lists. Returns the 400 message for the first one that is not, or null when all are known.
export async function findUnknownReference(
  db: Db,
  fields: Partial<Record<"goalId" | "owner" | "blockWho" | keyof typeof listOfField, string | number | null>> & { helpers?: number[] },
): Promise<string | null> {
  if (typeof fields.goalId === "number" && !(await isLinkableGoal(db, fields.goalId))) {
    return "goalId: No goal has this id.";
  }
  if (fields.owner != null && !(await areActiveMembers(db, [Number(fields.owner)]))) {
    return "owner: No active team member has this id.";
  }
  if (fields.blockWho != null && !(await areActiveMembers(db, [Number(fields.blockWho)]))) {
    return "blockWho: No active team member has this id.";
  }
  if (fields.helpers && !(await areActiveMembers(db, fields.helpers))) {
    return "helpers: Every helper must be an active team member.";
  }
  for (const field of Object.keys(listOfField) as (keyof typeof listOfField)[]) {
    const code = fields[field];
    if (code != null && !(await isListCode(db, listOfField[field], String(code)))) {
      return `${field}: This code is not in the ${listOfField[field]} list.`;
    }
  }
  return null;
}

// Narrows a change to the references that are new to the item: the goal, the owner and the blocker owner only when
// they change, and only the added helpers. Only they are checked, so someone who has since left the team, or a goal
// deleted since, stays on the item and does not block later changes.
export function keepNewReferences(item: Item, changes: ItemChanges): ItemChanges {
  const goalId = changes.goalId === item.goalId ? undefined : changes.goalId;
  const owner = changes.owner === item.owner ? undefined : changes.owner;
  const blockWho = changes.blockWho === item.blockWho ? undefined : changes.blockWho;
  const helpers = changes.helpers && listAddedHelpers(item, changes.helpers);
  return { ...changes, goalId, owner, blockWho, helpers };
}

// Checks the items an item is to wait on (F27). It cannot wait on itself, and each newly added one must be
// open work that is not a routine, archived or deleted, the items the artifact's "Waiting on" picker offers.
// Ones already listed stay even if they have closed since. Returns the 400 message, or null.
async function checkNewDependencies(db: Db, item: Item, dependsOn: number[]): Promise<string | null> {
  if (dependsOn.includes(item.id)) return "dependsOn: An item cannot wait on itself.";
  const added = [...new Set(dependsOn)].filter((id) => !item.dependsOn.includes(id));
  const result = await db.query(
    `SELECT count(*)::int AS total FROM items
     WHERE id = ANY($1::int[]) AND deleted_at IS NULL AND NOT archived AND kind <> 'routine'
       AND status NOT IN ('done', 'dropped')`,
    [added],
  );
  if (Number(result.rows[0].total) === added.length) return null;
  return "dependsOn: Each item it waits on must be open work that is not a routine or archived.";
}

// Lists the helpers in a change who are not helpers of the item yet.
function listAddedHelpers(item: Item, helpers: number[]): number[] {
  return helpers.filter((memberId) => !item.helpers.includes(memberId));
}

// Tells whether every id belongs to an active team member.
export async function areActiveMembers(db: Db, memberIds: number[]): Promise<boolean> {
  const result = await db.query("SELECT count(*)::int AS total FROM team_members WHERE id = ANY($1::int[]) AND active", [
    memberIds,
  ]);
  return Number(result.rows[0].total) === new Set(memberIds).size;
}

// Tells whether a code is a value of the settings list (hidden values count, they stay on old records).
export async function isListCode(db: Db, list: string, code: string): Promise<boolean> {
  const result = await db.query("SELECT 1 FROM list_values WHERE list = $1 AND code = $2", [list, code]);
  return result.rows.length > 0;
}

// F4: a caller without `approve` who tries to close open work (done or dropped) sends it for review instead.
function sendClosingToReview(before: Item, changes: ItemChanges, actor: Actor): ItemChanges {
  const closing = changes.status === "done" || changes.status === "dropped";
  if (!closing || actor.can.approve || isClosed(before.status)) return changes;
  return { ...changes, status: "review" };
}

// F33: marking content Published fills "published on" with today (India) when it is empty (legacy setf).
function fillPublishedOn(before: Item, changes: ItemChanges): ItemChanges {
  const publishes = changes.cstage === "published" && before.cstage !== "published";
  const publishedOn = "publishedOn" in changes ? changes.publishedOn : before.publishedOn;
  if (!publishes || publishedOn != null) return changes;
  return { ...changes, publishedOn: new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()) };
}

// Tells whether a status closes the work.
export function isClosed(status: Item["status"] | undefined): boolean {
  return status === "done" || status === "dropped";
}

// Lists the sent fields whose value differs from the stored one.
export function listChangedFields(before: Item, wanted: ItemChanges): (keyof ItemChanges)[] {
  return (Object.keys(wanted) as (keyof ItemChanges)[]).filter(
    (field) => JSON.stringify(comparable(field, before[field])) !== JSON.stringify(comparable(field, wanted[field])),
  );
}

// Puts a value in the form it is compared and written to history in:
// helpers and dependencies as sorted ids without repeats, empty text as null.
function comparable(field: keyof ItemChanges, value: unknown): unknown {
  if (field === "helpers" || field === "dependsOn") return [...new Set(value as number[])].sort((a, b) => a - b);
  return value === "" || value === undefined ? null : value;
}

// The field rules of spec section 6 for the fields that really change, in the artifact's order (legacy `denied`).
export function findFieldRefusal(
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  actor: Actor,
): ItemRefusal | null {
  const statusChanges = changed.includes("status");
  const closesOrSendsBack = isClosed(wanted.status) || wanted.status === "revise";
  if (statusChanges && !actor.can.approve && (closesOrSendsBack || isClosed(before.status))) {
    return refusals.closeOrReopen;
  }
  const actTypeAfter = "actType" in wanted ? wanted.actType : before.actType;
  if (statusChanges && wanted.status === "review" && before.kind !== "routine" && !actTypeAfter) {
    return refusals.activityTypeNeeded;
  }
  if ((changed.includes("owner") || changed.includes("helpers")) && !actor.can.reassign) return refusals.reassign;
  // A set due date moves to another day only through the date-change route, with a reason, dueOrig and a
  // dueHist entry (F19, legacy dueChange). Clearing it is a plain change for `dates` holders (legacy `denied`).
  if (changed.includes("due") && before.due !== null) {
    if (!actor.can.dates) return refusals.moveDue;
    if (wanted.due != null) return refusals.dueNeedsReason;
  }
  const changesOutput = changed.includes("qty") || (changed.includes("actType") && before.actType !== null);
  if (before.status === "done" && !actor.can.approve && changesOutput) return refusals.approvedLocked;
  // A set publish date moves only with `dates`; others request it (legacy "Priyanka test" Nov 16).
  if (changed.includes("publishDate") && before.publishDate !== null && !actor.can.dates) return refusals.movePublishDate;
  // Published content keeps a published link (F33); the link itself may still be corrected, even after approval.
  const clearsPublishedLink = changed.includes("publishedUrl") && !wanted.publishedUrl;
  if (clearsPublishedLink && before.cstage === "published" && !changed.includes("cstage")) return refusals.publishedLinkKept;
  const contentStageRefusal = changed.includes("cstage") ? findContentStageRefusal(before, wanted, actor) : null;
  if (contentStageRefusal) return contentStageRefusal;
  return findMenuRefusal(before, wanted, changed, actor);
}

// The rules of the ⋯ menu fields (F28): only a one-off task and a project turn into each other (legacy tokind),
// archiving needs `delete` (legacy denied), and the DEMO label is admin only (spec section 6).
function findMenuRefusal(before: Item, wanted: ItemChanges, changed: (keyof ItemChanges)[], actor: Actor): ItemRefusal | null {
  if (changed.includes("kind") && (before.kind === "routine" || wanted.kind === "routine")) return refusals.turnIntoRoutine;
  if (changed.includes("archived") && !actor.can.delete) return refusals.archive;
  if (changed.includes("demo") && !actor.isAdmin) return refusals.demoLabel;
  return null;
}

// The content stage rules (F33, legacy setf and "Priyanka test" Nov 12): Published needs a published link;
// without `approve` a caller cannot set Approved, can set Published only after Approved, and cannot move
// approved or published content back.
function findContentStageRefusal(before: Item, wanted: ItemChanges, actor: Actor): ItemRefusal | null {
  const publishedUrl = "publishedUrl" in wanted ? wanted.publishedUrl : before.publishedUrl;
  if (wanted.cstage === "published" && !publishedUrl) return refusals.publishedLinkNeeded;
  if (actor.can.approve) return null;
  if (wanted.cstage === "approved") return refusals.approveContent;
  if (wanted.cstage === "published") return before.cstage === "approved" ? null : refusals.publishBeforeApproval;
  if (before.cstage === "approved" || before.cstage === "published") return refusals.approvedContentLocked;
  return null;
}

// Saves the changed fields, updatedAt and updatedBy, and the effects of a status change.
// Work submitted for review records when and by whom, as legacy `submitReview` does; a plain move
// to Review does not (legacy `moveField`). An undone approval clears when and by whom it was approved and
// closed, so Output no longer counts it (legacy left them set, a bug).
async function updateItemRow(
  db: Db,
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  changedBy: number,
  submittedForReview: boolean,
  undoesApproval: boolean,
) {
  const values: unknown[] = [before.id, changedBy];
  const assignments = ["updated_at = now()", "updated_by = $2"];
  for (const field of changed) {
    const column = columnOfField[field];
    if (!column) continue;
    values.push(comparable(field, wanted[field]));
    assignments.push(`${column} = $${values.length}`);
  }
  if (changed.includes("goalId")) {
    values.push(wanted.goalId === "_adhoc", wanted.goalId === "_adhoc" ? null : wanted.goalId);
    assignments.push(`is_ad_hoc = $${values.length - 1}`, `goal_id = $${values.length}`);
  }
  const extra = Object.fromEntries(changed.filter((field) => extraFields.includes(field)).map((field) => [field, wanted[field]]));
  if (Object.keys(extra).length > 0) {
    values.push(JSON.stringify(extra));
    assignments.push(`extra = extra || $${values.length}::jsonb`);
  }
  if (changed.includes("status")) assignments.push(...statusEffects(before.status, wanted.status));
  if (submittedForReview) assignments.push("review_at = now()", "review_by = $2");
  if (undoesApproval) assignments.push("approved_at = NULL", "approved_by = NULL", "done_at = NULL");
  await db.query(`UPDATE items SET ${assignments.join(", ")} WHERE id = $1`, values);
}

// The columns a status change also sets (F4): Done records when and by whom ($2) it was approved;
// Waiting marks the item blocked; leaving Waiting clears blocked, blockedSince and escalatedAt.
export function statusEffects(oldStatus: Item["status"], newStatus: ItemChanges["status"]): string[] {
  const effects: string[] = [];
  if (newStatus === "done") effects.push("done_at = now()", "approved_at = now()", "approved_by = $2");
  if (newStatus === "waiting") effects.push("blocked = true", "blocked_since = COALESCE(blocked_since, now())");
  if (oldStatus === "waiting") effects.push("blocked = false", "blocked_since = NULL", "escalated_at = NULL");
  return effects;
}

// Replaces an item's helpers with the given members.
async function replaceHelpers(db: Db, itemId: number, helpers: number[]) {
  await db.query("DELETE FROM item_helpers WHERE item_id = $1", [itemId]);
  await db.query("INSERT INTO item_helpers (item_id, member_id) SELECT $1, unnest($2::int[])", [
    itemId,
    [...new Set(helpers)],
  ]);
}

// Replaces the items an item waits on with the given ones. Rows that point at deleted items stay,
// so an item restored from the trash is waited on again. A row that is still there (its item was deleted
// after the caller read the list, or is in the trash) is kept as it is instead of failing the change.
async function replaceDependencies(db: Db, itemId: number, dependsOn: number[]) {
  await db.query(
    `DELETE FROM item_dependencies WHERE item_id = $1
       AND depends_on_id IN (SELECT id FROM items WHERE deleted_at IS NULL)`,
    [itemId],
  );
  await db.query(
    "INSERT INTO item_dependencies (item_id, depends_on_id) SELECT $1, unnest($2::int[]) ON CONFLICT DO NOTHING",
    [itemId, [...new Set(dependsOn)]],
  );
}

// The old and new value of a changed field as its history line keeps them. The items an item waits on
// are kept with their titles, so the line still reads well after an item is renamed or deleted.
async function describeForHistory(db: Db, field: keyof ItemChanges, before: Item, wanted: ItemChanges): Promise<[unknown, unknown]> {
  const oldValue = comparable(field, before[field]);
  const newValue = comparable(field, wanted[field]);
  if (field !== "dependsOn") return [oldValue, newValue];
  return [await listItemTitles(db, oldValue as number[]), await listItemTitles(db, newValue as number[])];
}

// Reads the id and title of each listed item, in the order of the ids.
async function listItemTitles(db: Db, ids: number[]): Promise<{ id: number; title: string }[]> {
  const result = await db.query("SELECT id, title FROM items WHERE id = ANY($1::int[])", [ids]);
  const titles = new Map(result.rows.map((row) => [Number(row.id), String(row.title)]));
  return ids.map((id) => ({ id, title: titles.get(id) ?? "" }));
}

// The actions an item's history line can record. The review and date actions are slice 2b's,
// the sub-task, milestone and template actions slice 2c's, the attachment and escalation actions slice 2d's,
// the duplicate, trash and undo actions slice 2e's, the check-in action slice 3's, the routine tick slice 4's.
type HistoryAction =
  | "created"
  | "updated"
  | "submitted"
  | "approved"
  | "sent_back"
  | "date_changed"
  | "date_change_requested"
  | "date_request_approved"
  | "date_request_declined"
  | "subtasks_added"
  | "subtask_updated"
  | "subtasks_reordered"
  | "milestone_added"
  | "milestone_updated"
  | "template_applied"
  | "milestones_dated"
  | "link_added"
  | "file_added"
  | "attachment_removed"
  | "attachment_restored"
  | "escalated"
  | "duplicated"
  | "deleted"
  | "restored"
  | "undone"
  | "approval_undone"
  | "checkin"
  | "routine_tick";

// Records one line of an item's history: who (null for a server job), what action, and for a change
// the field, old and new value.
export async function writeHistory(
  db: Db,
  itemId: number,
  by: number | null,
  action: HistoryAction,
  field: string | null,
  oldValue: unknown,
  newValue: unknown,
) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
     VALUES ('items', $1, now(), $2, $3, $4, $5, $6)`,
    [itemId, by, action, field, field === null ? null : JSON.stringify(oldValue), field === null ? null : JSON.stringify(newValue)],
  );
}

// Tells the people a change concerns (F3): a new owner and new helpers are "assigned",
// people newly @mentioned in the details get a "mention" with the details text,
// and a new blocker owner gets a "mention" asking them to clear it (F26, legacy CHG.fld blockWho).
async function notifyAboutChanges(
  db: Db,
  before: Item,
  wanted: ItemChanges,
  changed: (keyof ItemChanges)[],
  from: number,
) {
  const title = wanted.title ?? before.title;
  if (changed.includes("owner") && wanted.owner != null) {
    await notify(db, [wanted.owner], from, "assigned", "items", before.id, `assigned you: ${title}`);
  }
  if (changed.includes("helpers")) {
    const added = listAddedHelpers(before, wanted.helpers ?? []);
    await notify(db, added, from, "assigned", "items", before.id, `added you as a helper on: ${title}`);
  }
  if (changed.includes("desc")) {
    const alreadyMentioned = findMentionedMemberIds(before.desc);
    const added = findMentionedMemberIds(wanted.desc ?? "").filter((memberId) => !alreadyMentioned.includes(memberId));
    await notify(db, added, from, "mention", "items", before.id, wanted.desc ?? "");
  }
  if (changed.includes("blockWho") && wanted.blockWho != null) {
    await notify(db, [wanted.blockWho], from, "mention", "items", before.id, `needs you to clear a blocker on: ${title}`);
  }
}

// Marks an item as changed now by the given member, after a change to one of its sub-tasks or milestones.
export async function markItemChanged(db: Db, itemId: number, memberId: number) {
  await db.query("UPDATE items SET updated_at = now(), updated_by = $2 WHERE id = $1", [itemId, memberId]);
}

// Tells the reviewers (active admins and ops, legacy `reviewers`) about work sent to review (F4, F5)
// or a request to move a date (F19), with the given text.
export async function notifyReviewers(db: Db, itemId: number, text: string, from: number) {
  const reviewers = await db.query("SELECT id FROM team_members WHERE role IN ('admin', 'ops') AND active");
  await notify(db, reviewers.rows.map((row) => Number(row.id)), from, "review", "items", itemId, text);
}

// Finds the member ids mentioned in text, written `@{memberId}` (F52).
export function findMentionedMemberIds(text: string): number[] {
  return [...text.matchAll(/@\{(\d{1,9})\}/g)].map((match) => Number(match[1]));
}

// Writes one notification about an item, goal, request or team update to each listed member, leaving out the sender
// and anyone who is not an active team member, as the artifact's `notify` does. The text is cut to 600 characters like
// the artifact's. A server job sends with no sender (null).
export async function notify(
  db: Db,
  to: number[],
  from: number | null,
  kind: "assigned" | "mention" | "review" | "comment" | "request",
  refType: "items" | "goals" | "requests" | "updates",
  refId: number,
  text: string,
) {
  await db.query(
    `INSERT INTO notifications (to_member, from_member, kind, ref_type, ref_id, text, at)
     SELECT id, $2::int, $3, $4, $5, $6, now() FROM team_members
     WHERE id = ANY($1::int[]) AND id IS DISTINCT FROM $2::int AND active`,
    [to, from, kind, refType, refId, text.slice(0, 600)],
  );
}

// Turns an items row into the Item contract. Empty text becomes "", "not set" stays null.
function toItem(row: Record<string, unknown>): Item {
  return ItemSchema.parse({
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: row.status,
    health: row.health,
    priority: row.priority,
    owner: row.owner_id,
    helpers: row.helpers,
    type: row.work_type,
    brand: row.brand,
    goalId: row.is_ad_hoc ? "_adhoc" : row.goal_id,
    initId: row.initiative,
    cadence: row.cadence,
    when: row.when,
    active: row.active,
    start: row.start_date,
    due: row.due_date,
    dueOrig: row.due_original,
    estHours: row.est_hours,
    desc: row.description ?? "",
    deliverables: row.deliverables ?? "",
    contentType: row.content_type,
    channel: row.channel,
    publishDate: row.publish_date,
    cstage: row.content_stage,
    publishedUrl: row.published_url,
    publishedOn: row.published_on,
    requestId: row.request_id,
    template: row.template,
    actType: row.activity_type,
    qty: row.quantity,
    reviewAsk: row.review_ask ?? "",
    reviewNote: row.review_note ?? "",
    reviewAt: toTimestamp(row.review_at),
    reviewBy: row.review_by,
    approvedAt: toTimestamp(row.approved_at),
    approvedBy: row.approved_by,
    doneAt: toTimestamp(row.done_at),
    blocked: row.blocked,
    blockedSince: toTimestamp(row.blocked_since),
    blockNote: row.block_note ?? "",
    blockWho: row.block_who,
    blockDept: row.block_dept,
    blockEta: row.block_eta,
    escalatedAt: toTimestamp(row.escalated_at),
    dependsOn: row.depends_on,
    dueReq: row.due_request === null ? null : withIsoTime(row.due_request as { at: string }),
    dueHist: (row.due_history as { at: string }[]).map(withIsoTime),
    subtasks: (row.subtasks as { doneAt: string | null }[]).map(withIsoDoneAt),
    milestones: (row.milestones as { doneAt: string | null }[]).map(withIsoDoneAt),
    log: (row.routine_log as { at: string }[]).map(withIsoTime),
    attachmentCount: row.attachment_count,
    commentCount: row.comment_count,
    lastCheck: row.last_check === null ? null : withIsoTime(row.last_check as { at: string }),
    streak: row.streak,
    archived: row.archived,
    demo: row.demo,
    source: row.source,
    order: Number(row.sort_order),
    createdAt: toTimestamp(row.created_at),
    createdBy: row.created_by,
    updatedAt: toTimestamp(row.updated_at),
    updatedBy: row.updated_by,
  });
}

// Turns a timestamp read from PostgreSQL into an ISO 8601 string, or null when it is not set.
export function toTimestamp(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : null;
}

// Turns the `doneAt` of a sub-task or milestone, read as JSON, into the same ISO 8601 form as every other timestamp.
function withIsoDoneAt<Entry extends { doneAt: string | null }>(entry: Entry): Entry {
  return { ...entry, doneAt: entry.doneAt === null ? null : new Date(entry.doneAt).toISOString() };
}

// Turns the `at` of a due change or due request, read as JSON, into the same ISO 8601 form as every other timestamp.
function withIsoTime<Entry extends { at: string }>(entry: Entry): Entry {
  return { ...entry, at: new Date(entry.at).toISOString() };
}
