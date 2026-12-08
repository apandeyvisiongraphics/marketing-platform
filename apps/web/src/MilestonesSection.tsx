import { useState, type FocusEvent, type KeyboardEvent } from "react";
import type { Item, Milestone, MilestoneCreate, MilestoneUpdate, Template } from "@platform/shared";
import { findIndiaDay } from "./dates";

// The drawer's "Milestones" section of a project (F11, legacy msSec, line 1858): one row per milestone with Done,
// its name and date, and remove; a row to add one; and "Apply a template…" with, when the project has a start and an
// undated milestone, "Date the undated milestones from the start date". A missed date shows red.
// Each change answers whether the server saved it; the server decides who may change what, and which dates may move.
// The drawer decides whether a new date saves or opens the request modal; the section is redrawn after either.
export function MilestonesSection({
  item,
  templates,
  canEdit,
  onAdd,
  onUpdate,
  onChangeDate,
  onRemove,
}: {
  item: Item;
  templates: Template[];
  canEdit: boolean;
  onAdd: (body: MilestoneCreate) => Promise<boolean>;
  onUpdate: (milestoneId: number, changes: MilestoneUpdate) => Promise<boolean>;
  onChangeDate: (milestone: Milestone, day: string) => void;
  onRemove: (milestoneId: number) => void;
}) {
  const [newName, setNewName] = useState("");
  const [newDate, setNewDate] = useState("");
  const [templateCode, setTemplateCode] = useState("");
  const today = findIndiaDay();
  const hasUndated = item.milestones.some((milestone) => milestone.date === null);

  // Adds the typed milestone with its date, if any, and empties the boxes once it is saved (legacy msadd).
  async function addTypedMilestone() {
    const name = newName.trim();
    if (!name) return;
    if (await onAdd({ name, date: newDate === "" ? null : newDate })) {
      setNewName("");
      setNewDate("");
    }
  }

  // Adds the typed milestone when Enter is pressed in the name box (legacy line 1855).
  function addOnEnter(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== "Enter") return;
    event.preventDefault();
    addTypedMilestone();
  }

  // Adds the chosen template's milestones next to the existing ones (legacy tplapply); nothing happens without a choice.
  async function applyTemplate() {
    if (templateCode === "") return;
    if (await onAdd({ templateId: templateCode })) setTemplateCode("");
  }

  // Renames a milestone when its name is left changed; an empty name goes back to the saved one.
  function saveName(event: FocusEvent<HTMLInputElement>, milestone: Milestone) {
    const name = event.target.value.trim();
    event.target.value = name || milestone.name;
    if (name && name !== milestone.name) onUpdate(milestone.id, { name });
  }

  // Passes a milestone's new date on when it is left changed; an empty day clears it.
  function saveDate(event: FocusEvent<HTMLInputElement>, milestone: Milestone) {
    if (event.target.value !== (milestone.date ?? "")) onChangeDate(milestone, event.target.value);
  }

  // Draws one milestone row. Done, the name and the date are redrawn when their saved value changes.
  function renderRow(milestone: Milestone) {
    const isPast = !milestone.done && milestone.date !== null && milestone.date < today;
    return (
      <li key={milestone.id} className={`milestone-row${isPast ? " past" : ""}${milestone.done ? " done" : ""}`}>
        <input
          key={String(milestone.done)}
          type="checkbox"
          aria-label="Done"
          defaultChecked={milestone.done}
          disabled={!canEdit}
          onChange={(event) => onUpdate(milestone.id, { done: event.target.checked })}
        />
        <input
          key={milestone.name}
          className="inline-text"
          type="text"
          aria-label="Milestone name"
          defaultValue={milestone.name}
          readOnly={!canEdit}
          onBlur={(event) => saveName(event, milestone)}
        />
        <input key={milestone.date} type="date" aria-label="Date" defaultValue={milestone.date ?? ""} readOnly={!canEdit} onBlur={(event) => saveDate(event, milestone)} />
        {canEdit ? (
          <button type="button" className="link-button danger" aria-label="Remove milestone" onClick={() => onRemove(milestone.id)}>
            ×
          </button>
        ) : (
          <span />
        )}
      </li>
    );
  }

  return (
    <section className="drawer-section" aria-label="Milestones">
      <h3>Milestones</h3>
      {item.milestones.length > 0 ? (
        <ul className="milestone-list">{item.milestones.map(renderRow)}</ul>
      ) : (
        <p className="muted section-note">No milestones yet. Apply a template or add your own.</p>
      )}
      {canEdit && (
        <>
          <div className="add-row">
            <input
              type="text"
              aria-label="New milestone"
              placeholder="New milestone (e.g. Go-live)"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              onKeyDown={addOnEnter}
            />
            <input type="date" aria-label="Milestone date" value={newDate} onChange={(event) => setNewDate(event.target.value)} />
            <button type="button" className="btn sm" onClick={addTypedMilestone}>
              Add
            </button>
          </div>
          <div className="add-row">
            <select aria-label="Template" value={templateCode} onChange={(event) => setTemplateCode(event.target.value)}>
              <option value="">Apply a template…</option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name} ({template.ms.length} milestones)
                </option>
              ))}
            </select>
            <button type="button" className="btn sm" onClick={applyTemplate}>
              Apply
            </button>
            {hasUndated && item.start && (
              <button type="button" className="btn sm" onClick={() => onAdd({ fromStart: true })}>
                Date the undated milestones from the start date
              </button>
            )}
          </div>
        </>
      )}
    </section>
  );
}
