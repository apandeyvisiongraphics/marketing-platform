import type { Output, OutputQuery } from "@platform/shared";
import type { Db } from "./db";

// The counted work of a period (legacy outEvents), one row per event: approved work that is not a routine, on the
// India day of approvedAt or else doneAt, and each routine period ticked done whose period starts in the period
// ($1 to $2). Archived, DEMO and deleted items are left out. on_time is null without a due date, else whether the work
// was finished on or before it. The routine's owner is the person of a tick, as in legacy.
const countedEventsSql = `counted_events AS (
  SELECT owner_id, activity_type, brand, quantity, 'work' AS kind,
    CASE WHEN due_date IS NULL THEN NULL
      ELSE (COALESCE(approved_at, done_at) AT TIME ZONE 'Asia/Kolkata')::date <= due_date END AS on_time
  FROM items
  WHERE kind <> 'routine' AND status = 'done' AND NOT archived AND NOT demo AND deleted_at IS NULL
    AND (COALESCE(approved_at, done_at) AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1::date AND $2::date
  UNION ALL
  SELECT items.owner_id, items.activity_type, items.brand, items.quantity, 'routine', NULL
  FROM routine_log JOIN items ON items.id = routine_log.item_id
  WHERE routine_log.state = 'done' AND items.kind = 'routine'
    AND NOT items.archived AND NOT items.demo AND items.deleted_at IS NULL
    AND CASE
      WHEN period_key ~ '^W\\d{4}-\\d{2}-\\d{2}$' THEN substr(period_key, 2)::date
      WHEN period_key ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN period_key::date
      WHEN period_key ~ '^\\d{4}-\\d{2}$' THEN (period_key || '-01')::date
      WHEN period_key ~ '^\\d{4}-Q[1-4]$' THEN make_date(left(period_key, 4)::int, right(period_key, 1)::int * 3 - 2, 1)
    END BETWEEN $1::date AND $2::date
)`;

// The SQL key of an event for each grouping: the owner's member id, or the brand code; "none" when there is none.
const groupKeySql: Record<OutputQuery["by"], string> = {
  person: "COALESCE(owner_id::text, 'none')",
  brand: "COALESCE(NULLIF(brand, ''), 'none')",
};

// Counts a period's approved work and done routine ticks (F31, legacy outEvents, outPeople and outMatrix): the sum
// of quantities per person or brand and activity type, and the people table.
export async function readOutput(db: Db, query: OutputQuery): Promise<Output> {
  return { rows: await countByKeyAndActivityType(db, query), people: await countPeople(db, query) };
}

// Sums the quantities of the period's events per key and activity type; "" stands for no activity type.
async function countByKeyAndActivityType(db: Db, query: OutputQuery): Promise<Output["rows"]> {
  const result = await db.query(
    `WITH ${countedEventsSql}
     SELECT ${groupKeySql[query.by]} AS key, COALESCE(activity_type, '') AS act_type, sum(quantity)::int AS count
     FROM counted_events GROUP BY 1, 2 ORDER BY 1, 2`,
    [query.from, query.to],
  );
  return result.rows.map((row) => ({ key: String(row.key), actType: String(row.act_type), count: Number(row.count) }));
}

// The people table (legacy outPeople): every active member and every other member who owns counted work, in the
// team's order, with their activities (quantities summed), approved work items, routine ticks, on-time share of
// work with a due date, and approval rate.
async function countPeople(db: Db, query: OutputQuery): Promise<Output["people"]> {
  const result = await db.query(
    `WITH ${countedEventsSql}
     SELECT team_members.id,
       COALESCE(sum(counted_events.quantity), 0)::int AS activities,
       count(*) FILTER (WHERE counted_events.kind = 'work')::int AS approved_items,
       count(*) FILTER (WHERE counted_events.kind = 'routine')::int AS routine_ticks,
       count(*) FILTER (WHERE counted_events.on_time IS NOT NULL)::int AS with_due_date,
       count(*) FILTER (WHERE counted_events.on_time)::int AS on_time
     FROM team_members LEFT JOIN counted_events ON counted_events.owner_id = team_members.id
     WHERE team_members.active OR team_members.id IN (SELECT owner_id FROM counted_events)
     GROUP BY team_members.id
     ORDER BY team_members.active DESC, COALESCE(team_members.sort_order, 0), team_members.name, team_members.id`,
    [query.from, query.to],
  );
  const reviews = await countReviewsByOwner(db, query);
  return result.rows.map((row) => ({
    member: Number(row.id),
    activities: Number(row.activities),
    approvedItems: Number(row.approved_items),
    routineTicks: Number(row.routine_ticks),
    onTimePct: toPercent(Number(row.on_time), Number(row.with_due_date)),
    approvalRatePct: findApprovalRate(reviews.get(Number(row.id))),
  }));
}

// One owner's review lines in the period: approvals that were not taken back, send-backs, and whether any imported
// history line of their items could not be read.
type ReviewCounts = { approved: number; sentBack: number; hasUnparsed: boolean };

// Counts, per owner, the review lines written in the period on their items that are not archived, DEMO or deleted
// (structured history, Q23). An approval is left out when the next review line of its item is an approval undo
// (DEC 98); a new submit in between means the undo was of a later approval.
async function countReviewsByOwner(db: Db, query: OutputQuery): Promise<Map<number, ReviewCounts>> {
  const result = await db.query(
    `WITH review_lines AS (
       SELECT record_id, at, action, lead(action) OVER (PARTITION BY record_id ORDER BY at, id) AS next_action
       FROM record_history
       WHERE record_type = 'items' AND action IN ('submitted', 'approved', 'sent_back', 'approval_undone')
       UNION ALL
       SELECT record_id, at, 'unparsed', NULL
       FROM record_history WHERE record_type = 'items' AND legacy_parse_status = 'unparsed'
     )
     SELECT items.owner_id,
       count(*) FILTER (WHERE action = 'approved' AND next_action IS DISTINCT FROM 'approval_undone')::int AS approved,
       count(*) FILTER (WHERE action = 'sent_back')::int AS sent_back,
       bool_or(action = 'unparsed') AS has_unparsed
     FROM review_lines JOIN items ON items.id = review_lines.record_id
     WHERE items.owner_id IS NOT NULL AND NOT items.archived AND NOT items.demo AND items.deleted_at IS NULL
       AND (review_lines.at AT TIME ZONE 'Asia/Kolkata')::date BETWEEN $1::date AND $2::date
     GROUP BY items.owner_id`,
    [query.from, query.to],
  );
  return new Map(
    result.rows.map((row) => [
      Number(row.owner_id),
      { approved: Number(row.approved), sentBack: Number(row.sent_back), hasUnparsed: Boolean(row.has_unparsed) },
    ]),
  );
}

// The approval rate in whole percent: approvals out of approvals plus send-backs. Null ("no data") when there were
// no reviews, or when imported history in the period could not be read (Q42).
function findApprovalRate(reviews: ReviewCounts | undefined): number | null {
  if (!reviews || reviews.hasUnparsed) return null;
  return toPercent(reviews.approved, reviews.approved + reviews.sentBack);
}

// A share in whole percent, rounded as the artifact does; null when there is nothing to share.
function toPercent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}
