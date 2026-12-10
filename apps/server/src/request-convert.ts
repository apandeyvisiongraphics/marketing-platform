import type { ItemCreate, ItemDetail, Request, RequestConvert, RequestConvertResult } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { addItem, findItemDetail, notify, refusals as itemRefusals, type Actor, type ItemRefusal } from "./items";
import { findRequest, lockRequestById, requestRefusals, writeRequestHistory } from "./requests";

// The refusals of the convert route that only it has: converting twice (decision 8, legacy hides the button), and a
// request whose text does not fit a card (items keep a title under 200 and a description under 20,000 characters, Q57).
const convertRefusals = {
  alreadyInWork: { statusCode: 409, error: "This request is already in work." },
  titleTooLong: { statusCode: 400, error: "title: A card title has at most 200 characters. Shorten the request title first." },
  descriptionTooLong: {
    statusCode: 400,
    error: "desc: Purpose, details and brief together are too long for one card (20,000 characters). Shorten them first.",
  },
} satisfies Record<string, ItemRefusal>;

// The work type of each request type (legacy cv-go typeMap, L:2070). Other request types get no work type.
const workTypeOfRequestType: Record<string, string> = {
  video: "video",
  landing: "web",
  social: "social",
  blog: "content",
  case: "content",
  print: "design",
  email: "email",
  ads: "ads",
  webfix: "web",
  seo: "tseo",
  deck: "collateral",
  photo: "design",
  event: "events",
};

// Converts a pipeline request into a project or one-off task (F14, legacy cv-go) in one transaction: the item is made
// with the rules of POST /api/items from the request's title, brand, priority and description, linked back to it and
// given copies of its links and files; the request moves to In work with the goal and the owner as assignee; both get
// a history line and the owner is told. Needs `pipeline`; an owner other than the caller also needs `reassign`.
export async function convertRequest(
  db: DbWithTransactions,
  id: number,
  body: RequestConvert,
  actor: Actor,
): Promise<RequestConvertResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const request = await lockRequestById(transaction, id);
    if (!request) return requestRefusals.notFound;
    if (!actor.can.pipeline) return requestRefusals.change;
    const owner = body.owner ?? null;
    if (owner !== null && owner !== actor.memberId && !actor.can.reassign) return itemRefusals.reassign;
    if (request.convertedTo !== null) return convertRefusals.alreadyInWork;
    const description = describeRequest(request);
    if (request.title.length > 200) return convertRefusals.titleTooLong;
    if (description.length > 20000) return convertRefusals.descriptionTooLong;
    const origin = { source: "pipeline", requestId: id, desc: description } as const;
    const itemId = await addItem(transaction, toItemCreate(request, body), origin, actor.memberId);
    if (typeof itemId !== "number") return itemId;
    await copyRequestAttachments(transaction, id, itemId);
    await markRequestConverted(transaction, request, body, itemId, actor.memberId);
    await writeRequestHistory(transaction, id, actor.memberId, "converted", "convertedTo", null, itemId);
    const ownerText = `assigned you (from a pipeline request): ${request.title}`;
    await notify(transaction, owner === null ? [] : [owner], actor.memberId, "assigned", "items", itemId, ownerText);
    const item = (await findItemDetail(transaction, itemId)) as ItemDetail;
    return { item, request: (await findRequest(transaction, id)) as Request };
  });
}

// The new item's fields: what the caller chose, plus the request's title, brand and priority, and the work type
// mapped from its request type.
function toItemCreate(request: Request, body: RequestConvert): ItemCreate {
  const workType = request.reqType === null ? undefined : workTypeOfRequestType[request.reqType];
  return { ...body, title: request.title, brand: request.brand, priority: request.priority, type: workType };
}

// The new item's description (legacy cv-go): the purpose, the details, "Brief:" and the brief, and
// "Requested by <requester> for <account>", the ones that are set, joined by blank lines.
function describeRequest(request: Request): string {
  const requestedBy = request.requester ? `Requested by ${request.requester}${request.account ? ` for ${request.account}` : ""}` : "";
  const parts = [request.purpose, request.details, request.brief ? `Brief:\n${request.brief}` : "", requestedBy];
  return parts.filter(Boolean).join("\n\n");
}

// Copies the request's links and files that are not removed to the item as new rows, oldest first. A copied file row
// points at the same stored file (migration 013), and the request keeps its own rows.
async function copyRequestAttachments(db: Db, requestId: number, itemId: number) {
  await db.query(
    `INSERT INTO attachments (record_type, record_id, kind, url, label, name, storage_key, size_bytes, content_type,
       created_at, created_by)
     SELECT 'items', $2, kind, url, label, name, storage_key, size_bytes, content_type, created_at, created_by
     FROM attachments WHERE record_type = 'requests' AND record_id = $1 AND NOT deleted ORDER BY id`,
    [requestId, itemId],
  );
}

// Moves the request to In work, linked to the item, with the chosen goal (checked when the item was made), and the
// owner as assignee (the old assignee stays when there is no owner), marked changed by the caller.
async function markRequestConverted(db: Db, request: Request, body: RequestConvert, itemId: number, changedBy: number) {
  await db.query(
    `UPDATE requests SET stage = 'converted', converted_item_id = $2, is_ad_hoc = $5, goal_id = $6,
       assignee_id = $3, updated_at = now(), updated_by = $4
     WHERE id = $1`,
    [request.id, itemId, body.owner ?? request.assignee, changedBy, body.goalId === "_adhoc", body.goalId === "_adhoc" ? null : body.goalId],
  );
}
