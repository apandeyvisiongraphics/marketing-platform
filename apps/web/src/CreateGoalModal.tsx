import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Goal, GoalCreate, Member, QuarterSetting } from "@platform/shared";
import { createGoal } from "./api";
import { memberOptions, readCode } from "./options";

// Builds the create request from the form; no owner is left out.
function buildGoal(form: FormData): GoalCreate {
  const owner = readCode(String(form.get("owner") ?? ""));
  return { title: readCode(String(form.get("title") ?? ""))!, quarter: String(form.get("quarter")), ...(owner === null ? {} : { owner: Number(owner) }) };
}

// The legacy "New goal" modal (F15, legacy ACT.newgoal, lines 2027-2032): "Goal", "Quarter" (quarters not archived,
// starting on the given one) and "Owner" (starting on the signed-in member). An empty title says "Name the goal first."
// in the modal and sends nothing; "Create and open" adds the goal, and a refusal shows the server's message as a toast.
export function CreateGoalModal({
  userId,
  ownMemberId,
  members,
  quarters,
  startQuarter,
  onCreated,
  onClose,
  showToast,
}: {
  userId: number;
  ownMemberId: number;
  members: Member[];
  quarters: QuarterSetting[];
  startQuarter: string;
  onCreated: (goal: Goal) => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [saving, setSaving] = useState(false);
  const [titleError, setTitleError] = useState("");

  // Checks the title like the legacy page, then adds the goal.
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!readCode(String(form.get("title") ?? ""))) {
      (event.currentTarget.elements.namedItem("title") as HTMLElement).focus();
      setTitleError("Name the goal first.");
      return;
    }
    setTitleError("");
    setSaving(true);
    try {
      onCreated(await createGoal(userId, buildGoal(form)));
    } catch (error) {
      showToast((error as Error).message);
      setSaving(false);
    }
  }

  // Closes the modal with Escape, like the legacy page.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={create} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>New goal</h2>
        <label className="field">
          Goal
          <input name="title" type="text" placeholder="e.g. Raise qualified leads to 2,500 in 6 months" autoFocus />
        </label>
        {titleError && (
          <p className="field-error" role="alert">
            {titleError}
          </p>
        )}
        <div className="field-grid two">
          <label className="field">
            Quarter
            <select name="quarter" defaultValue={startQuarter}>
              {quarters
                .filter((quarter) => !quarter.archived)
                .map((quarter) => (
                  <option key={quarter.id} value={quarter.id}>
                    {quarter.id}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            Owner
            <select name="owner" defaultValue={ownMemberId}>
              <option value="">No owner</option>
              {memberOptions(members, ownMemberId)}
            </select>
          </label>
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            Create and open
          </button>
        </div>
      </form>
    </>
  );
}
