import type { Item, RoutineLogEntry } from "@platform/shared";
import { findLastPeriods, findPeriodKey, formatPeriod } from "./dates";
import { routineStateLabels } from "./itemLabels";
import { findNextRoutineState, findRoutineState, routineStateMarks } from "./routineLog";

// The drawer's routine section (legacy drawer, line 1917): titled with the current period, the four state buttons
// for it, then the strip of the last periods' boxes, which cycle their state on a click (legacy routineStrip, line 1932).
// Both write through onTick; everything is read-only when the viewer may not edit.
export function RoutineSection({
  item,
  workDays,
  canEdit,
  onTick,
}: {
  item: Item;
  workDays: number[];
  canEdit: boolean;
  onTick: (periodKey: string, state: RoutineLogEntry["s"]) => void;
}) {
  const cadence = item.cadence ?? "daily";
  const currentKey = findPeriodKey(cadence);
  const currentState = findRoutineState(item, currentKey);
  const periods = findLastPeriods(cadence, workDays);
  const currentLabel = formatPeriod(cadence, currentKey);
  return (
    <section className="drawer-section">
      <h3>{currentLabel}</h3>
      <div className="button-row" role="group" aria-label={currentLabel}>
        {(Object.keys(routineStateLabels) as RoutineLogEntry["s"][]).map((state) => (
          <button
            key={state}
            type="button"
            aria-pressed={currentState === state}
            disabled={!canEdit}
            onClick={() => state !== currentState && onTick(currentKey, state)}
          >
            {routineStateLabels[state]}
          </button>
        ))}
      </div>
      <div className="routine-grid routine-strip" style={{ gridTemplateColumns: `repeat(${periods.length}, 26px)` }}>
        {periods.map((periodKey) => (
          <span key={periodKey} className="routine-head">
            {formatPeriod(cadence, periodKey, true)}
          </span>
        ))}
        {periods.map((periodKey) => {
          const state = findRoutineState(item, periodKey);
          const isCurrent = periodKey === currentKey;
          const description = `${formatPeriod(cadence, periodKey)}: ${routineStateLabels[state]}`;
          return (
            <button
              key={periodKey}
              type="button"
              className={`routine-box s-${!isCurrent && state === "todo" ? "miss" : state}${isCurrent ? " cur" : ""}`}
              title={description}
              aria-label={description}
              disabled={!canEdit}
              onClick={() => onTick(periodKey, findNextRoutineState(state))}
            >
              {routineStateMarks[state]}
            </button>
          );
        })}
      </div>
    </section>
  );
}
