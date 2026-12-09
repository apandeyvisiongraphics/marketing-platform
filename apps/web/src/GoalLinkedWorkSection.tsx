import type { Goal, Item, Member } from "@platform/shared";
import { findPeriodKey, formatDay } from "./dates";
import { cadenceLabels, findHealthClass, findProgress, isClosedStatus, kindLabels, routineStateLabels, statusLabels } from "./itemLabels";
import { findRoutineState } from "./routineLog";

// Describes the right side of a linked work row like legacy goalForm (line 1971): a routine's state this period,
// else the progress percent, else "Due <date>", else nothing.
function describeRowState(item: Item): string {
  if (item.kind === "routine") return routineStateLabels[findRoutineState(item, findPeriodKey(item.cadence ?? "daily"))];
  const progress = findProgress(item);
  if (progress !== null) return `${progress}%`;
  return item.due ? `Due ${formatDay(item.due)}` : "";
}

// The goal drawer's "Linked work <n>" section (F16, legacy goalForm, line 1971, and goalWork, line 1336): one row per
// not-archived item with this goal, each a link to its drawer (#item-<id>), or the legacy empty text; "+ Project",
// "+ Routine" and "+ One-off task" for this goal; and "Link existing work…", which lists the open work and routines
// on another goal or none, by title, and links the chosen one.
export function GoalLinkedWorkSection({
  goal,
  items,
  members,
  onNewItem,
  onLinkItem,
}: {
  goal: Goal;
  items: Item[];
  members: Member[];
  onNewItem: (kind: Item["kind"]) => void;
  onLinkItem: (itemId: number) => void;
}) {
  const linkedWork = items.filter((item) => item.goalId === goal.id && !item.archived);
  const linkableWork = items
    .filter((item) => !item.archived && item.goalId !== goal.id && (!isClosedStatus(item.status) || item.kind === "routine"))
    .sort((first, second) => first.title.localeCompare(second.title));

  // Finds an owner's name, or "No owner" like the legacy mname().
  function findOwnerName(memberId: number | null): string {
    return members.find((member) => member.id === memberId)?.name ?? "No owner";
  }

  return (
    <section className="drawer-section">
      <h3>
        Linked work <span className="muted">{linkedWork.length}</span>
      </h3>
      <div className="rows">
        {linkedWork.length === 0 && <p className="muted">Nothing linked yet. Every project, routine and task should tie to a goal.</p>}
        {linkedWork.map((item) => (
          <a key={item.id} className={`row-link ${findHealthClass(item)}`} href={`#item-${item.id}`}>
            <span>
              <b>{item.title}</b>
              <br />
              <small>
                {kindLabels[item.kind]} · {findOwnerName(item.owner)} ·{" "}
                {item.kind === "routine" ? (item.cadence ? cadenceLabels[item.cadence] : "") : statusLabels[item.status]}
              </small>
            </span>
            <small>{describeRowState(item)}</small>
          </a>
        ))}
      </div>
      <div className="add-row">
        <button type="button" className="btn sm" onClick={() => onNewItem("project")}>
          + Project
        </button>
        <button type="button" className="btn sm" onClick={() => onNewItem("routine")}>
          + Routine
        </button>
        <button type="button" className="btn sm" onClick={() => onNewItem("task")}>
          + One-off task
        </button>
        <select aria-label="Link existing work…" value="" onChange={(event) => event.target.value && onLinkItem(Number(event.target.value))}>
          <option value="">Link existing work…</option>
          {linkableWork.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title} ({kindLabels[item.kind]})
            </option>
          ))}
        </select>
      </div>
    </section>
  );
}
