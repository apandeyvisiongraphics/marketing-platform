import type { Item } from "@platform/shared";
import { isClosedStatus } from "./itemLabels";

// A routine cadence: daily, weekly, monthly or quarterly.
type Cadence = NonNullable<Item["cadence"]>;

// The team day is the calendar day in India (spec section 1).
const indiaDay = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" });

// Gives the India calendar day of a moment as "YYYY-MM-DD" (today when no moment is given).
export function findIndiaDay(moment = new Date()): string {
  return indiaDay.format(moment);
}

// Shows a "YYYY-MM-DD" day like the legacy page: "Dec 7", with the year only when it is not this year (legacy fmtD).
export function formatDay(day: string | null): string {
  if (!day) return "—";
  const [year, month, date] = day.split("-").map(Number);
  const showYear = year !== Number(findIndiaDay().slice(0, 4));
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(showYear && { year: "numeric" }),
  });
}

// Shows a moment like the legacy page: "Today 3:04 PM", "Yesterday 3:04 PM" or "Dec 5, 3:04 PM" (legacy fmtTs).
export function formatMoment(timestamp: string): string {
  const moment = new Date(timestamp);
  const time = moment.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const day = findIndiaDay(moment);
  const today = findIndiaDay();
  if (day === today) return `Today ${time}`;
  if (day === findIndiaDay(new Date(Date.now() - 864e5))) return `Yesterday ${time}`;
  return `${formatDay(day)}, ${time}`;
}

// Tells whether open work is past its due date in India time (legacy overdue, line 1315).
export function isOverdue(item: Item): boolean {
  return item.kind !== "routine" && !isClosedStatus(item.status) && item.due !== null && item.due < findIndiaDay();
}

// The quick date buttons under the drawer's Due field, in the legacy order (legacy dateF, line 1799).
export const quickDueChoices = [
  { choice: "today", label: "Today" },
  { choice: "friday", label: "Friday" },
  { choice: "nextWeek", label: "Next week" },
  { choice: "endOfMonth", label: "End of month" },
  { choice: "clear", label: "Clear" },
] as const;

// Gives the day a quick date button picks, counted from today in India (legacy quick, line 1213):
// today, the coming Friday (today on a Friday), next Monday, the month's last day, or "" to clear.
export function findQuickDay(choice: (typeof quickDueChoices)[number]["choice"]): string {
  const today = findIndiaDay();
  const [year, month, date] = today.split("-").map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  // Gives the day that many days after today.
  const dayFromToday = (days: number) => new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
  if (choice === "today") return today;
  if (choice === "friday") return dayFromToday((5 - weekday + 7) % 7);
  if (choice === "nextWeek") return dayFromToday(7 - ((weekday + 6) % 7));
  if (choice === "endOfMonth") return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
  return "";
}

// The team clock: the time of day in India on a 24-hour clock, "HH:MM" (legacy teamClock, line 2225).
const indiaTime = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Gives the time of day in India now as "HH:MM".
export function findIndiaTime(): string {
  return indiaTime.format(new Date());
}

// Gives the time of day in Detroit now as "h:mm AM" (legacy usClock, line 2226).
export function findDetroitTime(): string {
  return new Date().toLocaleTimeString("en-US", { timeZone: "America/Detroit", hour: "numeric", minute: "2-digit" });
}

// Tells whether a "YYYY-MM-DD" day is a check-in work day. Work days are weekday numbers, 0 = Sunday (legacy isWorkday, line 1214).
export function isWorkDay(day: string, workDays: number[]): boolean {
  const [year, month, date] = day.split("-").map(Number);
  return workDays.includes(new Date(Date.UTC(year, month - 1, date)).getUTCDay());
}

// Counts the minutes from now until the check-in due time "HH:MM" in India; zero or less once it has passed (legacy ckClock, line 2324).
export function findMinutesUntilDue(dueTime: string): number {
  const [dueHour, dueMinute] = dueTime.split(":").map(Number);
  const [hour, minute] = findIndiaTime().split(":").map(Number);
  return dueHour * 60 + dueMinute - (hour * 60 + minute);
}

// Shows the due time "18:00" as "6:00 PM" (legacy dueLabel, line 2229).
export function formatDueTime(dueTime: string): string {
  const [hour, minute] = dueTime.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
}

// Tells whether an item needs a daily check-in: an open task or project, not archived, with no start after today
// in India (legacy needsDaily, line 2230; decision 13 of the check-ins brief).
export function needsCheckin(item: Item): boolean {
  if (item.archived || item.kind === "routine" || item.status === "done" || item.status === "dropped") return false;
  return item.start === null || item.start <= findIndiaDay();
}

// Tells whether anyone checked the item in today in India (legacy ckToday, line 2231).
export function isCheckedInToday(item: Item): boolean {
  return item.lastCheck?.date === findIndiaDay();
}

// Gives the "YYYY-MM-DD" day that many days after a day (before it when negative).
export function addDays(day: string, days: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + days)).toISOString().slice(0, 10);
}

// Lists the last `count` work days up to today in India, oldest first, looking back at most 60 days (legacy workDays, line 1215).
export function findWorkDays(count: number, workDays: number[]): string[] {
  const found: string[] = [];
  let day = findIndiaDay();
  for (let looked = 0; found.length < count && looked < 60; looked++) {
    if (isWorkDay(day, workDays)) found.unshift(day);
    day = addDays(day, -1);
  }
  return found;
}

// Gives the work day before a day, looking back at most 10 days (legacy prevWork, line 1216).
export function findPreviousWorkDay(day: string, workDays: number[]): string {
  let previous = addDays(day, -1);
  for (let looked = 0; !isWorkDay(previous, workDays) && looked < 10; looked++) previous = addDays(previous, -1);
  return previous;
}

