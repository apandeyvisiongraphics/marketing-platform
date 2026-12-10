import type { ReportPeriod } from "@platform/shared";
import { formatDayWithYear, formatLongMonth } from "./outputPeriod";

// Names a report's period from its first day, as legacy rPeriod does (lines 3561 and 4482): "Week of Dec 7, 2026",
// "December 2026" or "2026". The route has no label field (SPEC:541), so the web builds it.
export function describeReportPeriod(period: ReportPeriod, from: string): string {
  if (period === "week") return `Week of ${formatDayWithYear(from)}`;
  if (period === "month") return formatLongMonth(from);
  return from.slice(0, 4);
}

// Gives a day in the period before (step -1) or after (step 1) the one starting on `from`, legacy ACT.rnav
// (lines 3618 and 4485): one week, month or year away. The server moves it to the start of its period.
export function moveReportDate(period: ReportPeriod, from: string, step: number): string {
  const [year, month, date] = from.split("-").map(Number);
  if (period === "week") return new Date(Date.UTC(year, month - 1, date + 7 * step)).toISOString().slice(0, 10);
  if (period === "month") return new Date(Date.UTC(year, month - 1 + step, 1)).toISOString().slice(0, 10);
  return `${year + step}-01-01`;
}
