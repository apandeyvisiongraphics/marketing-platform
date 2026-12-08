import type { Item } from "@platform/shared";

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
  return item.kind !== "routine" && item.status !== "done" && item.status !== "dropped" && item.due !== null && item.due < findIndiaDay();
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
