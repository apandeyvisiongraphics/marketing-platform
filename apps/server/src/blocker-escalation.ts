import { SettingsSchema } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { notify, writeHistory } from "./items";

// Escalates every blocker that waited too long (F26, legacy escalation): open work that is not a routine or archived,
// Waiting or blocked, not escalated yet, whose expected fix date has passed (India day) or that has been blocked
// for more than `reminders.escDays` days. Each gets escalatedAt, a history line and a notification to the admins,
// once: an escalated item is skipped until it leaves Waiting. One transaction. Returns the escalated item ids.
export async function escalateBlockers(db: DbWithTransactions): Promise<number[]> {
  return runInTransaction(db, async (transaction) => {
    const escalationDays = await readEscalationDays(transaction);
    const due = await transaction.query(
      `SELECT id, title, block_eta::text AS block_eta,
         block_eta < (now() AT TIME ZONE 'Asia/Kolkata')::date AS fix_date_passed,
         floor(extract(epoch FROM now() - blocked_since) / 86400)::int AS days_blocked
       FROM items
       WHERE deleted_at IS NULL AND NOT archived AND kind <> 'routine' AND status NOT IN ('done', 'dropped')
         AND (status = 'waiting' OR blocked) AND escalated_at IS NULL
         AND (block_eta < (now() AT TIME ZONE 'Asia/Kolkata')::date OR now() - blocked_since > $1::float8 * interval '1 day')
       ORDER BY id FOR UPDATE`,
      [escalationDays],
    );
    const admins = await transaction.query("SELECT id FROM team_members WHERE role = 'admin' AND active");
    const adminIds = admins.rows.map((row) => Number(row.id));
    for (const row of due.rows) {
      const itemId = Number(row.id);
      const reason = row.fix_date_passed ? `Fix date passed (${row.block_eta})` : `Blocked ${row.days_blocked} days`;
      await transaction.query("UPDATE items SET escalated_at = now(), updated_at = now(), updated_by = NULL WHERE id = $1", [itemId]);
      await writeHistory(transaction, itemId, null, "escalated", "escalatedAt", null, { reason });
      await notify(transaction, adminIds, null, "review", "items", itemId, `blocker escalated (${reason}): ${row.title}`);
    }
    return due.rows.map((row) => Number(row.id));
  });
}

// Reads how many days a blocker may wait before it escalates (app_settings reminders.escDays, Q46).
async function readEscalationDays(db: Db): Promise<number> {
  const result = await db.query("SELECT value FROM app_settings WHERE key = 'reminders'");
  return SettingsSchema.shape.reminders.parse(result.rows[0]?.value).escDays;
}
