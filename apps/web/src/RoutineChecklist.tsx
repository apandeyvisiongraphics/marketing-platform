import type { Item, Me, Member, RoutineLogEntry } from "@platform/shared";
import { canEditItem } from "./ItemDrawer";
import { findIndiaDay, findLastPeriods, findPeriodKey, formatPeriod } from "./dates";
import { cadenceLabels, routineStateLabels } from "./itemLabels";
import { findNextRoutineState, findRoutineState, routineStateMarks } from "./routineLog";

// A routine cadence: daily, weekly, monthly or quarterly.
type Cadence = NonNullable<Item["cadence"]>;

// Gives the colour of the "Done" percent: green from 80, amber from 50, red below (legacy matrixView, line 2706).
function findPercentColor(percent: number): string {
  if (percent >= 80) return "var(--accent)";
  if (percent >= 50) return "var(--risk)";
  return "var(--bad)";
}

// The Work plan's Checklist view (legacy matrixView, lines 2683-2700): one grid per cadence of the filtered routines,
// rows by owner name, a box per period that cycles its state on a click, and the percent done of the shown periods.
// Boxes before the routine's creation period, and boxes of work the viewer may not edit, are disabled.
export function RoutineChecklist({
  routines,
  members,
  me,
  workDays,
  onTick,
}: {
  routines: Item[];
  members: Member[];
  me: Me;
  workDays: number[];
  onTick: (item: Item, periodKey: string, state: RoutineLogEntry["s"]) => void;
}) {
  // Finds an owner's name, "~" for no owner so those rows sort last.
  const findOwnerName = (memberId: number | null) => members.find((member) => member.id === memberId)?.name ?? "~";

  if (routines.length === 0) {
    return (
      <div className="empty-state">
        <h3>No routines match</h3>
        <p>The checklist shows routines only. Clear the filters or add a routine.</p>
      </div>
    );
  }

  // Draws one routine's row: its name, a box per period and the percent done.
  function renderRow(item: Item, cadence: Cadence, periods: string[], currentKey: string) {
    const createdKey = findPeriodKey(cadence, findIndiaDay(new Date(item.createdAt)));
    const counted = periods.filter((periodKey) => periodKey >= createdKey);
    const doneCount = counted.filter((periodKey) => findRoutineState(item, periodKey) === "done").length;
    const percent = counted.length > 0 ? Math.round((doneCount / counted.length) * 100) : null;
    const canEdit = canEditItem(item, me);
    const ownerName = findOwnerName(item.owner);
    return [
      <a key={`${item.id}-name`} className="routine-name" href={`#item-${item.id}`} title={item.title}>
        {item.title} <small>{ownerName === "~" ? "No owner" : ownerName}</small>
      </a>,
      ...periods.map((periodKey) => {
        const state = findRoutineState(item, periodKey);
        const isBefore = periodKey < createdKey;
        const isCurrent = periodKey === currentKey;
        const shownState = isBefore ? "none" : !isCurrent && state === "todo" ? "miss" : state;
        const description = `${formatPeriod(cadence, periodKey)}: ${routineStateLabels[state]}`;
        return (
          <button
            key={`${item.id}-${periodKey}`}
            type="button"
            className={`routine-box s-${shownState}${isCurrent ? " cur" : ""}`}
            title={description}
            aria-label={`${item.title}, ${description}`}
            disabled={isBefore || !canEdit}
            onClick={() => onTick(item, periodKey, findNextRoutineState(state))}
          >
            {routineStateMarks[state]}
          </button>
        );
      }),
      <span key={`${item.id}-percent`} className="routine-percent" style={percent === null ? undefined : { color: findPercentColor(percent) }}>
        {percent === null ? "—" : `${percent}%`}
      </span>,
    ];
  }

  // Draws the grid of one cadence, or nothing when no routine has it.
  function renderCadence(cadence: Cadence) {
    const rows = routines.filter((item) => item.cadence === cadence).sort((a, b) => findOwnerName(a.owner).localeCompare(findOwnerName(b.owner)));
    if (rows.length === 0) return null;
    const periods = findLastPeriods(cadence, workDays);
    const currentKey = findPeriodKey(cadence);
    const heading = `${cadenceLabels[cadence]} · ${rows.length}`;
    return (
      <div key={cadence} className="routine-grid" role="group" aria-label={heading} style={{ gridTemplateColumns: `minmax(200px, 1fr) repeat(${periods.length}, 28px) 52px` }}>
        <h3 className="routine-cadence">{heading}</h3>
        <span />
        {periods.map((periodKey) => (
          <span key={periodKey} className="routine-head">
            {formatPeriod(cadence, periodKey, true)}
          </span>
        ))}
        <span className="routine-head">Done</span>
        {rows.flatMap((item) => renderRow(item, cadence, periods, currentKey))}
      </div>
    );
  }

  return (
    <section className="panel">
      <h2 className="panel-heading">
        Routine checklist <small className="muted">click a box to tick it: done → skipped → to do</small>
      </h2>
      <div className="routine-legend">
        <span>
          <span className="routine-box s-done">✓</span> Done
        </span>
        <span>
          <span className="routine-box s-skip">–</span> Skipped
        </span>
        <span>
          <span className="routine-box s-miss" /> Missed
        </span>
        <span>
          <span className="routine-box cur" /> Current period
        </span>
      </div>
      <div className="routine-scroll">{(Object.keys(cadenceLabels) as Cadence[]).map(renderCadence)}</div>
    </section>
  );
}
