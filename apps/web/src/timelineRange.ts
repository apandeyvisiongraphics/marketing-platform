import type { Item } from "@platform/shared";
import { addDays, findIndiaDay, findMonday } from "./dates";

// The days the Projects Timeline spans: its first day, its length in days, the first day of each month on the axis,
// and the Mondays after the first day (week ticks).
export type TimelineRange = { firstDay: string; totalDays: number; months: string[]; mondays: string[] };

// The shortest span the timeline shows, in days (legacy timeline, line 2780).
const minimumDays = 92;

// Counts the days from one "YYYY-MM-DD" day to another.
function countDaysBetween(fromDay: string, toDay: string): number {
  return Math.round((Date.parse(toDay) - Date.parse(fromDay)) / 864e5);
}

// Gives the first day of the month after the month a day is in.
function findNextMonthStart(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

// Lists every day a project shows on the timeline: its start, its due date and its dated milestones.
function listProjectDays(item: Item): string[] {
  const milestoneDays = item.milestones.flatMap((milestone) => (milestone.date ? [milestone.date] : []));
  return [item.start, item.due, ...milestoneDays].filter((day): day is string => day !== null);
}

// Builds the range (legacy timeline, lines 2777-2786): from the first of the month 10 days before the earliest date to the
// first of the month after 20 days past the latest date, today included, and at least 92 days long.
export function buildTimelineRange(items: Item[]): TimelineRange {
  const days = [findIndiaDay(), ...items.flatMap(listProjectDays)].sort();
  const firstDay = `${addDays(days[0], -10).slice(0, 8)}01`;
  let endDay = findNextMonthStart(addDays(days[days.length - 1], 20));
  if (countDaysBetween(firstDay, endDay) < minimumDays) endDay = findNextMonthStart(addDays(firstDay, minimumDays));
  const months: string[] = [];
  for (let month = firstDay; month < endDay; month = findNextMonthStart(month)) months.push(month);
  const mondays: string[] = [];
  for (let monday = findMonday(firstDay); monday < endDay; monday = addDays(monday, 7)) if (monday > firstDay) mondays.push(monday);
  return { firstDay, totalDays: countDaysBetween(firstDay, endDay), months, mondays };
}

// Gives a day's place across the timeline as a CSS percentage (legacy pos).
export function findPercent(range: TimelineRange, day: string): string {
  return `${((countDaysBetween(range.firstDay, day) / range.totalDays) * 100).toFixed(3)}%`;
}

// Gives the day at a fraction (0 to 1) of the way across the timeline, for drags and clicks on a row.
export function findDayAtFraction(range: TimelineRange, fraction: number): string {
  return addDays(range.firstDay, Math.round(Math.min(1, Math.max(0, fraction)) * range.totalDays));
}

// Shows a month on the axis like legacy fmtM: "Dec 26".
export function formatMonth(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", year: "2-digit" });
}
