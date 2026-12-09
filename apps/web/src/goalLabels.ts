import type { Goal } from "@platform/shared";

// The goal statuses and their legacy names, in the legacy order (legacy GSTATUS, line 1079).
export const goalStatusLabels: Record<Goal["gstatus"], string> = {
  not: "Not started",
  on: "On track",
  risk: "At risk",
  off: "Off track",
  done: "Achieved",
};

// Formats a metric value in its unit like legacy fmtN (line 1241): "—" when not set, dollars as $1.2M, $3.5K or $250.0,
// percents and scores with one decimal, and counts from 10,000 as 12.5K, else rounded with thousands commas.
export function formatMetricValue(value: number | null, unit: Goal["metric"]["unit"]): string {
  if (value === null) return "—";
  if (unit === "$") return formatDollars(value);
  if (unit === "%") return `${value.toFixed(1)}%`;
  if (unit === "dec") return value.toFixed(1);
  return Math.abs(value) >= 10000 ? `${(value / 1000).toFixed(1)}K` : Math.round(value).toLocaleString("en-US");
}

// Formats dollars like legacy fmtN: millions as $1.2M, thousands as $3.5K, otherwise $250.0.
function formatDollars(value: number): string {
  if (Math.abs(value) >= 1e6) return `$${(value / 1e6).toFixed(1)}M`;
  if (Math.abs(value) >= 1000) return `$${(value / 1000).toLocaleString("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}K`;
  return `$${value.toFixed(1)}`;
}
