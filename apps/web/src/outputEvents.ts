import type { Item, ListValue, Output, OutputQuery } from "@platform/shared";
import { findIndiaDay } from "./dates";
import { findActivityArea } from "./options";
import type { OutputPeriod } from "./outputPeriod";

// One counted piece of output (legacy outEvents, line 4345): approved work, or one routine period ticked done
// (periodKey set). The day is the India day of approvedAt or else doneAt, or the first day of the routine period.
// owner is the person it counts for: the item's owner, or for a routine with no owner the person who ticked it.
export type OutputEvent = { item: Item; owner: number | null; day: string; periodKey: string | null };

// What a drill-down shows (legacy S.outSel): an activity type id, "*" for every type, "_none" for no activity type or
// "area:<code>" for an area total; a column key, "*" for every column; whether the columns are people or brands;
// and the person the events are limited to ("" for everyone).
export type OutputSelection = { typeId: string; columnKey: string; by: OutputQuery["by"]; personFilter: string };

// Gives the first day of a routine period key (legacy rKeyDate, line 4344): the Monday of "W<Monday>", the 1st of
// "YYYY-MM", the first day of "YYYY-Qn", or the day itself; null when that is not a real calendar day or its year
// starts with 0 (such as 0000), as the server's realDaySql leaves such keys out.
function findPeriodStart(periodKey: string): string | null {
  let day = periodKey;
  if (periodKey.startsWith("W")) day = periodKey.slice(1);
  else if (/^\d{4}-\d{2}$/.test(periodKey)) day = `${periodKey}-01`;
  else if (/^\d{4}-Q[1-4]$/.test(periodKey)) day = `${periodKey.slice(0, 4)}-${String(Number(periodKey.slice(6)) * 3 - 2).padStart(2, "0")}-01`;
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return null;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === day ? day : null;
}

// Lists the counted output of a period with the server's rules (decision 7, legacy outEvents): approved work that is
// not a routine, and each routine period ticked done, leaving out archived and DEMO items. A tick of a routine with
// no owner counts for the person who ticked it (legacy `x.owner || l.by`).
// These rules copy countedEventsSql in apps/server/src/output.ts and must change with it, so the drill-down lists
// the same work the server counts.
export function buildOutputEvents(items: Item[], period: OutputPeriod): OutputEvent[] {
  const events: OutputEvent[] = [];
  // Tells whether a day is inside the period.
  const isInPeriod = (day: string) => day >= period.from && day <= period.to;
  for (const item of items) {
    if (item.archived || item.demo) continue;
    if (item.kind === "routine") {
      for (const entry of item.log) {
        const day = entry.s === "done" ? findPeriodStart(entry.periodKey) : null;
        if (day && isInPeriod(day)) events.push({ item, owner: item.owner ?? entry.by, day, periodKey: entry.periodKey });
      }
      continue;
    }
    const finishedAt = item.approvedAt ?? item.doneAt;
    if (item.status !== "done" || !finishedAt) continue;
    const day = findIndiaDay(new Date(finishedAt));
    if (isInPeriod(day)) events.push({ item, owner: item.owner, day, periodKey: null });
  }
  return events;
}

// Gives the column key of an event, as the server keys its rows: the owner's member id, or the brand code; "none"
// when there is none.
function findEventColumnKey(event: OutputEvent, by: OutputQuery["by"]): string {
  if (by === "brand") return event.item.brand || "none";
  return event.owner === null ? "none" : String(event.owner);
}

// Tells whether an activity type id names a type of the list (hidden ones too); otherwise the work is untagged.
export function isKnownActivityType(actType: string | null, activityTypes: ListValue[]): boolean {
  return activityTypes.some((activityType) => activityType.id === actType);
}

// Sums the quantities of events per brand and activity type, in the shape of the server's rows, for the By brand
// matrix of one person (the route has no person query).
export function countEventsByBrand(events: OutputEvent[]): Output["rows"] {
  const counts = new Map<string, Output["rows"][number]>();
  for (const event of events) {
    const key = findEventColumnKey(event, "brand");
    const actType = event.item.actType ?? "";
    const row = counts.get(`${key}\n${actType}`) ?? { key, actType, count: 0 };
    row.count += event.item.qty;
    counts.set(`${key}\n${actType}`, row);
  }
  return [...counts.values()];
}

// Tells whether an event belongs to a drill-down's activity type and column (legacy outMatch, line 4400).
function matchesSelection(event: OutputEvent, selection: OutputSelection, activityTypes: ListValue[]): boolean {
  if (selection.columnKey !== "*" && findEventColumnKey(event, selection.by) !== selection.columnKey) return false;
  if (selection.typeId === "*") return true;
  const activityType = activityTypes.find((each) => each.id === event.item.actType);
  if (selection.typeId === "_none") return !activityType;
  if (selection.typeId.startsWith("area:")) return !!activityType && findActivityArea(activityType) === selection.typeId.slice(5);
  return event.item.actType === selection.typeId;
}

// Lists a drill-down's events, newest first (legacy outDrill, line 4456), limited to its person when it has one.
export function findSelectedEvents(events: OutputEvent[], selection: OutputSelection, activityTypes: ListValue[]): OutputEvent[] {
  return events
    .filter((event) => !selection.personFilter || String(event.owner) === selection.personFilter)
    .filter((event) => matchesSelection(event, selection, activityTypes))
    .sort((first, second) => second.day.localeCompare(first.day));
}
