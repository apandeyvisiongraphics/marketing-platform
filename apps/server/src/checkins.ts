import {
  CheckinSchema,
  type Checkin,
  type CheckinCreate,
  type CheckinListQuery,
  type CheckinResult,
  type Health,
  type Item,
  type SameAsYesterdayResult,
} from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";
import { healthLabels } from "./item-history";
import {
  checkOwnerRule,
  findMentionedMemberIds,
  indiaTodaySql,
  isClosed,
  lockItemsByIds,
  notify,
  previousWorkDaySql,
  writeHistory,
  type Actor,
  type ItemRefusal,
} from "./items";

// The refusals of a check-in on an item that cannot have one. The routine message is the artifact's toast (legacy
// boardCheckin); the artifact only offered open projects and tasks, so the other message is ours.
const checkinRefusals = {
  routine: { statusCode: 400, error: "Routines are ticked in the Work plan checklist, not checked in." },
  notOpen: { statusCode: 400, error: "Only open projects and tasks can be checked in." },
} satisfies Record<string, ItemRefusal>;

// One item's light as sent, or as copied from yesterday, before its text rules are applied.
type CheckinEntryInput = { h: Health; note?: string; blocker?: string };

// One checked entry, ready to save: the locked item, its light, and the trimmed note and blocker.
type PreparedEntry = { item: Item; h: Health; note: string; blocker: string };

// Lists every member's check-ins from one India day to another, both included, oldest day first (F6).
// Entries of deleted items are left out.
export async function listCheckins(db: Db, query: CheckinListQuery): Promise<Checkin[]> {
  return readCheckins(db, query.from, query.to);
}

// Lists every check-in of every day, oldest day first (the data export, F46). Entries of deleted items are left out.
export async function listAllCheckins(db: Db): Promise<Checkin[]> {
  return readCheckins(db, null, null);
}

// Reads the check-ins from one India day to another, both included; a null day leaves that end open.
async function readCheckins(db: Db, from: string | null, to: string | null): Promise<Checkin[]> {
  const result = await db.query(
    `SELECT daily.date::text AS date, daily.member_id, daily."by", daily.at,
       COALESCE(json_agg(json_build_object('itemId', entry.item_id, 'h', entry.health, 'note', entry.note,
         'blocker', entry.blocker, 'kind', entry.item_kind, 'at', entry.at) ORDER BY entry.item_id)
         FILTER (WHERE entry.item_id IS NOT NULL), '[]') AS entries
     FROM daily_checkins AS daily
     LEFT JOIN (checkin_entries AS entry JOIN items ON items.id = entry.item_id AND items.deleted_at IS NULL)
       ON entry.date = daily.date AND entry.member_id = daily.member_id
     WHERE ($1::date IS NULL OR daily.date >= $1::date) AND ($2::date IS NULL OR daily.date <= $2::date)
     GROUP BY daily.date, daily.member_id
     ORDER BY daily.date, daily.member_id`,
    [from, to],
  );
  return result.rows.map((row) =>
    CheckinSchema.parse({
      date: row.date,
      member: row.member_id,
      by: row.by,
      at: (row.at as Date).toISOString(),
      entries: (row.entries as Checkin["entries"]).map((entry) => ({ ...entry, at: new Date(entry.at).toISOString() })),
    }),
  );
}

// Saves the caller's check-in for today, India time (F6, F7), all or nothing in one transaction: every entry is
// checked first, and the first refusal is the answer with nothing saved. The answer lists the items checked in
// and those items after the check-in.
export async function saveCheckins(db: DbWithTransactions, body: CheckinCreate, actor: Actor): Promise<CheckinResult | ItemRefusal> {
  const itemIds = body.entries.map((entry) => entry.itemId);
  return runInTransaction(db, async (transaction) => {
    const lockedItems = new Map((await lockItemsByIds(transaction, itemIds)).map((item) => [item.id, item]));
    const prepared: PreparedEntry[] = [];
    for (const entry of body.entries) {
      const result = await prepareEntry(transaction, lockedItems.get(entry.itemId), entry, actor);
      if ("statusCode" in result) return result;
      prepared.push(result);
    }
    await writeCheckins(transaction, prepared, actor.memberId, true);
    // The items are already locked by this transaction, so this reads them after the write.
    return { saved: itemIds, items: await lockItemsByIds(transaction, itemIds) };
  });
}

