import { SettingsSchema, type JobSchedule } from "@platform/shared";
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
      await notify(transaction, adminIds, null, "review", itemId, `blocker escalated (${reason}): ${row.title}`);
    }
    return due.rows.map((row) => Number(row.id));
  });
}

// Reads how many days a blocker may wait before it escalates (app_settings reminders.escDays, Q46).
async function readEscalationDays(db: Db): Promise<number> {
  const result = await db.query("SELECT value FROM app_settings WHERE key = 'reminders'");
  return SettingsSchema.shape.reminders.parse(result.rows[0]?.value).escDays;
}

// Reads when the escalation job runs (app_settings jobs.escalation, India time, Q16).
async function readEscalationSchedule(db: Db): Promise<JobSchedule> {
  const result = await db.query("SELECT value FROM app_settings WHERE key = 'jobs'");
  return SettingsSchema.shape.jobs.parse(result.rows[0]?.value).escalation;
}

// The India day, weekday (0 = Sunday … 6 = Saturday) and "HH:MM" time of a moment.
// India has no daylight saving time, so India time is always UTC + 5:30.
function toIndiaTime(moment: Date) {
  const india = new Date(moment.getTime() + 330 * 60 * 1000);
  return { day: india.toISOString().slice(0, 10), weekday: india.getUTCDay(), time: india.toISOString().slice(11, 16) };
}

// Tells whether a job's run time has come on the India day of the moment: the day is one of its days
// and the time is at or after its time.
export function hasRunTimeCome(schedule: JobSchedule, moment: Date): boolean {
  const india = toIndiaTime(moment);
  return schedule.days.includes(india.weekday) && india.time >= schedule.time;
}

// Starts the escalation job inside the server (spec section 5, server jobs): every minute it reads the run time
// from settings, and runs the job once per India day when its time has come. A restart after the run time runs
// it again that day, which escalates nothing twice. Errors are logged and the next minute tries again.
export function scheduleBlockerEscalation(db: DbWithTransactions, log: { error: (error: unknown) => void }) {
  let lastRunDay: string | null = null;
  setInterval(async () => {
    try {
      const now = new Date();
      const today = toIndiaTime(now).day;
      if (lastRunDay === today || !hasRunTimeCome(await readEscalationSchedule(db), now)) return;
      await escalateBlockers(db);
      lastRunDay = today;
    } catch (error) {
      log.error(error);
    }
  }, 60 * 1000);
}
