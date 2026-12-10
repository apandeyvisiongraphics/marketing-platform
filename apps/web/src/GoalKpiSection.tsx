import { useEffect, useState } from "react";
import type { Goal, Kpi } from "@platform/shared";
import { fetchKpis, fetchKpiValues } from "./api";
import { findIndiaDay, formatPeriod } from "./dates";
import { buildValueLookup, findKpiStatus, findValueKey, formatKpiNumber, formatKpiTarget, type KpiValueLookup } from "./kpiNumbers";

// The goal drawer's "Linked KPIs <n>" section (F16, legacy goalKpiSec, lines 3966-3974): one row per linked KPI with
// this month and its target and this month's value coloured by status, or the legacy empty text. People with `goals`
// also get "Unlink <name>" on each row and "+ Link a KPI…", which lists the KPIs not archived and not linked, by name.
// The KPIs and this month's values are loaded when the drawer opens; changes save through the goal's kpiIds.
export function GoalKpiSection({
  userId,
  goal,
  canEdit,
  onChangeKpiIds,
}: {
  userId: number;
  goal: Goal;
  canEdit: boolean;
  onChangeKpiIds: (kpiIds: number[]) => void;
}) {
  const [kpis, setKpis] = useState<Kpi[] | null>(null);
  const [values, setValues] = useState<KpiValueLookup | null>(null);
  const [loadError, setLoadError] = useState("");
  const month = findIndiaDay().slice(0, 7);

  // Loads the KPIs and this month's values once.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchKpis(userId), fetchKpiValues(userId, month, month)])
      .then(([loadedKpis, loadedValues]) => {
        if (cancelled) return;
        setKpis(loadedKpis);
        setValues(buildValueLookup(loadedValues));
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, month]);

  const linkedKpis = kpis ? goal.kpiIds.flatMap((kpiId) => kpis.filter((kpi) => kpi.id === kpiId)) : [];
  const linkableKpis = kpis
    ? kpis.filter((kpi) => !kpi.archived && !goal.kpiIds.includes(kpi.id)).sort((first, second) => first.name.localeCompare(second.name))
    : [];

  // Draws one linked KPI's row.
  function renderKpiRow(kpi: Kpi) {
    const value = values!.get(findValueKey(kpi.id, month)) ?? null;
    return (
      <div key={kpi.id} className="row-link health-none">
        <span>
          <b>{kpi.name}</b>
          <br />
          <small>
            {formatPeriod("monthly", month)} · target {formatKpiTarget(kpi.target, kpi.dir, kpi.unit)}
          </small>
        </span>
        <span className="row-link-actions">
          <b className={`kpi-cell ${findKpiStatus(kpi.target, kpi.dir, value)}`}>{formatKpiNumber(value, kpi.unit)}</b>
          {canEdit && (
            <button
              type="button"
              className="link-button danger"
              aria-label={`Unlink ${kpi.name}`}
              onClick={() => onChangeKpiIds(goal.kpiIds.filter((kpiId) => kpiId !== kpi.id))}
            >
              ×
            </button>
          )}
        </span>
      </div>
    );
  }

  return (
    <section className="drawer-section">
      <h3>
        Linked KPIs <span className="muted">{goal.kpiIds.length}</span>
      </h3>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!kpis && !loadError && <p className="muted">Loading…</p>}
      {kpis && (
        <div className="rows">
          {linkedKpis.length === 0 && <p className="muted">No KPI linked. Link the KPI records that show whether this goal is being met.</p>}
          {linkedKpis.map(renderKpiRow)}
        </div>
      )}
      {kpis && canEdit && (
        <div className="add-row">
          <select
            aria-label="+ Link a KPI…"
            value=""
            onChange={(event) => event.target.value && onChangeKpiIds([...goal.kpiIds, Number(event.target.value)])}
          >
            <option value="">+ Link a KPI…</option>
            {linkableKpis.map((kpi) => (
              <option key={kpi.id} value={kpi.id}>
                {kpi.name} ({kpi.group})
              </option>
            ))}
          </select>
        </div>
      )}
    </section>
  );
}
