import { CommentSchema, type Comment, type CommentCreate, type CommentListQuery, type OkResult } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { goalRefusals } from "./goals";
import { findMentionedMemberIds, notify, refusals as itemRefusals, toTimestamp, type Actor, type ItemRefusal } from "./items";
import { requestRefusals } from "./requests";

// A kind of record people can comment on.
type CommentRecordType = CommentListQuery["type"];

// The refusals of comment deletes (slice 7 brief, decision 4).
const commentRefusals = {
  notFound: { statusCode: 404, error: "Comment not found." },
  delete: { statusCode: 403, error: "Only the author or an admin can delete this comment." },
} satisfies Record<string, ItemRefusal>;

// The "not found" answer of each record type, the same text its own routes answer.
const recordNotFound: Record<CommentRecordType, ItemRefusal> = {
  items: itemRefusals.notFound,
  goals: goalRefusals.notFound,
  requests: requestRefusals.notFound,
};

// The table of each record type and the column of the person told about its comments: the owner of an item or goal,
// the assignee of a request (legacy addComment).
const recordTables: Record<CommentRecordType, { table: string; toldColumn: string }> = {
  items: { table: "items", toldColumn: "owner_id" },
  goals: { table: "goals", toldColumn: "owner_id" },
  requests: { table: "requests", toldColumn: "assignee_id" },
};

// Lists the comments of a record that is not deleted, newest first, of every kind (F17). A deleted or unknown record
// answers its "not found".
export async function listComments(db: Db, query: CommentListQuery): Promise<Comment[] | ItemRefusal> {
  const { table } = recordTables[query.type];
  const record = await db.query(`SELECT 1 FROM ${table} WHERE id = $1 AND deleted_at IS NULL`, [query.id]);
  if (record.rows.length === 0) return recordNotFound[query.type];
  const result = await db.query(
    `SELECT id, record_type, record_id, "by", text, mentions, kind, health, at FROM comments
     WHERE record_type = $1 AND record_id = $2 ORDER BY at DESC, id DESC`,
    [query.type, query.id],
  );
  return result.rows.map(toComment);
}

// Lists the comments of every item, goal and request that is not deleted, oldest first (the data export, F46).
export async function listAllComments(db: Db): Promise<Comment[]> {
  const result = await db.query(
    `SELECT id, record_type, record_id, "by", text, mentions, kind, health, at FROM comments
     WHERE (record_type = 'items' AND record_id IN (SELECT id FROM items WHERE deleted_at IS NULL))
       OR (record_type = 'goals' AND record_id IN (SELECT id FROM goals WHERE deleted_at IS NULL))
       OR (record_type = 'requests' AND record_id IN (SELECT id FROM requests WHERE deleted_at IS NULL))
     ORDER BY at, id`,
  );
  return result.rows.map(toComment);
}

// Adds a comment (F17) in one transaction with its notifications, as legacy addComment: each active member @named
// gets a "mention"; the record's owner or assignee gets a "comment" unless they were @named. notify leaves out the
// author and inactive members. A deleted or unknown record answers its "not found".
export async function addComment(db: DbWithTransactions, body: CommentCreate, actor: Actor): Promise<Comment | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const { type, id } = body.ref;
    const record = await lockRecordForComment(transaction, type, id);
    if (!record) return recordNotFound[type];
    const mentions = await findActiveMentions(transaction, body.text);
    const inserted = await transaction.query(
      `INSERT INTO comments (record_type, record_id, "by", text, mentions, kind, at)
       VALUES ($1, $2, $3, $4, $5, 'comment', now())
       RETURNING id, record_type, record_id, "by", text, mentions, kind, health, at`,
      [type, id, actor.memberId, body.text, mentions],
    );
    await notify(transaction, mentions, actor.memberId, "mention", type, id, body.text);
    const told = record.told === null || mentions.includes(record.told) ? [] : [record.told];
    await notify(transaction, told, actor.memberId, "comment", type, id, body.text);
    return toComment(inserted.rows[0]);
  });
}

// Deletes a comment for good (decision 4), whatever its kind. Only its author or an admin may; a comment of a deleted
// record answers "Comment not found.", as the record cannot be read. The record is locked before the comment, in the
// same order as a post and the trash purge, so two of them at once cannot deadlock.
export async function deleteComment(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const found = await transaction.query("SELECT record_type, record_id FROM comments WHERE id = $1", [id]);
    if (found.rows.length === 0) return commentRefusals.notFound;
    const { record_type: type, record_id: recordId } = found.rows[0];
    if (!(await lockRecordForComment(transaction, type as CommentRecordType, Number(recordId)))) return commentRefusals.notFound;
    const locked = await transaction.query('SELECT "by" FROM comments WHERE id = $1 FOR UPDATE', [id]);
    if (locked.rows.length === 0) return commentRefusals.notFound;
    if (locked.rows[0].by !== actor.memberId && !actor.isAdmin) return commentRefusals.delete;
    await transaction.query("DELETE FROM comments WHERE id = $1", [id]);
    const result: OkResult = { ok: true };
    return result;
  });
}

// Locks a record that is not deleted against a delete while its comment is written, and returns who is told about its
// comments (null when nobody is set), or null when the record does not exist or is deleted.
async function lockRecordForComment(db: Db, type: CommentRecordType, id: number): Promise<{ told: number | null } | null> {
  const { table, toldColumn } = recordTables[type];
  const result = await db.query(`SELECT ${toldColumn} AS told FROM ${table} WHERE id = $1 AND deleted_at IS NULL FOR SHARE`, [id]);
  if (result.rows.length === 0) return null;
  const told = result.rows[0].told;
  return { told: told === null ? null : Number(told) };
}

// Finds the active members @named in a comment, each once, in the order they are first named (decision 2).
async function findActiveMentions(db: Db, text: string): Promise<number[]> {
  const named = [...new Set(findMentionedMemberIds(text))];
  const active = await db.query("SELECT id FROM team_members WHERE id = ANY($1::int[]) AND active", [named]);
  const activeIds = active.rows.map((row) => Number(row.id));
  return named.filter((memberId) => activeIds.includes(memberId));
}

// Turns a comments row into the Comment contract.
function toComment(row: Record<string, unknown>): Comment {
  return CommentSchema.parse({
    id: row.id,
    ref: { type: row.record_type, id: row.record_id },
    by: row.by,
    text: row.text,
    mentions: row.mentions,
    kind: row.kind,
    h: row.health,
    at: toTimestamp(row.at),
  });
}
