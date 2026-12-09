import { useState, type HTMLAttributes } from "react";
import type { Health, Item, Member } from "@platform/shared";
import { CardUpdateBox } from "./CardUpdateBox";
import { countDaysUntil, findPeriodKey, formatDayMonth, isCheckedInToday } from "./dates";
import { cadenceLabels, priorityLabels, routineStateLabels, statusLabels } from "./itemLabels";
import { findNextMilestone } from "./ItemListTable";
import { showMentionsAsNames } from "./RichTextField";
import { findRoutineState } from "./routineLog";

// How much of the last check-in note a card shows (legacy cpCard, line 5182).
const noteLength = 110;

// The legacy indicator icons (legacy IND, line 5171): details, files and links, comments.
export const indicatorPaths = {
  details: "M5 6h14M5 11h14M5 16h9",
  files: "M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7L9.7 17a1.7 1.7 0 0 1-2.4-2.4l7.4-7.4",
  comments: "M4 5h16v11H9l-5 4z",
};

// Draws one indicator: its icon, titled with what it counts, and the count when there is one (legacy inds, line 5177).
export function renderIndicator(title: string, path: string, count: number | null) {
  return (
    <span className="indicator" title={title}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={path} />
      </svg>
      {count}
    </span>
  );
}

// Tells whether work is still open: not closed and not dropped (legacy isOpen, line 1314).
function isOpenItem(item: Item): boolean {
  return item.status !== "done" && item.status !== "dropped";
}

// Gives the status text: a routine's "<Cadence> · <state this period>", else the status (legacy cpCard, line 5181).
function describeStatus(item: Item): string {
  if (item.kind !== "routine") return statusLabels[item.status];
  const state = findRoutineState(item, findPeriodKey(item.cadence ?? "daily"));
  return `${item.cadence ? cadenceLabels[item.cadence] : "Routine"} · ${routineStateLabels[state]}`;
}

// Draws the due chip, "8-Dec", red with "Past its date" when open work is late, amber within 3 days (legacy dueChip, line 4959).
function renderDueChip(item: Item) {
  if (item.kind === "routine" || !item.due) return null;
  const daysLeft = countDaysUntil(item.due);
  const isOpen = isOpenItem(item);
  const isLate = isOpen && daysLeft < 0;
  const urgency = isLate ? " late" : isOpen && daysLeft <= 3 ? " soon" : "";
  return (
    <span className={`due${urgency}`} title={isLate ? "Past its date" : undefined}>
      {formatDayMonth(item.due)}
    </span>
  );
}

// Draws the last check-in line: its light and the note with names for mentions, cut at 110 characters, for open work
// that is not a routine.
function renderLastCheck(item: Item, members: Member[]) {
  const note = item.lastCheck && showMentionsAsNames(item.lastCheck.note, members).replace(/\s+/g, " ").trim();
  if (item.kind === "routine" || !item.lastCheck || !note || item.status === "done") return null;
  return (
    <p className="card-line">
      <i className={`light health-${item.lastCheck.h}`} aria-hidden="true" />
      <span>{note.length > noteLength ? `${note.slice(0, noteLength)}…` : note}</span>
    </p>
  );
}

