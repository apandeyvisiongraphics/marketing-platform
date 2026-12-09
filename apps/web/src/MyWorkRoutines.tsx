import type { Item, Me, Member, RoutineLogEntry } from "@platform/shared";
import { findPeriodKey, formatPeriod } from "./dates";
import { canEditItem } from "./ItemDrawer";
import { cadenceLabels, routineStateLabels } from "./itemLabels";
import { findNextRoutineState, findRoutineState, routineStateMarks } from "./routineLog";

// The My work "Routines this period" panel (legacy line 2209): each active routine with its cadence, period, owner
// when everyone is shown, and the tick box of the current period, which cycles done → skipped → to do.
export function MyWorkRoutines({
  routines,
  members,
  me,
  showOwner,
  onTick,
}: {
  routines: Item[];
  members: Member[];
  me: Me;
  showOwner: boolean;
  onTick: (item: Item, periodKey: string, state: RoutineLogEntry["s"]) => void;
}) {
  const doneCount = routines.filter((item) => findRoutineState(item, findPeriodKey(item.cadence!)) === "done").length;

  // Draws one routine's row with its tick box for the current period.
  function renderRoutine(item: Item) {
    const periodKey = findPeriodKey(item.cadence!);
    const state = findRoutineState(item, periodKey);
    const ownerName = members.find((member) => member.id === item.owner)?.name ?? "";
    const details = [cadenceLabels[item.cadence!], formatPeriod(item.cadence!, periodKey, true), ...(showOwner ? [ownerName] : [])];
    return (
      <div key={item.id} className={`row-link ${state === "done" ? "health-done" : "health-none"}`}>
        <span>
          <a className="row-link-title" href={`#item-${item.id}`}>
            <b>{item.title}</b>
          </a>
          <br />
          <small>{details.join(" · ")}</small>
        </span>
        <button
          type="button"
          className={`routine-box s-${state} cur`}
          title="Click to tick"
          aria-label={`${item.title}, ${formatPeriod(item.cadence!, periodKey)}: ${routineStateLabels[state]}`}
          disabled={!canEditItem(item, me)}
          onClick={() => onTick(item, periodKey, findNextRoutineState(state))}
        >
          {routineStateMarks[state]}
        </button>
      </div>
    );
  }

  return (
    <section className="panel" aria-label="Routines this period">
      <h2 className="panel-heading">
        Routines this period{" "}
        <small className="muted">
          {doneCount}/{routines.length} done
        </small>
      </h2>
      <div className="rows">
        {routines.length === 0 && <p className="muted review-line">No routines.</p>}
        {routines.map(renderRoutine)}
      </div>
    </section>
  );
}
