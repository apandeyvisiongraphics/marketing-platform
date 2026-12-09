import type { MouseEvent, PointerEvent } from "react";
import type { Item, Member } from "@platform/shared";
import { formatDay } from "./dates";
import { findProgress, findNextMilestone } from "./ItemListTable";
import { statusLabels } from "./itemLabels";
import { findHealthClass } from "./ReviewQueuePage";
import { findPercent, type TimelineRange } from "./timelineRange";
import { findMarkerId, type TimelineMarker } from "./useTimelineDrag";

// The pointer handlers and click useTimelineDrag gives each marker.
type MarkerProps = {
  onPointerDown: (event: PointerEvent<HTMLElement>) => void;
  onPointerMove: (event: PointerEvent<HTMLElement>) => void;
  onPointerUp: (event: PointerEvent<HTMLElement>) => void;
  onPointerCancel: () => void;
  onClick: (event: MouseEvent<HTMLElement>) => void;
};

// How long a milestone label may be in the Months zoom before it is cut (legacy line 2795).
const longestLabel = 18;

// One project row of the Timeline (legacy lines 2789-2799): the name cell, the start-to-due bar filled to the progress,
// the start, milestone and due markers, the next milestone's label (every label in the Weeks zoom), "No dates yet · set a
// start date" for a project without dates, and "+ Milestone". A click on an empty spot of the row asks to add a milestone there.
export function TimelineRow({
  item,
  range,
  isWeekZoom,
  members,
  today,
  preview,
  buildMarkerProps,
  onOpenItem,
  onAddMilestone,
  onClickEmptySpot,
}: {
  item: Item;
  range: TimelineRange;
  isWeekZoom: boolean;
  members: Member[];
  today: string;
  preview: { markerId: string; day: string } | null;
  buildMarkerProps: (item: Item, marker: TimelineMarker) => MarkerProps;
  onOpenItem: (itemId: number) => void;
  onAddMilestone: (item: Item, x: number, y: number) => void;
  onClickEmptySpot: (item: Item, event: MouseEvent<HTMLElement>) => void;
}) {
  const progress = findProgress(item) ?? 0;
  const ownerName = members.find((member) => member.id === item.owner)?.name ?? "No owner";
  const undatedCount = item.milestones.filter((milestone) => milestone.date === null).length;
  const nextMilestone = findNextMilestone(item);
  const hasDates = item.start !== null || item.due !== null || item.milestones.some((milestone) => milestone.date !== null);

  // Draws one marker as a button named by its legacy title; while it is dragged it sits on the new day and shows it.
  function renderMarker(marker: TimelineMarker, day: string, className: string, title: string) {
    const isDragged = preview?.markerId === findMarkerId(item, marker);
    return (
      <button
        type="button"
        className={`mk${className}`}
        style={{ left: findPercent(range, isDragged ? preview!.day : day) }}
        title={title}
        aria-label={title}
        data-tip={isDragged ? formatDay(preview!.day) : undefined}
        {...buildMarkerProps(item, marker)}
      />
    );
  }

  // Draws a milestone's marker, done or past, and its label when it is the next one or the zoom is Weeks.
  function renderMilestone(milestone: Item["milestones"][number]) {
    if (!milestone.date) return null;
    const className = milestone.done ? " done" : milestone.date < today ? " past" : "";
    const title = `${milestone.name} · ${formatDay(milestone.date)}${milestone.done ? " · done" : ""}. Drag to move, click to edit.`;
    const showsLabel = isWeekZoom || nextMilestone?.id === milestone.id;
    const label = !isWeekZoom && milestone.name.length > longestLabel ? `${milestone.name.slice(0, longestLabel - 1)}…` : milestone.name;
    return (
      <span key={milestone.id}>
        {renderMarker({ kind: "milestone", milestone }, milestone.date, className, title)}
        {showsLabel && (
          <span className="mk-l" style={{ left: findPercent(range, milestone.date) }}>
            {label}
          </span>
        )}
      </span>
    );
  }

  // Asks to add a milestone with no date from the "+ Milestone" button, with the popover under it.
  function addFromButton(event: MouseEvent<HTMLButtonElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    onAddMilestone(item, box.left, box.bottom);
  }

  return (
    <div className="tl-row">
      <button type="button" className={`tl-name ${findHealthClass(item)}`} onClick={() => onOpenItem(item.id)}>
        <b>{item.title}</b>
        <small>
          {ownerName} · {statusLabels[item.status]} · {progress}%{undatedCount > 0 && ` · ${undatedCount} undated`}
        </small>
      </button>
      <div className={`tl-cell ${findHealthClass(item)}`} data-timeline-row onClick={(event) => onClickEmptySpot(item, event)}>
        {item.start && item.due && item.due >= item.start && (
          <div
            className="gbar"
            role="img"
            style={{ left: findPercent(range, item.start), width: `calc(${findPercent(range, item.due)} - ${findPercent(range, item.start)})` }}
            title={`${formatDay(item.start)} to ${formatDay(item.due)} · ${progress}% done`}
            aria-label={`${formatDay(item.start)} to ${formatDay(item.due)} · ${progress}% done`}
          >
            <i style={{ width: `${progress}%` }} />
          </div>
        )}
        {!hasDates && (
          <button type="button" className="tl-add tl-no-dates" onClick={() => onOpenItem(item.id)}>
            No dates yet · set a start date
          </button>
        )}
        {item.start && renderMarker({ kind: "start" }, item.start, " start", `Start ${formatDay(item.start)}. Drag to move.`)}
        {item.milestones.map(renderMilestone)}
        {item.due && renderMarker({ kind: "due" }, item.due, " due", `Due ${formatDay(item.due)}. Drag to move.`)}
        <button type="button" className="tl-add" aria-label={`+ Milestone · ${item.title}`} onClick={addFromButton}>
          + Milestone
        </button>
      </div>
    </div>
  );
}
