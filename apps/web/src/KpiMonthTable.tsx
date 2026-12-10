import type { FocusEvent } from "react";
import type { Kpi, ListValue, Member } from "@platform/shared";
import { formatPeriod } from "./dates";
import { findKpiStatus, findValueKey, formatKpiNumber, formatKpiTarget, type KpiValueLookup } from "./kpiNumbers";
import { KpiSparkline } from "./KpiSparkline";

// Describes who a KPI measures, as the line under its name: "Company", "Brand · <brand>" or "Employee · <person>",
// then " · <source>" when it has one (legacy line 3015).
function describeKpiLevel(kpi: Kpi, brands: ListValue[], members: Member[]): string {
  const level =
    kpi.level === "brand"
      ? `Brand · ${brands.find((brand) => brand.id === kpi.brand)?.name ?? kpi.brand ?? "—"}`
      : kpi.level === "employee"
        ? `Employee · ${members.find((member) => member.id === kpi.member)?.name ?? "—"}`
        : "Company";
  return kpi.source ? `${level} · ${kpi.source}` : level;
}

// One group's table of the Monthly view (legacy VIEWR.kpis body, lines 3011-3018): "KPI" with its level line, "Target",
// the six months up to the shown one (bold) coloured by status, and "Trend". "Team delivery" says its numbers are
// "calculated from Marketing Desk". While entering values, each typed KPI's shown month is a number input named
// "<KPI name> for <Mon YY>" that saves when it is left changed; an empty input clears the month. The admin opens a
// KPI's "Edit KPI" form from its name.
export function KpiMonthTable({
  group,
  kpis,
  months,
  shownMonth,
  values,
  brands,
  members,
  isEntering,
  isAdmin,
  onOpenKpi,
  onSaveValue,
}: {
  group: string;
  kpis: Kpi[];
  months: string[];
  shownMonth: string;
  values: KpiValueLookup;
  brands: ListValue[];
  members: Member[];
  isEntering: boolean;
  isAdmin: boolean;
  onOpenKpi: (kpi: Kpi) => void;
  onSaveValue: (kpi: Kpi, value: number | null) => Promise<boolean>;
}) {
  // Reads a KPI's value for a month, or null when it has none.
  function readValue(kpi: Kpi, month: string): number | null {
    return values.get(findValueKey(kpi.id, month)) ?? null;
  }

  // Saves the shown month's value when the input is left changed; a refusal puts the saved value back in the input.
  async function saveInput(kpi: Kpi, event: FocusEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const savedValue = readValue(kpi, shownMonth);
    const value = input.value === "" ? null : Number(input.value);
    if (value === savedValue) return;
    if (!(await onSaveValue(kpi, value))) input.value = savedValue === null ? "" : String(savedValue);
  }

  // Draws one month's cell: the input while entering a typed KPI's shown month, otherwise the coloured value.
  function renderMonthCell(kpi: Kpi, month: string) {
    const value = readValue(kpi, month);
    if (isEntering && kpi.auto === null && month === shownMonth) {
      return (
        <td key={month} className="number">
          <input
            key={value ?? ""}
            type="number"
            step="any"
            className="kpi-input"
            aria-label={`${kpi.name} for ${formatPeriod("monthly", month, true)}`}
            defaultValue={value ?? ""}
            onBlur={(event) => saveInput(kpi, event)}
          />
        </td>
      );
    }
    const status = findKpiStatus(kpi.target, kpi.dir, value);
    return (
      <td key={month} className={`number kpi-cell ${status}${month === shownMonth ? " shown" : ""}`}>
        {formatKpiNumber(value, kpi.unit)}
      </td>
    );
  }

  return (
    <section className="panel kpi-group">
      <h3 className="kpi-group-heading">
        {group}
        {group === "Team delivery" && <small className="muted"> calculated from Marketing Desk</small>}
      </h3>
      <div className="kpi-table-wrap">
        <table className="kpi-table">
          <thead>
            <tr>
              <th>KPI</th>
              <th className="number">Target</th>
              {months.map((month) => (
                <th key={month} className="number">
                  {formatPeriod("monthly", month, true)}
                </th>
              ))}
              <th>Trend</th>
            </tr>
          </thead>
          <tbody>
            {kpis.map((kpi) => (
              <tr key={kpi.id}>
                <td className="kpi-name-cell">
                  {isAdmin ? (
                    <button type="button" className="link-button" onClick={() => onOpenKpi(kpi)}>
                      {kpi.name}
                    </button>
                  ) : (
                    kpi.name
                  )}
                  <br />
                  <span className="kpi-source">{describeKpiLevel(kpi, brands, members)}</span>
                </td>
                <td className="number">{formatKpiTarget(kpi.target, kpi.dir, kpi.unit)}</td>
                {months.map((month) => renderMonthCell(kpi, month))}
                <td>
                  <KpiSparkline values={months.map((month) => readValue(kpi, month))} target={kpi.target} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