// Copies yesterday's check-in to today for the caller's items (legacy "Same as yesterday"), in one transaction.
// It covers the open tasks and projects the caller owns or helps on, may check in under the owner rule, and that
// do not start after today. It skips items checked in today by anyone and items with no entry on the previous
// work day. The light is copied from the latest entry of that day, with its note and blocker under the same text
// rules as a check-in; refused items are skipped. No one is notified: they were told yesterday.
export async function copyYesterdayCheckins(db: DbWithTransactions, actor: Actor): Promise<SameAsYesterdayResult> {
  return runInTransaction(db, async (transaction) => {
    const days = await transaction.query(
      `SELECT ${indiaTodaySql}::text AS today, ${previousWorkDaySql(indiaTodaySql)}::text AS yesterday`,
    );
    const { today, yesterday } = days.rows[0] as { today: string; yesterday: string | null };
    if (yesterday === null) return { saved: [] };
    const candidates = await transaction.query(
      `SELECT id FROM items WHERE deleted_at IS NULL
         AND (owner_id = $1 OR EXISTS (SELECT 1 FROM item_helpers WHERE item_id = items.id AND member_id = $1))
         AND EXISTS (SELECT 1 FROM checkin_entries WHERE item_id = items.id AND date = $2::date)`,
      [actor.memberId, yesterday],
    );
    const items = await lockItemsByIds(transaction, candidates.rows.map((row) => Number(row.id)));
    const prepared: PreparedEntry[] = [];
    for (const item of items) {
      const entry = await prepareYesterdayCopy(transaction, item, { today, yesterday }, actor);
      if (entry) prepared.push(entry);
    }
    await writeCheckins(transaction, prepared, actor.memberId, false);
    return { saved: prepared.map((entry) => entry.item.id) };
  });
}

// Prepares today's copy of an item's entry on the previous work day, or returns null when the item is skipped.
// The item's latest entry is that day's latest entry exactly when it has none today.
async function prepareYesterdayCopy(
  db: Db,
  item: Item,
  days: { today: string; yesterday: string },
  actor: Actor,
): Promise<PreparedEntry | null> {
  const yesterdayEntry = item.lastCheck;
  if (yesterdayEntry?.date !== days.yesterday) return null;
  if (item.start !== null && item.start > days.today) return null;
  const copied: CheckinEntryInput = {
    h: yesterdayEntry.h,
    note: yesterdayEntry.h === "on" ? "" : yesterdayEntry.note,
    blocker: yesterdayEntry.blocker || yesterdayEntry.note,
  };
  const result = await prepareEntry(db, item, copied, actor);
  return "statusCode" in result ? null : result;
}

// Checks one entry: the item may be checked in, the caller passes the owner rule, and the text rules hold.
// Returns the entry ready to save, or the refusal.
async function prepareEntry(
  db: Db,
  item: Item | undefined,
  entry: CheckinEntryInput,
  actor: Actor,
): Promise<PreparedEntry | ItemRefusal> {
  if (!item) return checkinRefusals.notOpen;
  const itemRefusal = findItemRefusal(item);
  if (itemRefusal) return itemRefusal;
  const ownerRefusal = await checkOwnerRule(db, item, actor);
  if (ownerRefusal) return ownerRefusal;
  const text = prepareText(entry);
  return "statusCode" in text ? text : { item, h: entry.h, ...text };
}

// Refuses routines, and archived, done or dropped items: only open projects and tasks are checked in.
// A task or project that starts later is allowed, as in the artifact's drawer.
function findItemRefusal(item: Item): ItemRefusal | null {
  if (item.kind === "routine") return checkinRefusals.routine;
  if (item.archived || isClosed(item.status)) return checkinRefusals.notOpen;
  return null;
}

