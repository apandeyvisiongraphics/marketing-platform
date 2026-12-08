import { Fragment, useEffect, useRef, useState, type FocusEvent, type KeyboardEvent, type PointerEvent } from "react";
import type { Item, Member, Subtask, SubtaskUpdate } from "@platform/shared";
import { findIndiaDay, findQuickDay, formatDay, quickDueChoices } from "./dates";
import { memberOptions } from "./options";

// The quick due dates of a sub-task: Today, Friday and Next week (legacy cp-subq, line 4924).
const subtaskQuickChoices = quickDueChoices.filter(({ choice }) => choice === "today" || choice === "friday" || choice === "nextWeek");

// Lists the sub-tasks as legacy shows them (legacy cpSubsOrdered, line 4908): open ones first, then done ones,
// each group in its saved order.
function orderForDisplay(subtasks: Subtask[]): Subtask[] {
  return [...subtasks.filter((subtask) => !subtask.done), ...subtasks.filter((subtask) => subtask.done)];
}

// The drawer's "Sub-tasks" section (F12, legacy subsSec as redone at line 4909): "done/all" with a progress bar,
// one row per sub-task with a ≡ handle (drag it, or use the arrow keys on it, to re-order), a tick, and a button
// that opens the sub-task to rename it, set its owner and due date, or remove it. New sub-tasks are added with Enter.
// Each change answers whether the server saved it; the server decides who may change what. resetCount is the drawer's
// count of refusals, so a refusal redraws the open sub-task's fields with the saved values.
export function SubtasksSection({
  item,
  members,
  canEdit,
  resetCount,
  onAdd,
  onUpdate,
  onRemove,
  onReorder,
}: {
  item: Item;
  members: Member[];
  canEdit: boolean;
  resetCount: number;
  onAdd: (text: string) => Promise<boolean>;
  onUpdate: (subtaskId: number, changes: SubtaskUpdate) => Promise<boolean>;
  onRemove: (subtaskId: number) => void;
  onReorder: (ids: number[]) => Promise<boolean>;
}) {
  const [newText, setNewText] = useState("");
  const [openSubtaskId, setOpenSubtaskId] = useState<number | null>(null);
  // The sub-task being dragged and the place among the others it would take if dropped now.
  const [drag, setDrag] = useState<{ subtaskId: number; place: number } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const newTextRef = useRef<HTMLInputElement>(null);
  // The handle to focus again once a re-order by arrow keys is saved and the rows are redrawn.
  const handleToRefocus = useRef<number | null>(null);
  const ordered = orderForDisplay(item.subtasks);
  const doneCount = ordered.filter((subtask) => subtask.done).length;
  const others = drag ? ordered.filter((subtask) => subtask.id !== drag.subtaskId) : ordered;
  const today = findIndiaDay();

  // Puts the focus back on the moved sub-task's handle once the new order is drawn, like legacy (line 5297).
  useEffect(() => {
    if (handleToRefocus.current === null) return;
    listRef.current?.querySelector<HTMLElement>(`[data-handle-id="${handleToRefocus.current}"]`)?.focus();
    handleToRefocus.current = null;
  }, [item.subtasks]);

  // Adds the typed sub-task, empties the box once it is saved and keeps the cursor there for the next one.
  async function addTypedSubtask() {
    const text = newText.trim();
    if (!text) return;
    if (await onAdd(text)) setNewText("");
    newTextRef.current?.focus();
  }

  // Adds the typed sub-task when Enter is pressed in the box (legacy line 1855).
  function addOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addTypedSubtask();
  }

  // Puts a sub-task at a new place among the others and saves every sub-task in the new order, when it changed.
  function moveSubtask(subtaskId: number, place: number) {
    const ids = ordered.map((subtask) => subtask.id).filter((id) => id !== subtaskId);
    ids.splice(place, 0, subtaskId);
    if (ids.some((id, position) => id !== ordered[position].id)) onReorder(ids);
  }

  // Counts the rows, other than the dragged one, whose middle is above the pointer: the place a drop would give.
  function findDropPlace(pointerY: number, subtaskId: number): number {
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-subtask-id]") ?? []);
    return rows
      .filter((row) => Number(row.dataset.subtaskId) !== subtaskId)
      .filter((row) => {
        const box = row.getBoundingClientRect();
        return pointerY > box.top + box.height / 2;
      }).length;
  }

  // Starts dragging a sub-task by its handle; the handle keeps the pointer until it is let go.
  function startDrag(event: PointerEvent<HTMLSpanElement>, subtaskId: number) {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ subtaskId, place: findDropPlace(event.clientY, subtaskId) });
  }

  // Moves the drop marker while a sub-task is dragged.
  function followDrag(event: PointerEvent<HTMLSpanElement>) {
    if (drag) setDrag({ subtaskId: drag.subtaskId, place: findDropPlace(event.clientY, drag.subtaskId) });
  }

  // Drops the dragged sub-task at the marker and saves the new order.
  function endDrag() {
    if (!drag) return;
    moveSubtask(drag.subtaskId, drag.place);
    setDrag(null);
  }

  // Moves a sub-task one place up or down with the arrow keys on its handle (legacy line 5291).
  function moveWithArrowKeys(event: KeyboardEvent<HTMLSpanElement>, subtaskId: number) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const place = ordered.findIndex((subtask) => subtask.id === subtaskId) + (event.key === "ArrowUp" ? -1 : 1);
    if (place < 0 || place >= ordered.length) return;
    handleToRefocus.current = subtaskId;
    moveSubtask(subtaskId, place);
  }

  // Renames a sub-task when its text is left changed; an empty text goes back to the saved one.
  function saveText(event: FocusEvent<HTMLInputElement>, subtask: Subtask) {
    const text = event.target.value.trim();
    event.target.value = text || subtask.text;
    if (text && text !== subtask.text) onUpdate(subtask.id, { text });
  }

  // Saves a new due date of a sub-task; an empty day clears it.
  function saveDue(subtask: Subtask, day: string) {
    if (day !== (subtask.due ?? "")) onUpdate(subtask.id, { due: day === "" ? null : day });
  }

  // Closes the open sub-task and removes it, like legacy subdel (line 4927).
  function removeSubtask(subtaskId: number) {
    setOpenSubtaskId(null);
    onRemove(subtaskId);
  }

  // Draws one sub-task row: handle, tick, and the button that opens it, with its state, owner and due date.
  function renderRow(subtask: Subtask) {
    const isLate = subtask.due !== null && !subtask.done && subtask.due < today;
    const ownerName = members.find((member) => member.id === subtask.owner)?.name;
    return (
      <div data-subtask-id={subtask.id} className={`subtask-row${subtask.done ? " done" : ""}${drag?.subtaskId === subtask.id ? " dragging" : ""}`}>
        {canEdit ? (
          <span
            className="grip"
            role="button"
            tabIndex={0}
            data-handle-id={subtask.id}
            title="Drag to re-order"
            aria-label={`Drag to re-order: ${subtask.text}`}
            onPointerDown={(event) => startDrag(event, subtask.id)}
            onPointerMove={followDrag}
            onPointerUp={endDrag}
            onPointerCancel={() => setDrag(null)}
            onKeyDown={(event) => moveWithArrowKeys(event, subtask.id)}
          >
            ≡
          </span>
        ) : (
          <span />
        )}
        <button
          type="button"
          className={`tick${subtask.done ? " on" : ""}`}
          aria-pressed={subtask.done}
          aria-label={`${subtask.done ? "Reopen" : "Done"}: ${subtask.text}`}
          disabled={!canEdit}
          onClick={() => onUpdate(subtask.id, { done: !subtask.done })}
        />
        <button
          type="button"
          className="subtask-open"
          aria-expanded={openSubtaskId === subtask.id}
          onClick={() => setOpenSubtaskId(openSubtaskId === subtask.id ? null : subtask.id)}
        >
          <span className="subtask-title">{subtask.text}</span>
          <span className="subtask-meta">
            <span className="subtask-state">{subtask.done ? "Done" : "To do"}</span>
            {ownerName && <span>{ownerName}</span>}
            {subtask.due && <span className={isLate ? "late" : undefined}>{formatDay(subtask.due)}</span>}
          </span>
        </button>
        <span className="chevron" aria-hidden="true">
          ›
        </span>
      </div>
    );
  }

  // Draws the open sub-task (legacy cp-subpanel, line 4920): its text, Done, owner, due date with quick dates,
  // and "Remove sub-task". Each field is redrawn when its saved value changes or a change is refused.
  function renderOpenSubtask(subtask: Subtask) {
    return (
      <div className="subtask-panel" role="dialog" aria-label="Sub-task">
        <label className="field">
          Sub-task
          <input key={`${resetCount}-${subtask.text}`} type="text" defaultValue={subtask.text} readOnly={!canEdit} onBlur={(event) => saveText(event, subtask)} />
        </label>
        <label className="check-field">
          <input key={`${resetCount}-${subtask.done}`} type="checkbox" defaultChecked={subtask.done} disabled={!canEdit} onChange={(event) => onUpdate(subtask.id, { done: event.target.checked })} /> Done
        </label>
        <div className="field-grid two">
          <label className="field">
            Owner
            <select
              key={`${resetCount}-${subtask.owner}`}
              defaultValue={subtask.owner ?? ""}
              disabled={!canEdit}
              onChange={(event) => onUpdate(subtask.id, { owner: event.target.value === "" ? null : Number(event.target.value) })}
            >
              <option value="">No owner</option>
              {memberOptions(members, subtask.owner)}
            </select>
          </label>
          <div className="field">
            <label className="field">
              Due date
              <input key={`${resetCount}-${subtask.due}`} type="date" defaultValue={subtask.due ?? ""} readOnly={!canEdit} onBlur={(event) => saveDue(subtask, event.target.value)} />
            </label>
            {canEdit && (
              <span className="quick-dates" role="group" aria-label="Quick dates">
                {subtaskQuickChoices.map(({ choice, label }) => (
                  <button key={choice} type="button" onClick={() => saveDue(subtask, findQuickDay(choice))}>
                    {label}
                  </button>
                ))}
              </span>
            )}
          </div>
        </div>
        <div className="button-line">
          {canEdit && (
            <button type="button" className="btn sm danger" onClick={() => removeSubtask(subtask.id)}>
              Remove sub-task
            </button>
          )}
          <button type="button" className="btn sm" onClick={() => setOpenSubtaskId(null)}>
            Close
          </button>
        </div>
      </div>
    );
  }

  return (
    <section className="drawer-section" aria-label="Sub-tasks">
      <h3>
        Sub-tasks{" "}
        <span className="section-count">
          {doneCount}/{ordered.length} done
        </span>
      </h3>
      {ordered.length > 0 && (
        <div className="progress-bar">
          <i style={{ width: `${Math.round((doneCount / ordered.length) * 100)}%` }} />
        </div>
      )}
      <div ref={listRef} className="subtask-list">
        {ordered.map((subtask) => (
          <Fragment key={subtask.id}>
            {drag && subtask.id !== drag.subtaskId && others.indexOf(subtask) === drag.place && <div className="subtask-drop" />}
            {renderRow(subtask)}
            {openSubtaskId === subtask.id && renderOpenSubtask(subtask)}
          </Fragment>
        ))}
        {drag && drag.place === others.length && <div className="subtask-drop" />}
      </div>
      {canEdit && (
        <div className="add-row">
          <input
            ref={newTextRef}
            type="text"
            aria-label="New sub-task"
            placeholder="Add a sub-task and press Enter"
            value={newText}
            onChange={(event) => setNewText(event.target.value)}
            onKeyDown={addOnEnter}
          />
          <button type="button" className="btn sm" onClick={addTypedSubtask}>
            Add
          </button>
        </div>
      )}
    </section>
  );
}
