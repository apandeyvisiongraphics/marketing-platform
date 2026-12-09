import { useRef, useState, type MouseEvent, type PointerEvent } from "react";
import type { Item, Milestone } from "@platform/shared";
import { findDayAtFraction, type TimelineRange } from "./timelineRange";

// A marker on a timeline row: the start, the due date, or one milestone.
export type TimelineMarker = { kind: "start" } | { kind: "due" } | { kind: "milestone"; milestone: Milestone };

// A pointer that went down on a marker: where it started, the row it moves along, and the day it points at.
type PointerStart = { markerId: string; pointerId: number; startX: number; rowBox: DOMRect; day: string; isDragging: boolean };

// How far a pointer moves before a marker drag starts (legacy pointermove, line 2812).
const startPixels = 5;

// Gives a marker's id, unique on the page: "<item id>:start", "<item id>:due" or "<item id>:<milestone id>".
export function findMarkerId(item: Item, marker: TimelineMarker): string {
  return `${item.id}:${marker.kind === "milestone" ? marker.milestone.id : marker.kind}`;
}

// The timeline marker drag (legacy lines 2806-2829, pattern of useKanbanDrag): pointer events with pointer capture,
// starting after 5 px, the marker following the pointer along its row with the day shown above it. A drop calls onDrop with
// the new day; a click that did not drag calls onClick (the keyboard opens the same popover, where the date can be typed).
// canMove refuses a viewer: the marker stays put and the click still opens the popover.
export function useTimelineDrag({
  range,
  canMove,
  onDrop,
  onClick,
}: {
  range: TimelineRange;
  canMove: (item: Item) => boolean;
  onDrop: (item: Item, marker: TimelineMarker, day: string) => void;
  onClick: (item: Item, marker: TimelineMarker, x: number, y: number) => void;
}) {
  const [preview, setPreview] = useState<{ markerId: string; day: string } | null>(null);
  const pointerStart = useRef<PointerStart | null>(null);
  const justDragged = useRef(false);

  // Gives the pointer handlers and the click of one marker.
  function buildMarkerProps(item: Item, marker: TimelineMarker) {
    const markerId = findMarkerId(item, marker);

    // Remembers where the pointer went down and on which row; a right click is ignored.
    function startPointer(event: PointerEvent<HTMLElement>) {
      if (event.button > 0) return;
      const row = event.currentTarget.closest<HTMLElement>("[data-timeline-row]");
      if (!row) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      pointerStart.current = { markerId, pointerId: event.pointerId, startX: event.clientX, rowBox: row.getBoundingClientRect(), day: "", isDragging: false };
    }

    // Moves the marker with the pointer once it passed 5 px, if the person may change the project.
    function movePointer(event: PointerEvent<HTMLElement>) {
      const start = pointerStart.current;
      if (!start || start.pointerId !== event.pointerId) return;
      if (!start.isDragging && Math.abs(event.clientX - start.startX) < startPixels) return;
      if (!canMove(item)) return;
      start.isDragging = true;
      start.day = findDayAtFraction(range, (event.clientX - start.rowBox.left) / start.rowBox.width);
      setPreview({ markerId, day: start.day });
    }

    // Ends the drag: a moved marker drops on its new day, and the click that follows is skipped.
    function endPointer(event: PointerEvent<HTMLElement>) {
      const start = pointerStart.current;
      if (!start || start.pointerId !== event.pointerId) return;
      pointerStart.current = null;
      setPreview(null);
      if (!start.isDragging) return;
      justDragged.current = true;
      onDrop(item, marker, start.day);
    }

    // Stops a drag the browser cancelled, leaving the marker where it was.
    function cancelPointer() {
      pointerStart.current = null;
      setPreview(null);
    }

    // Opens the marker's popover under it, unless this click ends a drag.
    function clickMarker(event: MouseEvent<HTMLElement>) {
      if (justDragged.current) {
        justDragged.current = false;
        return;
      }
      const box = event.currentTarget.getBoundingClientRect();
      onClick(item, marker, box.left, box.bottom);
    }

    return { onPointerDown: startPointer, onPointerMove: movePointer, onPointerUp: endPointer, onPointerCancel: cancelPointer, onClick: clickMarker };
  }

  return { preview, buildMarkerProps };
}
