import type { Kpi, KpiValue } from "@platform/shared";
import { addMonths, findPeriodKey } from "./dates";

// The KPI groups in the legacy order (legacy KGROUPS, line 2995); the page lists other groups after them.
export const kpiGroups = ["Google Ads", "Leads & pipeline", "Website & SEO", "Local & reviews", "Social & video", "Email", "Team delivery"] as const;

// How a KPI value compares with its target: on target, close, off target, or no colour.
export type KpiStatus = "ok" | "risk" | "off" | "none";

// The values the page loaded, by KPI id and month.
export type KpiValueLookup = Map<string, number | null>;

// Builds the key of one KPI's value for one month in a KpiValueLookup.
export function findValueKey(kpiId: number, month: string): string {
  return `${kpiId}:${month}`;
}

// Puts the loaded values in a lookup by KPI and month.
export function buildValueLookup(values: KpiValue[]): KpiValueLookup {
  return new Map(values.map((value) => [findValueKey(value.kpiId, value.month), value.v]));
}

// Shows a KPI number in its unit like legacy fmtN (line 1241): "$1.2K", "45.0%", "2.5x", "3.1 d", "4.2", "12,345" or
// "12.3K"; no value is "—".
export function formatKpiNumber(value: number | null, unit: Kpi["unit"]): string {
  if (value === null) return "—";
  if (unit === "$") {
    if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
    if (Math.abs(value) >= 1000) return `$${(value / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}K`;
    return `$${value.toFixed(1)}`;
  }
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "x") return `${value.toFixed(1)}x`;
  if (unit === "d") return `${value.toFixed(1)} d`;
  if (unit === "dec") return value.toFixed(1);
  return Math.abs(value) >= 10000 ? `${(value / 1000).toFixed(1)}K` : Math.round(value).toLocaleString("en-US");
}

// Finds a value's status like legacy kStatus (line 2976, brief decision 3). Higher is better: ok at the target, risk
// from 80% of it, else off. Lower is better: ok at or under the target, risk up to 120% of it, else off. No value or no
// target has no colour.
export function findKpiStatus(target: number | null, direction: Kpi["dir"], value: number | null): KpiStatus {
  if (value === null || target === null) return "none";
  if (direction === "down") return value <= target ? "ok" : value <= target * 1.2 ? "risk" : "off";
  return value >= target ? "ok" : value >= target * 0.8 ? "risk" : "off";
}

// Shows a target with its direction, "≥ 120" or "≤ $1.5K", or "—" when there is none.
export function formatKpiTarget(target: number | null, direction: Kpi["dir"], unit: Kpi["unit"]): string {
  if (target === null) return "—";
  return `${direction === "down" ? "≤" : "≥"} ${formatKpiNumber(target, unit)}`;
}

// Lists the three "YYYY-MM" months of a "YYYY-Qn" quarter (legacy qRange, line 1212).
export function findQuarterMonths(quarter: string): string[] {
  const firstMonth = `${quarter.slice(0, 4)}-${String((Number(quarter.slice(6)) - 1) * 3 + 1).padStart(2, "0")}`;
  return [0, 1, 2].map((step) => addMonths(firstMonth, step));
}

// Lists the quarter a month is in and the three before it, oldest first, as the Quarterly view shows them.
export function findLastQuarters(month: string): string[] {
  return [9, 6, 3, 0].map((monthsBack) => findPeriodKey("quarterly", `${addMonths(month, -monthsBack)}-01`));
}

// Lists the groups that have KPIs: the legacy groups first, in order, then any other group the KPIs use.
export function findShownGroups(kpis: Kpi[]): string[] {
  const groups: string[] = [...kpiGroups, ...kpis.map((kpi) => kpi.group)];
  return groups.filter((group, index) => groups.indexOf(group) === index && kpis.some((kpi) => kpi.group === group));
}
