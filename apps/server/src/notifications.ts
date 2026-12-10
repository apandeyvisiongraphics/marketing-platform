import { NotificationSchema, type Notification, type NotificationListQuery, type NotificationReadAllResult } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { toTimestamp, type ItemRefusal } from "./items";

// The answer for a notification that is unknown or another member's: the same, so it never reveals another's.
const notificationNotFound: ItemRefusal = { statusCode: 404, error: "Notification not found." };

// The columns read for the Notification contract.
const notificationColumns = "id, to_member, from_member, kind, ref_type, ref_id, text, read, at";

// Lists the member's own notifications, newest first, all of them (F18). `unread` keeps the unread ones only and
// `kind` keeps one kind.
export async function listNotifications(db: Db, memberId: number, query: NotificationListQuery): Promise<Notification[]> {
  const result = await db.query(
    `SELECT ${notificationColumns} FROM notifications
     WHERE to_member = $1 AND ($2::boolean IS NOT TRUE OR NOT read) AND ($3::text IS NULL OR kind = $3)
     ORDER BY at DESC, id DESC`,
    [memberId, query.unread === "true", query.kind ?? null],
  );
  return result.rows.map(toNotification);
}

// Marks one of the member's notifications read and returns it (F18). The owner check is part of the same statement,
// so an unknown id and another member's id both answer "Notification not found.".
export async function markNotificationRead(db: Db, id: number, memberId: number): Promise<Notification | ItemRefusal> {
  const result = await db.query(
    `UPDATE notifications SET read = true WHERE id = $1 AND to_member = $2 RETURNING ${notificationColumns}`,
    [id, memberId],
  );
  return result.rows.length === 0 ? notificationNotFound : toNotification(result.rows[0]);
}

// Marks every unread notification of the member read, then deletes the member's read notifications older than
// 30 days, in one transaction (F18, Q33, legacy readall). Returns how many were marked.
export async function markAllNotificationsRead(db: DbWithTransactions, memberId: number): Promise<NotificationReadAllResult> {
  return runInTransaction(db, async (transaction) => {
    const marked = await transaction.query(
      "UPDATE notifications SET read = true WHERE to_member = $1 AND NOT read RETURNING id",
      [memberId],
    );
    await transaction.query(
      "DELETE FROM notifications WHERE to_member = $1 AND read AND at < now() - interval '30 days'",
      [memberId],
    );
    const result: NotificationReadAllResult = { marked: marked.rows.length };
    return result;
  });
}

// Deletes every read notification older than 30 days, of every member (the notification cleanup server job, spec
// section 5). One statement, so two servers running it at once, or a second run, simply find nothing more to delete.
// Returns how many were deleted.
export async function cleanUpNotifications(db: Db): Promise<number> {
  const deleted = await db.query("DELETE FROM notifications WHERE read AND at < now() - interval '30 days' RETURNING id");
  return deleted.rows.length;
}

// Turns a notifications row into the Notification contract.
function toNotification(row: Record<string, unknown>): Notification {
  return NotificationSchema.parse({
    id: row.id,
    to: row.to_member,
    from: row.from_member,
    kind: row.kind,
    ref: { type: row.ref_type, id: row.ref_id },
    text: row.text,
    read: row.read,
    at: toTimestamp(row.at),
  });
}