// Applies the text rules of a check-in (legacy recordCheckin): the note is trimmed and required unless the light is
// On track; Blocked keeps the blocker, or else the note; any other light keeps no blocker.
function prepareText(entry: CheckinEntryInput): { note: string; blocker: string } | ItemRefusal {
  const note = (entry.note ?? "").trim();
  if (note === "" && entry.h !== "on") return { statusCode: 400, error: `Add a comment for ${healthLabels[entry.h]}.` };
  const blocker = entry.h === "blocked" ? (entry.blocker ?? "").trim() || note : "";
  return { note, blocker };
}

// Saves checked entries as today's check-in of the caller: the day's row (member and by are the caller, as in the
// artifact), then each entry with its item, history, comment and, when asked, the mention notifications.
async function writeCheckins(db: Db, entries: PreparedEntry[], memberId: number, notifyMentioned: boolean) {
  if (entries.length === 0) return;
  await db.query(
    `INSERT INTO daily_checkins (date, member_id, "by", at) VALUES (${indiaTodaySql}, $1, $1, now())
     ON CONFLICT (date, member_id) DO UPDATE SET "by" = EXCLUDED."by", at = EXCLUDED.at`,
    [memberId],
  );
  for (const entry of entries) await writeCheckinEntry(db, entry, memberId, notifyMentioned);
}

// Saves one item's entry for today (a second check-in the same day replaces it), sets the item's light, updatedAt
// and updatedBy, and writes the "Check-in" history line and the check-in comment.
async function writeCheckinEntry(db: Db, entry: PreparedEntry, memberId: number, notifyMentioned: boolean) {
  const { item, h, note, blocker } = entry;
  await db.query(
    `INSERT INTO checkin_entries (date, member_id, item_id, health, note, blocker, item_kind, "by", at, updated_at)
     VALUES (${indiaTodaySql}, $1, $2, $3, $4, $5, $6, $1, now(), now())
     ON CONFLICT (date, member_id, item_id) DO UPDATE SET health = EXCLUDED.health, note = EXCLUDED.note,
       blocker = EXCLUDED.blocker, item_kind = EXCLUDED.item_kind, "by" = EXCLUDED."by", at = EXCLUDED.at,
       updated_at = EXCLUDED.updated_at`,
    [memberId, item.id, h, note, blocker, item.kind],
  );
  await db.query("UPDATE items SET health = $2, updated_at = now(), updated_by = $3 WHERE id = $1", [item.id, h, memberId]);
  await writeHistory(db, item.id, memberId, "checkin", "health", item.health, { h, note, blocker });
  await addCheckinComment(db, entry, memberId, notifyMentioned);
}

// Writes the check-in comment when there is text (legacy recordCheckin): the note, then "Blocker: <blocker>" on its
// own line when the blocker is not the note. People @mentioned in the note or blocker get a "mention" with the note
// (or the blocker when there is no note) when asked; the owner gets no "comment" notification, as in the artifact.
async function addCheckinComment(db: Db, entry: PreparedEntry, memberId: number, notifyMentioned: boolean) {
  const { item, h, note, blocker } = entry;
  if (note === "" && blocker === "") return;
  const blockerLine = blocker !== "" && blocker !== note ? `${note === "" ? "" : "\n"}Blocker: ${blocker}` : "";
  const mentioned = [...new Set([...findMentionedMemberIds(note), ...findMentionedMemberIds(blocker)])];
  await db.query(
    `INSERT INTO comments (record_type, record_id, "by", text, mentions, kind, health, at)
     VALUES ('items', $1, $2, $3, $4, 'checkin', $5, now())`,
    [item.id, memberId, note + blockerLine, mentioned, h],
  );
  if (notifyMentioned) await notify(db, mentioned, memberId, "mention", "items", item.id, note || blocker);
}
