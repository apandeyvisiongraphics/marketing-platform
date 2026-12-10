import { findIndiaDay } from "./dates";

// The period kinds of the Output dashboard toolbar (legacy outPer, line 4413).
export type OutputPeriodKind = "month" | "quarter" | "year" | "custom";

// A period of India days, both included, and how the page names it (legacy outPeriod, line 4414).
export type OutputPeriod = { from: string; to: string; label: string };

// Gives the last day of the month a "YYYY-MM-DD" day is in (legacy eom, line 1202).
function findMonthEnd(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

// Shows a day with its year, "Dec 7, 2026" (legacy fmtD with the year, line 1204). Reports use it too.
export function formatDayWithYear(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
}

// Shows a month in full, "December 2026" (legacy fmtM with long, line 1205). Reports use it too.
export function formatLongMonth(day: string): string {
  const [year, month] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
}

// Gives the period the dashboard counts (legacy outPeriod, line 4414): the month, quarter ("Q4 2026") or year the
// anchor day is in, or the custom From and To, which default to the 1st of this month and today and are swapped when
// To is before From.
export function findOutputPeriod(kind: OutputPeriodKind, anchor: string, customFrom: string, customTo: string): OutputPeriod {
  const year = anchor.slice(0, 4);
  if (kind === "quarter") {
    const quarter = Math.floor((Number(anchor.slice(5, 7)) - 1) / 3) + 1;
    const from = `${year}-${String(quarter * 3 - 2).padStart(2, "0")}-01`;
    const to = findMonthEnd(`${year}-${String(quarter * 3).padStart(2, "0")}-01`);
    return { from, to, label: `Q${quarter} ${year}` };
  }
  if (kind === "year") return { from: `${year}-01-01`, to: `${year}-12-31`, label: year };
  if (kind === "custom") {
    const today = findIndiaDay();
    const chosenFrom = customFrom || `${today.slice(0, 7)}-01`;
    const chosenTo = customTo || today;
    const [from, to] = chosenTo < chosenFrom ? [chosenTo, chosenFrom] : [chosenFrom, chosenTo];
    return { from, to, label: `${formatDayWithYear(from)} to ${formatDayWithYear(to)}` };
  }
  return { from: `${anchor.slice(0, 7)}-01`, to: findMonthEnd(anchor), label: formatLongMonth(anchor) };
}

// Gives the anchor day after "Previous period" (step -1), "Next period" (1) or "This <unit>" (0), legacy ACT.outnav
// (line 4469): today, the 1st of the year that many years away, or the 1st of the month 1 or 3 months away.
export function moveOutputAnchor(kind: OutputPeriodKind, anchor: string, step: number): string {
  if (step === 0) return findIndiaDay();
  if (kind === "year") return `${Number(anchor.slice(0, 4)) + step}-01-01`;
  const [year, month] = anchor.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1 + (kind === "quarter" ? 3 * step : step), 1)).toISOString().slice(0, 10);
}