// Shows a day as "Tuesday, Dec 8" (legacy longDay, line 1206).
export function formatLongDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" });
}

// Shows a day as "8-Dec", with "-2025" when it is not this year (legacy dd, line 4958).
export function formatDayMonth(day: string): string {
  const [year, month, date] = day.split("-");
  const monthName = new Date(Date.UTC(2000, Number(month) - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short" });
  return `${Number(date)}-${monthName}${year === findIndiaDay().slice(0, 4) ? "" : `-${year}`}`;
}

// Shows a day's short weekday name, "Mo" or "Tu", for the check-in grid's column heads.
export function formatShortWeekday(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short" }).slice(0, 2);
}

// Gives the Monday of the week a "YYYY-MM-DD" day is in (legacy monday, line 1201).
export function findMonday(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return addDays(day, -((new Date(Date.UTC(year, month - 1, date)).getUTCDay() + 6) % 7));
}

// Gives the period key a day falls in for a cadence, today in India when no day is given (legacy pkey, line 1221):
// "W<Monday>" weekly, "YYYY-MM" monthly, "YYYY-Qn" quarterly, the day itself daily.
export function findPeriodKey(cadence: Cadence, day = findIndiaDay()): string {
  if (cadence === "weekly") return `W${findMonday(day)}`;
  if (cadence === "monthly") return day.slice(0, 7);
  if (cadence === "quarterly") return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
  return day;
}

// Shows a period like legacy pLabel (line 1222). Long: "Week of Dec 7", "December 2026", "Q4 2026", "Tuesday, Dec 8".
// Short, for box heads and toasts: "Dec 7", "Dec 26", "Q4 2026", "Tu 8".
export function formatPeriod(cadence: Cadence, periodKey: string, isShort = false): string {
  if (cadence === "weekly") return (isShort ? "" : "Week of ") + formatDay(periodKey.slice(1));
  if (cadence === "monthly") {
    const [year, month] = periodKey.split("-").map(Number);
    const options: Intl.DateTimeFormatOptions = isShort ? { month: "short", year: "2-digit" } : { month: "long", year: "numeric" };
    return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
  }
  if (cadence === "quarterly") return `Q${periodKey.slice(6)} ${periodKey.slice(0, 4)}`;
  return isShort ? `${formatShortWeekday(periodKey)} ${Number(periodKey.slice(8))}` : formatLongDay(periodKey);
}

// Moves a "YYYY-MM" month by a number of months, back when negative (legacy addM, line 1203).
export function addMonths(month: string, months: number): string {
  const [year, monthNumber] = month.split("-").map(Number);
  return new Date(Date.UTC(year, monthNumber - 1 + months, 1)).toISOString().slice(0, 7);
}

// How many periods the checklist and the drawer strip show per cadence (legacy matrixView, line 2701).
const periodCounts: Record<Cadence, number> = { daily: 10, weekly: 8, monthly: 6, quarterly: 4 };

// Lists the last periods of a cadence up to the current one, oldest first (legacy periods, line 1228):
// 10 work days, 8 weeks, 6 months or 4 quarters.
export function findLastPeriods(cadence: Cadence, workDays: number[]): string[] {
  if (cadence === "daily") return findWorkDays(periodCounts.daily, workDays);
  const today = findIndiaDay();
  const [year, month] = today.split("-").map(Number);
  const periods: string[] = [];
  for (let back = periodCounts[cadence] - 1; back >= 0; back--) {
    if (cadence === "weekly") periods.push(`W${addDays(findMonday(today), -7 * back)}`);
    else if (cadence === "monthly") periods.push(new Date(Date.UTC(year, month - 1 - back, 1)).toISOString().slice(0, 7));
    else periods.push(findPeriodKey("quarterly", new Date(Date.UTC(year, month - 1 - 3 * back, 1)).toISOString().slice(0, 10)));
  }
  return periods;
}

// The Kanban due-date columns of a day (legacy dueBucket, line 5023): "past" before today, "week" up to this Sunday,
// "next" up to next Sunday, "later" after that, and "none" with no day.
type DueBucket = "past" | "week" | "next" | "later" | "none";

// Gives the due-date column a day falls in (legacy dueBucket, line 5023).
export function findDueBucket(day: string | null): DueBucket {
  if (!day) return "none";
  const today = findIndiaDay();
  const monday = findMonday(today);
  if (day < today) return "past";
  if (day <= addDays(monday, 6)) return "week";
  if (day <= addDays(monday, 13)) return "next";
  return "later";
}

// Gives the day a card dropped on a due-date column gets (legacy dueFor, line 5024): this Friday (today once Friday
// is past), next week's Friday, or the Friday after.
export function findBucketDay(bucket: "week" | "next" | "later"): string {
  const today = findIndiaDay();
  const monday = findMonday(today);
  if (bucket === "next") return addDays(monday, 11);
  if (bucket === "later") return addDays(monday, 18);
  const friday = addDays(monday, 4);
  return friday >= today ? friday : today;
}

// Counts the days from today in India to a day, negative when the day is past (legacy dbet, used by dueChip).
export function countDaysUntil(day: string): number {
  return Math.round((Date.parse(day) - Date.parse(findIndiaDay())) / 864e5);
}

// Says how far a day is from today, like legacy rel (line 1207): "today", "tomorrow", "yesterday", "in 3d" or "3d late".
export function describeDistance(day: string): string {
  const days = countDaysUntil(day);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days}d` : `${-days}d late`;
}
