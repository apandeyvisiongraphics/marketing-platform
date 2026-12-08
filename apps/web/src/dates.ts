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
