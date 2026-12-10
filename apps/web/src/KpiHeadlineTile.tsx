import type { Kpi } from "@platform/shared";
import { formatPeriod } from "./dates";
import { findKpiStatus, formatKpiNumber } from "./kpiNumbers";

// How full a tile's bar is, like legacy (line 3005): the value's share of the target, or for "lower is better" the
// target's share of the value, at most 100%; nothing without a value or a target.
function findBarPercent(kpi: Kpi, value: number | null): number {
  if (value === null || !kpi.target) return 0;
  const percent = kpi.dir === "down" ? (kpi.target / (value || 1)) * 100 : (value / kpi.target) * 100;
  return Math.max(0, Math.min(100, percent));
}

// Describes the change since the previous month, "▲ 12 vs Nov 26", or "no prior month" when a month has no value.
function describeChange(kpi: Kpi, change: number | null, previousMonth: string): string {
  if (change === null) return "no prior month";
  const arrow = change > 0 ? "▲ " : change < 0 ? "▼ " : "";
  return `${arrow}${formatKpiNumber(Math.abs(change), kpi.unit)} vs ${formatPeriod("monthly", previousMonth, true)}`;
}

// One legacy headline tile (legacy .kt, line 3005): the KPI name, the month's value coloured by its status
// (brief decision 3), the progress bar, "Target ≥ x" or "Target ≤ x", and the change since the previous month,
// green when it went the better way. For the admin the name is a button covering the tile that opens "Edit KPI"
// (legacy kopen); onOpen is null for everyone else.
export function KpiHeadlineTile({
  kpi,
  value,
  previousValue,
  previousMonth,
  onOpen,
}: {
  kpi: Kpi;
  value: number | null;
  previousValue: number | null;
  previousMonth: string;
  onOpen: (() => void) | null;
}) {
  const status = findKpiStatus(kpi.target, kpi.dir, value);
  const change = value !== null && previousValue !== null ? value - previousValue : null;
  const changeClass = change === null ? "" : change > 0 === (kpi.dir !== "down") ? "up" : "down";
  return (
    <div className="kpi-tile">
      {onOpen ? (
        <button type="button" className="kpi-tile-name kpi-tile-open" onClick={onOpen}>
          {kpi.name}
        </button>
      ) : (
        <span className="kpi-tile-name">{kpi.name}</span>
      )}
      <span className={`kpi-tile-value ${status}`}>{formatKpiNumber(value, kpi.unit)}</span>
      <div className={`kpi-bar ${status}`}>
        <i style={{ width: `${findBarPercent(kpi, value).toFixed(1)}%` }} />
      </div>
      <div className="kpi-tile-foot">
        <span>{`Target ${kpi.dir === "down" ? "≤" : "≥"} ${formatKpiNumber(kpi.target, kpi.unit)}`}</span>
        <span className={`kpi-change ${changeClass}`}>{describeChange(kpi, change, previousMonth)}</span>
      </div>
    </div>
  );
}
