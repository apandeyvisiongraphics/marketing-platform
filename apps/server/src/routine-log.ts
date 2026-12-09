import { RoutineLogEntrySchema, type Item, type RoutineLogEntry } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { indiaTodaySql, lockOwnItem, markItemChanged, writeHistory, type Actor, type ItemRefusal } from "./items";

// A routine's state for one period, and the cadence of a routine.
type RoutineState = RoutineLogEntry["s"];
type Cadence = NonNullable<Item["cadence"]>;

// The refusals of a tick on an item or period that cannot be ticked. The artifact only offered open routines and
// the shown periods, so these messages are ours.
const routineLogRefusals = {
  notRoutine: { statusCode: 400, error: "Only routines are ticked." },
  archived: { statusCode: 400, error: "Archived routines cannot be ticked. Restore it from the archive first." },
  wrongPeriod: { statusCode: 400, error: "periodKey: This is not a period of the routine's cadence." },
  futurePeriod: { statusCode: 400, error: "periodKey: This period has not started yet." },
  beforeCreation: { statusCode: 400, error: "periodKey: The routine did not exist in this period." },
} satisfies Record<string, ItemRefusal>;

// Sets a routine's state for one period (F8, legacy rlog) in one transaction, under the owner rule with the item
// locked. The item must be a routine that is not archived (paused routines can still be ticked, as in legacy), and
// the period must be one of its cadence, not in the future and not before the period it was created in (India days).
// "To do" is stored as a row too. The item is marked changed and gets the history line "<period>: <state>".
export async function setRoutineState(
  db: DbWithTransactions,
  itemId: number,
  periodKey: string,
  state: RoutineState,
  actor: Actor,
): Promise<RoutineLogEntry | ItemRefusal> {
  return runInTransaction(db, async (transaction) => {
    const item = await lockOwnItem(transaction, itemId, actor);
    if ("statusCode" in item) return item;
    if (item.kind !== "routine" || item.cadence === null) return routineLogRefusals.notRoutine;
    if (item.archived) return routineLogRefusals.archived;
    const days = await readTodayAndCreationDay(transaction, itemId);
    const periodRefusal = checkPeriodKey(item.cadence, periodKey, days);
    if (periodRefusal) return periodRefusal;
    const entry = await saveRoutineState(transaction, itemId, periodKey, state, actor.memberId);
    await markItemChanged(transaction, itemId, actor.memberId);
    const period = describePeriod(item.cadence, periodKey, days.today);
    await writeHistory(transaction, itemId, actor.memberId, "routine_tick", "log", null, { periodKey, s: state, period });
    return entry;
  });
}

// India today, and the India day an item was created on, both as "YYYY-MM-DD".
type TodayAndCreationDay = { today: string; created: string };

// Reads India today and the India day the item was created on.
async function readTodayAndCreationDay(db: Db, itemId: number): Promise<TodayAndCreationDay> {
  const result = await db.query(
    `SELECT ${indiaTodaySql}::text AS today, (created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS created
     FROM items WHERE id = $1`,
    [itemId],
  );
  return result.rows[0] as TodayAndCreationDay;
}

// Checks a period key against the routine's cadence, today and the creation day. Keys of one cadence sort as text in
// time order, so they are compared as text. Returns the refusal, or null when the key may be ticked.
function checkPeriodKey(cadence: Cadence, periodKey: string, days: TodayAndCreationDay): ItemRefusal | null {
  if (!isPeriodKeyOfCadence(cadence, periodKey)) return routineLogRefusals.wrongPeriod;
  if (periodKey > findPeriodKey(cadence, days.today)) return routineLogRefusals.futurePeriod;
  if (periodKey < findPeriodKey(cadence, days.created)) return routineLogRefusals.beforeCreation;
  return null;
}

// Tells whether a key is written as a period of the cadence: a real day for daily, "W" and a real Monday for weekly,
// "YYYY-MM" with a real month for monthly, "YYYY-Qn" for quarterly.
function isPeriodKeyOfCadence(cadence: Cadence, periodKey: string): boolean {
  if (cadence === "daily") return isRealDay(periodKey);
  if (cadence === "weekly") return periodKey.startsWith("W") && isRealDay(periodKey.slice(1)) && readWeekday(periodKey.slice(1)) === 1;
  if (cadence === "monthly") return /^\d{4}-(0[1-9]|1[0-2])$/.test(periodKey);
  return /^\d{4}-Q[1-4]$/.test(periodKey);
}

// Tells whether text is a "YYYY-MM-DD" day that exists on the calendar.
function isRealDay(text: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text;
}

// The weekday of a "YYYY-MM-DD" day: 0 = Sunday … 6 = Saturday.
function readWeekday(day: string): number {
  return new Date(`${day}T00:00:00Z`).getUTCDay();
}

// The key of the period of the cadence that a day falls in (legacy pkey).
export function findPeriodKey(cadence: Cadence, day: string): string {
  if (cadence === "daily") return day;
  if (cadence === "weekly") return `W${findMonday(day)}`;
  if (cadence === "monthly") return day.slice(0, 7);
  return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
}

// The Monday of the week a "YYYY-MM-DD" day falls in (legacy monday).
export function findMonday(day: string): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// Saves the state of one period, replacing an earlier one, with who set it and now. Returns the saved entry.
async function saveRoutineState(
  db: Db,
  itemId: number,
  periodKey: string,
  state: RoutineState,
  memberId: number,
): Promise<RoutineLogEntry> {
  const result = await db.query(
    `INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, $3, $4, now(), now())
     ON CONFLICT (item_id, period_key)
     DO UPDATE SET state = EXCLUDED.state, "by" = EXCLUDED."by", at = EXCLUDED.at, updated_at = EXCLUDED.updated_at
     RETURNING period_key, state, "by", at`,
    [itemId, periodKey, state, memberId],
  );
  const row = result.rows[0];
  return RoutineLogEntrySchema.parse({ periodKey: row.period_key, s: row.state, by: row.by, at: (row.at as Date).toISOString() });
}

// The artifact's long label of a period (legacy pLabel): "Tuesday, Dec 8" for a day, "Week of Dec 7" for a week
// (with the year when it is not this year), "December 2026" for a month and "Q4 2026" for a quarter.
function describePeriod(cadence: Cadence, periodKey: string, today: string): string {
  if (cadence === "weekly") return `Week of ${formatShortDay(periodKey.slice(1), today)}`;
  if (cadence === "monthly") return formatUtc(`${periodKey}-01`, { month: "long", year: "numeric" });
  if (cadence === "quarterly") return `Q${periodKey.slice(6)} ${periodKey.slice(0, 4)}`;
  return formatUtc(periodKey, { weekday: "long", month: "short", day: "numeric" });
}

// A day as "Dec 7", with ", 2025" when it is not in today's year (legacy fmtD).
function formatShortDay(day: string, today: string): string {
  const sameYear = day.slice(0, 4) === today.slice(0, 4);
  return formatUtc(day, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

// Formats a "YYYY-MM-DD" day in US English with the given parts, read as a calendar day (no time zone shift).
function formatUtc(day: string, parts: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { ...parts, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}
