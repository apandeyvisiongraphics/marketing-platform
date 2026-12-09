import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Goal, Item, ItemBulkUpdate, Member, Settings } from "@platform/shared";
import { findQuickDay, formatDay, quickDueChoices } from "./dates";
import { findGoalName, goalOptions, readGoalId } from "./goalOptions";
import { countItems, priorityLabels, statusLabels } from "./itemLabels";
import { listOptions, memberOptions } from "./options";

// The select value that means "leave this field as it is", and the one that means "clear it" (legacy "__" and "__x").
const noChange = "__";
const removeValue = "__x";

// The bulk changes, one value per field, as the selects and the due field hold them.
type BulkFields = { status: string; priority: string; owner: string; type: string; brand: string; goalId: string; due: string; removeDue: boolean };

// The fields as the modal opens: every select on "No change" and no due date.
const untouchedFields: BulkFields = {
  status: noChange,
  priority: noChange,
  owner: noChange,
  type: noChange,
  brand: noChange,
  goalId: noChange,
  due: "",
  removeDue: false,
};

// Turns a select value into a change: undefined for no change, null for remove, else the value itself.
function readChoice(value: string): string | null | undefined {
  if (value === noChange) return undefined;
  return value === removeValue ? null : value;
}

// Builds the changes to send from the fields, leaving out every field set to "No change" (legacy bulkVals, line 2634).
function buildChanges(fields: BulkFields): ItemBulkUpdate["changes"] {
  const changes: ItemBulkUpdate["changes"] = {};
  if (fields.status !== noChange) changes.status = fields.status as Item["status"];
  if (fields.priority !== noChange) changes.priority = fields.priority as Item["priority"];
  const owner = readChoice(fields.owner);
  if (owner !== undefined) changes.owner = owner === null ? null : Number(owner);
  if (fields.removeDue) changes.due = null;
  else if (fields.due) changes.due = fields.due;
  const type = readChoice(fields.type);
  if (type !== undefined) changes.type = type;
  const brand = readChoice(fields.brand);
  if (brand !== undefined) changes.brand = brand;
  if (fields.goalId !== noChange) changes.goalId = readGoalId(fields.goalId)!;
  return changes;
}

// Writes the preview line, "Will change: Status → Approved & closed · Owner → Asha" or "Nothing will change yet."
// (legacy bulkSum, line 2635). A removed value shows as "none".
function describeChanges(changes: ItemBulkUpdate["changes"], members: Member[], settings: Settings, goals: Goal[]): string {
  const parts: string[] = [];
  if (changes.status) parts.push(`Status → ${statusLabels[changes.status]}`);
  if (changes.priority) parts.push(`Priority → ${priorityLabels[changes.priority]}`);
  if (changes.owner !== undefined) parts.push(`Owner → ${members.find((member) => member.id === changes.owner)?.name ?? "none"}`);
  if (changes.due !== undefined) parts.push(`Due → ${changes.due ? formatDay(changes.due) : "none"}`);
  if (changes.type !== undefined) parts.push(`Work type → ${settings.workTypes.find((value) => value.id === changes.type)?.name ?? "none"}`);
  if (changes.brand !== undefined) parts.push(`Brand → ${settings.brands.find((value) => value.id === changes.brand)?.name ?? "none"}`);
  if (changes.goalId) parts.push(`Goal → ${findGoalName(goals, changes.goalId)}`);
  return parts.length ? `Will change: ${parts.join(" · ")}` : "Nothing will change yet.";
}

// The legacy "Bulk edit <n items>" modal (F30, legacy ACT.bulk, lines 2622-2633). Every select starts on "No change".
// Goal offers Ad hoc and the goals but no "Remove goal", as every item needs one. Nothing picked gives "Pick at least one
// change.". onApply answers whether the server took the changes; the modal stays open when it did not.
export function BulkEditModal({
  selectedCount,
  members,
  settings,
  goals,
  onApply,
  onClose,
  showToast,
}: {
  selectedCount: number;
  members: Member[];
  settings: Settings;
  goals: Goal[];
  onApply: (changes: ItemBulkUpdate["changes"]) => Promise<boolean>;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [fields, setFields] = useState<BulkFields>(untouchedFields);
  const [sending, setSending] = useState(false);
  const changes = buildChanges(fields);

  // Changes one field and keeps the others.
  function setField<Key extends keyof BulkFields>(key: Key, value: BulkFields[Key]) {
    setFields((current) => ({ ...current, [key]: value }));
  }

  // Sends the changes, or asks for one when none is picked.
  async function apply(event: FormEvent) {
    event.preventDefault();
    if (Object.keys(changes).length === 0) {
      showToast("Pick at least one change.");
      return;
    }
    setSending(true);
    await onApply(changes);
    setSending(false);
  }

  // Closes the modal with Escape, like the legacy page.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  const quickChoices = quickDueChoices.filter((quick) => quick.choice !== "clear");
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={apply} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>Bulk edit {countItems(selectedCount)}</h2>
        <div className="field-grid two">
          <label className="field">
            Status
            <select value={fields.status} onChange={(event) => setField("status", event.target.value)}>
              <option value={noChange}>No change</option>
              {Object.entries(statusLabels).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Priority
            <select value={fields.priority} onChange={(event) => setField("priority", event.target.value)}>
              <option value={noChange}>No change</option>
              {Object.entries(priorityLabels).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Owner
            <select value={fields.owner} onChange={(event) => setField("owner", event.target.value)}>
              <option value={noChange}>No change</option>
              <option value={removeValue}>Remove owner</option>
              {memberOptions(members, null)}
            </select>
          </label>
          <div className="field">
            <label htmlFor={`${headingId}-due`}>Due</label>
            <input id={`${headingId}-due`} type="date" value={fields.due} disabled={fields.removeDue} onChange={(event) => setField("due", event.target.value)} />
            <span className="quick-dates">
              {quickChoices.map((quick) => (
                <button key={quick.choice} type="button" disabled={fields.removeDue} onClick={() => setField("due", findQuickDay(quick.choice))}>
                  {quick.label}
                </button>
              ))}
              <label>
                <input type="checkbox" checked={fields.removeDue} onChange={(event) => setField("removeDue", event.target.checked)} /> Remove due date
              </label>
            </span>
          </div>
          <label className="field">
            Work type
            <select value={fields.type} onChange={(event) => setField("type", event.target.value)}>
              <option value={noChange}>No change</option>
              <option value={removeValue}>Remove work type</option>
              {listOptions(settings.workTypes, null)}
            </select>
          </label>
          <label className="field">
            Brand
            <select value={fields.brand} onChange={(event) => setField("brand", event.target.value)}>
              <option value={noChange}>No change</option>
              <option value={removeValue}>Remove brand</option>
              {listOptions(settings.brands, null)}
            </select>
          </label>
          <label className="field full">
            Goal
            <select aria-label="Goal" value={fields.goalId} onChange={(event) => setField("goalId", event.target.value)}>
              <option value={noChange}>No change</option>
              {goalOptions(goals, null)}
            </select>
          </label>
        </div>
        <p className="muted modal-text" aria-live="polite">
          {describeChanges(changes, members, settings, goals)}
        </p>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={sending}>
            Apply to {countItems(selectedCount)}
          </button>
        </div>
      </form>
    </>
  );
}