// One Kanban card (legacy cpCard override, lines 5180-5193): the ≡ handle, a priority edge, the tick, the title, and chips
// for priority, status and owner (the grouped one hidden), due date, sub-tasks, "Waiting on N", indicators, the project's
// next milestone, the last check-in line, the initiative, and for open work I may edit (not routines) the "Post today's
// update" button with its inline box (legacy line 5192). A click on the card opens it in the drawer.
export function KanbanCard({
  item,
  groupBy,
  members,
  openWaitedOn,
  canEdit,
  isDragged,
  handleProps,
  onOpen,
  onToggleDone,
  onPostUpdate,
  showToast,
}: {
  item: Item;
  groupBy: string;
  members: Member[];
  openWaitedOn: Item[];
  canEdit: boolean;
  isDragged: boolean;
  handleProps: HTMLAttributes<HTMLSpanElement>;
  onOpen: () => void;
  onToggleDone: () => void;
  onPostUpdate: (light: Health, note: string) => Promise<boolean>;
  showToast: (message: string) => void;
}) {
  const [isUpdating, setIsUpdating] = useState(false);
  const canPostUpdate = item.kind !== "routine" && isOpenItem(item) && canEdit;
  const isDone = item.kind === "routine" ? findRoutineState(item, findPeriodKey(item.cadence ?? "daily")) === "done" : item.status === "done";
  const ownerName = members.find((member) => member.id === item.owner)?.name;
  const subtasksDone = item.subtasks.filter((subtask) => subtask.done).length;
  const nextMilestone = item.kind === "project" ? findNextMilestone(item) : null;
  return (
    <article data-card-id={item.id} className={`kanban-card${isDone ? " is-closed" : ""}${isDragged ? " dragging" : ""}`} onClick={onOpen}>
      <span
        className="grip"
        role="button"
        tabIndex={0}
        data-handle-id={item.id}
        aria-label={`Move ${item.title}. Drag, or use the arrow keys.`}
        title="Drag to move"
        onClick={(event) => event.stopPropagation()}
        {...handleProps}
      >
        ≡
      </span>
      <span className={`edge p-${item.priority}`} aria-hidden="true" />
      <button
        type="button"
        className={`tick${isDone ? " on" : ""}`}
        aria-pressed={isDone}
        aria-label={`${isDone ? "Mark not done" : "Mark done"}: ${item.title}`}
        disabled={!canEdit}
        onClick={(event) => {
          event.stopPropagation();
          onToggleDone();
        }}
      />
      <div className="card-body">
        <button type="button" className="card-title">{item.title}</button>
        <div className="card-meta">
          {groupBy !== "priority" && <span className={`pri p-${item.priority}`}>{priorityLabels[item.priority]}</span>}
          {groupBy !== "status" && <span>{describeStatus(item)}</span>}
          {groupBy !== "owner" && <span className={ownerName ? undefined : "muted"}>{ownerName ?? "No owner"}</span>}
          {renderDueChip(item)}
          {item.subtasks.length > 0 && (
            <span title="Sub-tasks done">
              ☑ {subtasksDone}/{item.subtasks.length}
            </span>
          )}
          {openWaitedOn.length > 0 && isOpenItem(item) && (
            <span className="tag line" title={`Waiting on: ${openWaitedOn.map((other) => other.title).join(", ")}`}>
              ⛓ Waiting on {openWaitedOn.length}
            </span>
          )}
          {item.desc.trim() && renderIndicator("Details", indicatorPaths.details, null)}
          {item.attachmentCount > 0 && renderIndicator("Files and links", indicatorPaths.files, item.attachmentCount)}
          {item.commentCount > 0 && renderIndicator("Comments", indicatorPaths.comments, item.commentCount)}
        </div>
        {nextMilestone && (
          <p className="card-line">
            Next: {nextMilestone.name} · {formatDayMonth(nextMilestone.date!)}
          </p>
        )}
        {renderLastCheck(item, members)}
        {(item.initId || canPostUpdate) && (
          <div className="card-foot">
            <span>{item.initId}</span>
            {canPostUpdate && (
              <button
                type="button"
                className="card-post"
                aria-expanded={isUpdating}
                onClick={(event) => {
                  event.stopPropagation();
                  setIsUpdating(!isUpdating);
                }}
              >
                {isCheckedInToday(item) ? "Updated today" : "Post today's update"}
              </button>
            )}
          </div>
        )}
        {canPostUpdate && isUpdating && (
          <CardUpdateBox
            onPost={async (light, note) => {
              const saved = await onPostUpdate(light, note);
              if (saved) setIsUpdating(false);
              return saved;
            }}
            onCancel={() => setIsUpdating(false)}
            showToast={showToast}
          />
        )}
      </div>
    </article>
  );
}
