import type { Kpi, Month } from "@platform/shared";
import type { Db } from "./db";
import { checkinWorkDaysSql, indiaTodaySql } from "./items";

// The Marketing Desk number an automatic KPI shows.
export type AutomaticKpi = NonNullable<Kpi["auto"]>;

// The month of a moment, India time, in SQL. `moment` is an SQL timestamp expression.
function indiaMonthSql(moment: string): string {
  return `to_char(${moment} AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')`;
}

// The items an automatic KPI counts: not archived, not DEMO and not deleted (slice 9 brief, decision 4).
const countedItemSql = "NOT items.archived AND NOT items.demo AND items.deleted_at IS NULL";

// The requests an automatic KPI counts: not DEMO and not deleted (requests have no archived flag).
const countedRequestSql = "NOT requests.demo AND requests.deleted_at IS NULL";

// On time (legacy autoKpi 'ontime'): of the projects and tasks done in the month that have a due date, the share in
// percent finished (India day) on or before it.
const onTimeSql = `
  SELECT ${indiaMonthSql("done_at")} AS month,
    (count(*) FILTER (WHERE (done_at AT TIME ZONE 'Asia/Kolkata')::date <= due_date))::float8 * 100 / count(*) AS value
  FROM items
  WHERE ${countedItemSql} AND kind <> 'routine' AND status = 'done' AND done_at IS NOT NULL AND due_date IS NOT NULL
    AND ${indiaMonthSql("done_at")} BETWEEN $1 AND $2
  GROUP BY 1`;

// Request turnaround (legacy autoKpi 'turnaround', SPEC:366): of the requests created in the month and converted to
// work, the average days from creation to the first "converted" history action. A month in which one of these
// requests has unparsed imported history is "no data" (null, Q42), never a misleading average.
const turnaroundSql = `
  SELECT ${indiaMonthSql("requests.created_at")} AS month,
    CASE WHEN bool_or(EXISTS (SELECT 1 FROM record_history AS unparsed
                              WHERE unparsed.record_type = 'requests' AND unparsed.record_id = requests.id
                                AND unparsed.legacy_parse_status = 'unparsed'))
      THEN NULL
      ELSE avg(extract(epoch FROM converted.at - requests.created_at) / 86400)::float8 END AS value
  FROM requests
  CROSS JOIN LATERAL (SELECT min(at) AS at FROM record_history
                      WHERE record_type = 'requests' AND record_id = requests.id AND action = 'converted') AS converted
  WHERE ${countedRequestSql} AND requests.converted_item_id IS NOT NULL
    AND ${indiaMonthSql("requests.created_at")} BETWEEN $1 AND $2
  GROUP BY 1`;

// Check-in rate (legacy autoKpi 'checkin'): on each check-in work day of the month up to today, every open project
// and task with an owner that existed that day (made by then, not closed before it, a task not yet to start is left
// out) is expected; the share in percent that has a check-in entry that day. Today counts an item only once the
// check-in due time has passed (India time) or it is already checked in.
const checkinSql = `
  SELECT to_char(days.day, 'YYYY-MM') AS month,
    (count(*) FILTER (WHERE entry.checked))::float8 * 100 / count(*) AS value
  FROM (SELECT step::date AS day
        FROM generate_series(($1 || '-01')::date,
                             LEAST((($2 || '-01')::date + interval '1 month' - interval '1 day')::date, ${indiaTodaySql}),
                             interval '1 day') AS step) AS days
  JOIN items ON ${countedItemSql} AND items.kind IN ('project', 'task') AND items.owner_id IS NOT NULL
    AND (items.created_at AT TIME ZONE 'Asia/Kolkata')::date <= days.day
    AND NOT (items.status IN ('done', 'dropped') AND items.done_at IS NOT NULL
             AND (items.done_at AT TIME ZONE 'Asia/Kolkata')::date < days.day)
    AND NOT (items.kind = 'task' AND items.start_date IS NOT NULL AND items.start_date > days.day)
  CROSS JOIN LATERAL (SELECT EXISTS (SELECT 1 FROM checkin_entries
                                     WHERE item_id = items.id AND date = days.day) AS checked) AS entry
  WHERE extract(dow FROM days.day)::int = ANY(${checkinWorkDaysSql}::int[])
    AND (days.day < ${indiaTodaySql} OR entry.checked
         OR to_char(now() AT TIME ZONE 'Asia/Kolkata', 'HH24:MI') >= (SELECT value->>'due' FROM app_settings WHERE key = 'checkin'))
  GROUP BY 1`;

