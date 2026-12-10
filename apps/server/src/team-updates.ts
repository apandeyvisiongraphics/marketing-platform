import { UpdateSchema, type OkResult, type Update, type UpdateCreate, type UpdatePin } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { findMentionedMemberIds, notify, toTimestamp, type Actor, type ItemRefusal } from "./items";

// The refusals of update writes (slice 7 brief, decision 7). "Amit" is the artifact's label for the admin (Q30).
const updateRefusals = {
  notFound: { statusCode: 404, error: "Update not found." },
  pin: { statusCode: 403, error: "Only Amit can pin updates." },
  delete: { statusCode: 403, error: "Only the author or an admin can delete this update." },
} satisfies Record<string, ItemRefusal>;

// Lists every update, pinned first, then newest first (decision 8). Home picks the ones of this week.
export async function listUpdates(db: Db): Promise<Update[]> {
  const result = await db.query(
    `SELECT id, text, "by", pinned, at FROM team_updates ORDER BY pinned DESC, at DESC, id DESC`,
  );
  return result.rows.map(toUpdate);
}

// Posts an update (F23) in one transaction with a "mention" notification to each active member @named in it. notify
// leaves out the author and inactive members. Only an admin may post it pinned.
export async function addUpdate(db: DbWithTransactions, body: UpdateCreate, actor: Actor): Promise<Update | ItemRefusal> {
  const pinned = body.pinned ?? false;
  if (pinned && !actor.isAdmin) return updateRefusals.pin;
  return runInTransaction(db, async (transaction) => {
    const inserted = await transaction.query(
      `INSERT INTO team_updates (text, "by", pinned, at) VALUES ($1, $2, $3, now())
       RETURNING id, text, "by", pinned, at`,
      [body.text, actor.memberId, pinned],
    );
    const update = toUpdate(inserted.rows[0]);
    const mentioned = [...new Set(findMentionedMemberIds(body.text))];
    await notify(transaction, mentioned, actor.memberId, "mention", "updates", update.id, body.text);
    return update;
  });
}

// Pins or unpins an update (F23). Only an admin may.
export async function pinUpdate(db: Db, id: number, body: UpdatePin, actor: Actor): Promise<Update | ItemRefusal> {
  if (!actor.isAdmin) return updateRefusals.pin;
  const result = await db.query(
    `UPDATE team_updates SET pinned = $2 WHERE id = $1 RETURNING id, text, "by", pinned, at`,
    [id, body.pinned],
  );
  if (result.rows.length === 0) return updateRefusals.notFound;
  return toUpdate(result.rows[0]);
}

// Deletes an update for good (decision 7). Only its author or an admin may; the author is read with the row locked,
// in the same transaction as the delete.
export async function deleteUpdate(db: DbWithTransactions, id: number, actor: Actor): Promise<OkResult | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const found = await transaction.query('SELECT "by" FROM team_updates WHERE id = $1 FOR UPDATE', [id]);
    if (found.rows.length === 0) return updateRefusals.notFound;
    if (found.rows[0].by !== actor.memberId && !actor.isAdmin) return updateRefusals.delete;
    await transaction.query("DELETE FROM team_updates WHERE id = $1", [id]);
    const result: OkResult = { ok: true };
    return result;
  });
}

// Turns a team_updates row into the Update contract.
function toUpdate(row: Record<string, unknown>): Update {
  return UpdateSchema.parse({ id: row.id, text: row.text, by: row.by, pinned: row.pinned, at: toTimestamp(row.at) });
}
