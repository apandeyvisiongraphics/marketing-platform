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
