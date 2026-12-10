import type { Kpi } from "@platform/shared";
import { formatPeriod } from "./dates";
import { findKpiStatus, findQuarterMonths, findValueKey, formatKpiNumber, formatKpiTarget, type KpiValueLookup } from "./kpiNumbers";

// Names that mark a KPI as a rate, cost per or score, which is averaged rather than added up (legacy kSum, line 3940).
const averagedNamePattern = /\bper\b|cpl|cpc|cpa|cpm|rate|average|avg|score|share|roas|ratio/i;

// Tells whether a KPI's quarter adds up its months (brief decision 5): typed counts and dollars whose name is not a
// rate, and the automatic "published" and "requests" counts. Every other KPI is the average of the months entered.
function isSummed(kpi: Kpi): boolean {
  if (kpi.auto === "published" || kpi.auto === "requests") return true;
  return (kpi.unit === "#" || kpi.unit === "$") && kpi.auto === null && !averagedNamePattern.test(kpi.name);
}

// The quarter target (legacy qTarget, line 3946): the monthly target × 3 when the quarter adds up, else the target.
function findQuarterTarget(kpi: Kpi): number | null {
  if (kpi.target === null) return null;
  return isSummed(kpi) ? kpi.target * 3 : kpi.target;
}

// One group's table of the Quarterly view (legacy lines 3948-3963): "KPI" (with DEMO), "Quarter target" and the four
// quarters up to the shown one (bold), each the sum or average of its months (legacy qKpi) coloured against the
// quarter target.
export function KpiQuarterTable({
  group,
  kpis,
  quarters,
  values,
}: {
  group: string;
  kpis: Kpi[];
  quarters: string[];
  values: KpiValueLookup;
}) {
  const shownQuarter = quarters[quarters.length - 1];

  // Finds a KPI's quarter value from the months that have one, or null when none has.
  function findQuarterValue(kpi: Kpi, quarter: string): number | null {
    const monthValues = findQuarterMonths(quarter).flatMap((month) => {
      const value = values.get(findValueKey(kpi.id, month)) ?? null;
      return value === null ? [] : [value];
    });
    if (monthValues.length === 0) return null;
    const total = monthValues.reduce((sum, value) => sum + value, 0);
    return isSummed(kpi) ? total : total / monthValues.length;
  }

  return (
    <section className="panel kpi-group">
      <h3 className="kpi-group-heading">{group}</h3>
      <div className="kpi-table-wrap">
        <table className="kpi-table">
          <thead>
            <tr>
              <th>KPI</th>
              <th className="number">Quarter target</th>
              {quarters.map((quarter) => (
                <th key={quarter} className="number">
                  {formatPeriod("quarterly", quarter)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {kpis.map((kpi) => {
              const target = findQuarterTarget(kpi);
              return (
                <tr key={kpi.id}>
                  <td className="kpi-name-cell">
                    {kpi.name}
                    {kpi.demo && (
                      <>
                        {" "}
                        <span className="tag demo">DEMO</span>
                      </>
                    )}
                  </td>
                  <td className="number">{formatKpiTarget(target, kpi.dir, kpi.unit)}</td>
                  {quarters.map((quarter) => {
                    const value = findQuarterValue(kpi, quarter);
                    const status = findKpiStatus(target, kpi.dir, value);
                    return (
                      <td key={quarter} className={`number kpi-cell ${status}${quarter === shownQuarter ? " shown" : ""}`}>
                        {formatKpiNumber(value, kpi.unit)}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
