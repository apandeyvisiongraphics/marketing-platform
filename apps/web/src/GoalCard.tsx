import type { Goal, Member } from "@platform/shared";
import type { CardDragState } from "./KanbanBoard";
import { formatMetricValue, goalStatusLabels } from "./goalLabels";
import { findInitials } from "./ReviewQueueCard";

// One Goals board card (lean card, legacy line 4737, slice 6 brief section 6): the ≡ handle, a status edge, the title,
// "<metric name or Target>" and "<current> / <target>" when a target is set, the progress bar, the owner's avatar and
// "<status>[ · <n>%]". Achieved goals show as closed. A click on the card, or on its title button named by the goal
// title, opens the goal drawer, like the item and request cards.
export function GoalCard({
  goal,
  progress,
  members,
  dragState,
  onOpen,
}: {
  goal: Goal;
  progress: number | null;
  members: Member[];
  dragState: CardDragState;
  onOpen: () => void;
}) {
  const owner = members.find((member) => member.id === goal.owner);
  const { metric } = goal;
  return (
    <article
      data-card-id={goal.id}
      className={`kanban-card without-tick${goal.gstatus === "done" ? " is-closed" : ""}${dragState.isDragged ? " dragging" : ""}`}
      onClick={onOpen}
    >
      <span
        className="grip"
        role="button"
        tabIndex={0}
        data-handle-id={goal.id}
        aria-label={`Move ${goal.title}. Drag, or use the arrow keys.`}
        title="Drag to move"
        onClick={(event) => event.stopPropagation()}
        {...dragState.handleProps}
      >
        ≡
      </span>
      <span className={`edge g-${goal.gstatus}`} aria-hidden="true" />
      <div className="card-body">
        <button type="button" className="card-title">
          {goal.title}
        </button>
        {metric.target ? (
          <p className="card-line goal-metric">
            <span>{metric.name || "Target"}</span>
            <span>
              {formatMetricValue(metric.current, metric.unit)} / {formatMetricValue(metric.target, metric.unit)}
            </span>
          </p>
        ) : null}
        <span className="progress-bar" aria-hidden="true">
          <i style={{ width: `${progress ?? 0}%` }} />
        </span>
        <div className="card-foot">
          <span className="avatar" style={{ background: owner?.color ?? "#626265" }} title={owner?.name ?? "No owner"}>
            {owner ? findInitials(owner.name) : "–"}
          </span>
          <span>
            {goalStatusLabels[goal.gstatus]}
            {progress !== null && ` · ${progress}%`}
          </span>
        </div>
      </div>
    </article>
  );
}
