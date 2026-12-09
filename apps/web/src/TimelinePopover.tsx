import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { Item, MilestoneUpdate } from "@platform/shared";
import type { TimelineMarker } from "./useTimelineDrag";

// What the popover edits: a marker of a project, or a new milestone when marker is null. day fills the date box.
export type PopoverTarget = { item: Item; marker: TimelineMarker | null; day: string; x: number; y: number };

// The widest the popover gets, to keep it inside the window.
const popoverWidth = 280;

// The Timeline popover (legacy msPop and tladd, lines 2831-2843), placed under what was clicked:
// - start or due: "<title> · Start" or "<title> · Due", the date, Save and "Open project";
// - a milestone: the title, "Milestone", "Date", "Done", Save, Remove and Open;
// - a new milestone: "Add a milestone · <title>", the name ("e.g. Design approved"), the date and Add.
// Escape or a click outside closes it. The parent saves and closes it.
export function TimelinePopover({
  target,
  onSaveDate,
  onSaveMilestone,
  onRemoveMilestone,
  onAddMilestone,
  onOpenItem,
  onClose,
}: {
  target: PopoverTarget;
  onSaveDate: (day: string) => void;
  onSaveMilestone: (changes: MilestoneUpdate, day: string) => void;
  onRemoveMilestone: () => void;
  onAddMilestone: (name: string, day: string) => void;
  onOpenItem: () => void;
  onClose: () => void;
}) {
  const { item, marker } = target;
  const milestone = marker?.kind === "milestone" ? marker.milestone : null;
  const [name, setName] = useState(milestone?.name ?? "");
  const [day, setDay] = useState(target.day);
  const [isDone, setIsDone] = useState(milestone?.done ?? false);
  const headingId = useId();
  const popover = useRef<HTMLFormElement>(null);

  // Closes the popover on Escape or on a click outside it, like the legacy closePop.
  useEffect(() => {
    // Closes on Escape.
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    // Closes on a pointer press outside the popover.
    function closeOnOutsidePress(event: PointerEvent) {
      if (!popover.current?.contains(event.target as Node)) onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeOnOutsidePress);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeOnOutsidePress);
    };
  }, [onClose]);

  // Saves what the form shows: the date of the start or due, the milestone's name, date and done, or the new milestone.
  // An emptied milestone name keeps the saved one (legacy ppsave).
  function save(event: FormEvent) {
    event.preventDefault();
    if (!marker) return onAddMilestone(name.trim(), day);
    if (!milestone) return onSaveDate(day);
    const changes: MilestoneUpdate = {};
    if (name.trim() && name.trim() !== milestone.name) changes.name = name.trim();
    if (isDone !== milestone.done) changes.done = isDone;
    onSaveMilestone(changes, day);
  }

  // Gives the heading of each form, as in the legacy popover.
  function findHeading(): string {
    if (!marker) return `Add a milestone · ${item.title}`;
    if (marker.kind === "start") return `${item.title} · Start`;
    if (marker.kind === "due") return `${item.title} · Due`;
    return item.title;
  }

  const left = Math.max(8, Math.min(target.x, window.innerWidth - popoverWidth - 8));
  return (
    <form ref={popover} className="popover" role="dialog" aria-labelledby={headingId} style={{ left, top: target.y + 6 }} onSubmit={save}>
      <h4 id={headingId}>{findHeading()}</h4>
      {!marker && (
        <input type="text" aria-label="Milestone name" placeholder="e.g. Design approved" autoFocus value={name} onChange={(event) => setName(event.target.value)} />
      )}
      {milestone && (
        <label className="field">
          Milestone
          <input type="text" autoFocus value={name} onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      {milestone ? (
        <label className="field">
          Date
          <input type="date" value={day} onChange={(event) => setDay(event.target.value)} />
        </label>
      ) : (
        <input type="date" aria-label="Date" autoFocus={marker !== null} value={day} onChange={(event) => setDay(event.target.value)} />
      )}
      {milestone && (
        <label className="popover-check">
          <input type="checkbox" checked={isDone} onChange={(event) => setIsDone(event.target.checked)} /> Done
        </label>
      )}
      <div className="popover-actions">
        <button type="submit" className="btn sm primary">
          {marker ? "Save" : "Add"}
        </button>
        {milestone && (
          <button type="button" className="btn sm danger" onClick={onRemoveMilestone}>
            Remove
          </button>
        )}
        {marker && (
          <button type="button" className="btn sm" onClick={onOpenItem}>
            {milestone ? "Open" : "Open project"}
          </button>
        )}
      </div>
    </form>
  );
}