// Routines done (legacy autoKpi 'routines'): of the routine log rows whose period starts in the month (a week by its
// Monday, a month by its first day; quarters are left out), the share in percent marked done.
const routinesSql = `
  SELECT left(ticks.period_day, 7) AS month,
    (count(*) FILTER (WHERE ticks.state = 'done'))::float8 * 100 / count(*) AS value
  FROM (SELECT log.state,
          CASE WHEN log.period_key LIKE 'W%' THEN substr(log.period_key, 2)
               WHEN log.period_key LIKE '%Q%' THEN NULL
               WHEN length(log.period_key) = 7 THEN log.period_key || '-01'
               ELSE log.period_key END AS period_day
        FROM routine_log AS log JOIN items ON items.id = log.item_id
        WHERE ${countedItemSql} AND items.kind = 'routine') AS ticks
  WHERE left(ticks.period_day, 7) BETWEEN $1 AND $2
  GROUP BY 1`;

// Content published (legacy autoKpi 'published', contentAchieved L:2970): the content pieces published (or done,
// when they have no content stage) whose publish date, or else done day, is in the month.
const publishedSql = `
  SELECT to_char(COALESCE(publish_date, (done_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') AS month,
    count(*)::float8 AS value
  FROM items
  WHERE ${countedItemSql} AND content_type IS NOT NULL
    AND (content_stage = 'published' OR (content_stage IS NULL AND status = 'done'))
    AND to_char(COALESCE(publish_date, (done_at AT TIME ZONE 'Asia/Kolkata')::date), 'YYYY-MM') BETWEEN $1 AND $2
  GROUP BY 1`;

// Requests received (legacy autoKpi 'requests'): the requests created in the month.
const requestsSql = `
  SELECT ${indiaMonthSql("created_at")} AS month, count(*)::float8 AS value
  FROM requests
  WHERE ${countedRequestSql} AND ${indiaMonthSql("created_at")} BETWEEN $1 AND $2
  GROUP BY 1`;

// Each automatic KPI's query (months $1 to $2, "YYYY-MM") and its value for a month the query has no row for: no
// data (null) for shares and averages, 0 for counts, as legacy autoKpi.
const formulas: Record<AutomaticKpi, { sql: string; emptyValue: number | null }> = {
  ontime: { sql: onTimeSql, emptyValue: null },
  turnaround: { sql: turnaroundSql, emptyValue: null },
  checkin: { sql: checkinSql, emptyValue: null },
  routines: { sql: routinesSql, emptyValue: null },
  published: { sql: publishedSql, emptyValue: 0 },
  requests: { sql: requestsSql, emptyValue: 0 },
};

// Computes an automatic KPI (Q31, slice 9 brief decision 4) for each of the given months, oldest first, from the
// structured data and history. Returns each month with its value, or null when the month has no data.
export async function computeAutomaticKpi(db: Db, auto: AutomaticKpi, months: Month[]): Promise<Map<Month, number | null>> {
  if (months.length === 0) return new Map();
  const { sql, emptyValue } = formulas[auto];
  const result = await db.query(sql, [months[0], months[months.length - 1]]);
  const found = new Map(result.rows.map((row) => [String(row.month), row.value === null ? null : Number(row.value)]));
  return new Map(months.map((month) => [month, found.has(month) ? (found.get(month) ?? null) : emptyValue]));
}
