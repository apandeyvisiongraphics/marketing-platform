import type { ItemDetail } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import {
  checkOwnerRule,
  findItemDetail,
  findMentionedMemberIds,
  isClosed,
  lockItemById,
  notify,
  notifyReviewers,
  refusals,
  statusEffects,
  writeHistory,
  type Actor,
  type ItemRefusal,
} from "./items";
import { deliverLinkedRequest } from "./requests";

// The refusals of the review routes. "Already waiting for review." is the artifact's toast; the artifact
// only shows the other buttons when they apply, so the other two messages are ours.
const reviewRefusals = {
  alreadyInReview: { statusCode: 409, error: "Already waiting for review." },
  closed: { statusCode: 409, error: "This work is closed. Reopen it before submitting it for review." },
  notInReview: { statusCode: 409, error: "This work is not waiting for review." },
} satisfies Record<string, ItemRefusal>;

// Submits open work for review (F5, legacy askreview and submitReview), under the owner rule.
// Records what the reviewer should check, when and by whom; moves a content piece to Submitted;
// writes the history line and tells the reviewers, all in one transaction.
export async function submitItemForReview(
  db: DbWithTransactions,
  id: number,
  ask: string,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    const ownerRefusal = await checkOwnerRule(transaction, before, actor);
    if (ownerRefusal) return ownerRefusal;
    if (before.status === "review") return reviewRefusals.alreadyInReview;
    if (isClosed(before.status)) return reviewRefusals.closed;
    if (before.kind !== "routine" && !before.actType) return refusals.activityTypeNeeded;
    const assignments = [
      "status = 'review'",
      "review_ask = $3",
      "review_at = now()",
      "review_by = $2",
      ...statusEffects(before.status, "review"),
    ];
    const stageMove = { stage: "submitted", keptStages: ["published"] };
    await updateReviewedItem(transaction, id, actor.memberId, assignments, ask || null, stageMove);
    await writeHistory(transaction, id, actor.memberId, "submitted", "reviewAsk", before.reviewAsk || null, ask || null);
    await notifyReviewers(transaction, id, withNote(`submitted for review: ${before.title}`, ask), actor.memberId);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Approves and closes work waiting for review (F5, legacy approve and rvok): Done with when and by whom,
// the optional note, a content piece moved to Approved; tells the owner and the person who submitted it.
// The pipeline request the work came from moves to Delivered in the same transaction (F5, legacy afterDone).
export async function approveItem(
  db: DbWithTransactions,
  id: number,
  note: string,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    if (before.status !== "review") return reviewRefusals.notInReview;
    const assignments = [
      "status = 'done'",
      "review_note = $3",
      ...statusEffects(before.status, "done"),
    ];
    const stageMove = { stage: "approved", keptStages: ["published", "approved"] };
    await updateReviewedItem(transaction, id, actor.memberId, assignments, note || null, stageMove);
    await writeHistory(transaction, id, actor.memberId, "approved", "reviewNote", before.reviewNote || null, note || null);
    const toldPeople = [before.owner, before.reviewBy].filter((memberId) => memberId !== null);
    await notify(transaction, toldPeople, actor.memberId, "review", "items", id, withNote(`approved: ${before.title}`, note));
    if (before.requestId !== null) await deliverLinkedRequest(transaction, before.requestId, actor.memberId);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// Sends work waiting for review back to its owner (F5, legacy sendback and rvback): Revision required with
// the note, a content piece moved to Revision required, and the comment "Review: <note>" with its notifications.
export async function sendItemBack(
  db: DbWithTransactions,
  id: number,
  note: string,
  actor: Actor,
): Promise<ItemDetail | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockItemById(transaction, id);
    if (!before) return refusals.notFound;
    if (before.status !== "review") return reviewRefusals.notInReview;
    const assignments = ["status = 'revise'", "review_note = $3"];
    const stageMove = { stage: "revise", keptStages: ["published"] };
    await updateReviewedItem(transaction, id, actor.memberId, assignments, note, stageMove);
    await writeHistory(transaction, id, actor.memberId, "sent_back", "reviewNote", before.reviewNote || null, note);
    const toldPeople = [before.owner, before.reviewBy].filter((memberId) => memberId !== null);
    await addReviewComment(transaction, id, `Review: ${note}`, toldPeople, actor.memberId);
    return (await findItemDetail(transaction, id)) as ItemDetail;
  });
}

// The SQL assignment that moves a content piece's stage along with its review (legacy askreview, afterDone,
// sendback): only items with a content type change, and never from the kept stages. $4 is the new stage
// and $5 the kept stages, both passed as query parameters.
const moveContentStage = `content_stage = CASE WHEN content_type IS NOT NULL AND COALESCE(content_stage, '') <> ALL($5::text[])
    THEN $4::text ELSE content_stage END`;

// Saves a review step on the item row: the given column assignments, where $1 is the item, $2 the person
// acting and $3 the ask or note, plus the content stage move, updatedAt and updatedBy.
async function updateReviewedItem(
  db: Db,
  id: number,
  actingMemberId: number,
  assignments: string[],
  text: string | null,
  stageMove: { stage: string; keptStages: string[] },
) {
  const allAssignments = [...assignments, moveContentStage, "updated_at = now()", "updated_by = $2"];
  await db.query(`UPDATE items SET ${allAssignments.join(", ")} WHERE id = $1`, [
    id,
    actingMemberId,
    text,
    stageMove.stage,
    stageMove.keptStages,
  ]);
}

// Adds the artifact's " · <note>" to a notification text when there is a note.
function withNote(text: string, note: string): string {
  return note ? `${text} · ${note}` : text;
}

// Writes a comment on an item as the artifact's addComment does: people @mentioned get a "mention",
// the other listed people (owner and submitter) get a "comment", both with the comment text.
async function addReviewComment(db: Db, itemId: number, text: string, toldPeople: number[], by: number) {
  const mentioned = findMentionedMemberIds(text);
  await db.query(
    `INSERT INTO comments (record_type, record_id, "by", text, mentions, kind, at)
     VALUES ('items', $1, $2, $3, $4, 'comment', now())`,
    [itemId, by, text, mentioned],
  );
  await notify(db, mentioned, by, "mention", "items", itemId, text);
  const others = toldPeople.filter((memberId) => !mentioned.includes(memberId));
  await notify(db, others, by, "comment", "items", itemId, text);
}
