import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Goal, Item, ItemCreate, ItemDetail, Me, Member, Settings } from "@platform/shared";
import { createItem } from "./api";
import { findIndiaDay } from "./dates";
import { adHocGoalLabel, cadenceLabels, kindLabels } from "./itemLabels";
import { activityTypeOptions, listOptions, memberOptions } from "./options";

// The legacy example title of each kind (legacy line 2003).
const titlePlaceholders: Record<Item["kind"], string> = {
  routine: "e.g. Post 2 Instagram reels for Queen of Wraps",
  task: "e.g. Write case study for the Coca-Cola wrap",
  project: "e.g. Custom Signs Near Me website launch",
};

// Reads a form field as text, or null when it is empty.
function readText(form: FormData, name: string): string | null {
  const text = String(form.get(name) ?? "").trim();
  return text === "" ? null : text;
}

// Finds the first thing the legacy page asks for before creating (legacy lines 2014-2015 and 4308-4310),
// and the field to put the cursor in. Returns null when nothing is missing.
function findMissing(form: FormData): { message: string; field: string } | null {
  if (!readText(form, "title")) return { message: "Give it a title first.", field: "title" };
  if (!readText(form, "goalId")) return { message: "Pick a goal, or Ad hoc / business as usual.", field: "goalId" };
  if (!readText(form, "actType")) return { message: "Pick an activity type. It is what the Output dashboard counts.", field: "actType" };
  const quantity = readText(form, "qty");
  if (quantity !== null && !(Math.floor(Number(quantity)) >= 1)) return { message: "Quantity is a whole number, 1 or more.", field: "qty" };
  return null;
}

// Builds the create request from the form: the fields every kind has, plus the kind's own fields.
// The goal is Ad hoc or the goal the modal was opened for (Q55). A project sends its template only when one is chosen.
function buildItem(form: FormData, kind: Item["kind"]): ItemCreate {
  const owner = readText(form, "owner");
  const quantity = readText(form, "qty");
  const templateId = readText(form, "templateId");
  const goalId = readText(form, "goalId")!;
  return {
    kind,
    title: readText(form, "title")!,
    owner: owner === null ? null : Number(owner),
    goalId: goalId === "_adhoc" ? "_adhoc" : Number(goalId),
    type: readText(form, "type"),
    brand: readText(form, "brand"),
    actType: readText(form, "actType")!,
    qty: quantity === null ? 1 : Math.floor(Number(quantity)),
    ...(kind === "routine" && { cadence: readText(form, "cadence") as Item["cadence"], when: readText(form, "when") }),
    ...(kind === "task" && { due: readText(form, "due"), contentType: readText(form, "contentType"), publishDate: readText(form, "publishDate") }),
    ...(kind === "project" && { start: readText(form, "start"), due: readText(form, "due"), ...(templateId && { templateId }) }),
  };
}

// The fields a Kanban column's "+" button fills in (legacy onAdd, lines 2692 and 2736), as the form's select values.
export type ItemPrefill = Partial<Record<"owner" | "type" | "brand" | "goalId" | "cadence", string>>;

// The legacy "New one-off task / routine / project" modal (F2, legacy newItem, line 1999). The kind can be switched
// and the shared fields keep what was typed. The owner is you, or no one for a manager (legacy line 4586);
// others are offered only with `reassign`. A project may start from a template, which adds its milestones (legacy line 2008).
// "Create and open" saves the item and opens it in the drawer. prefill sets the first choice of some selects; a goal
// drawer's "+ Project / + Routine / + One-off task" gives presetGoal, which is added to the Goal select and picked.
export function CreateItemModal({
  userId,
  me,
  members,
  settings,
  initialKind,
  prefill,
  presetGoal,
  onCreated,
  onClose,
  showToast,
}: {
  userId: number;
  me: Me;
  members: Member[];
  settings: Settings;
  initialKind: Item["kind"];
  prefill: ItemPrefill;
  presetGoal?: Goal;
  onCreated: (item: ItemDetail) => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [kind, setKind] = useState(initialKind);
  const [saving, setSaving] = useState(false);
  const owners = me.can.reassign ? members : members.filter((member) => member.id === me.memberId);

  // Checks the form like the legacy page, then creates the item. The server's refusal shows as a toast.
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const missing = findMissing(form);
    if (missing) {
      (event.currentTarget.elements.namedItem(missing.field) as HTMLElement).focus();
      showToast(missing.message);
      return;
    }
    setSaving(true);
    try {
      onCreated(await createItem(userId, buildItem(form, kind)));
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
        <h2 id={headingId}>New {kindLabels[kind].toLowerCase()}</h2>
        <div className="segmented-control" role="group" aria-label="Kind">
          {(["routine", "task", "project"] as const).map((choice) => (
            <button key={choice} type="button" aria-pressed={kind === choice} onClick={() => setKind(choice)}>
              {kindLabels[choice]}
            </button>
          ))}
        </div>
        <label className="field">
          Title
          <input name="title" type="text" placeholder={titlePlaceholders[kind]} autoFocus />
        </label>
        <div className="field-grid two">
          <label className="field">
            Owner
            <select name="owner" defaultValue={prefill.owner ?? (me.mgr ? "" : String(me.memberId))}>
              <option value="">No owner</option>
              {memberOptions(owners, null)}
            </select>
          </label>
          <label className="field">
            Goal
            <select name="goalId" defaultValue={presetGoal ? String(presetGoal.id) : (prefill.goalId ?? "")}>
              <option value="">Choose a goal (required)</option>
              <option value="_adhoc">{adHocGoalLabel}</option>
              {presetGoal && <option value={presetGoal.id}>{presetGoal.title}</option>}
            </select>
          </label>
          <label className="field">
            Work type
            <select name="type" defaultValue={prefill.type ?? ""}>
              <option value="">No work type</option>
              {listOptions(settings.workTypes, null)}
            </select>
          </label>
          <label className="field">
            Brand
            <select name="brand" defaultValue={prefill.brand ?? ""}>
              <option value="">No brand</option>
              {listOptions(settings.brands, null)}
            </select>
          </label>
          {kind === "routine" && (
            <>
              <label className="field">
                Cadence
                <select name="cadence" defaultValue={prefill.cadence ?? "weekly"}>
                  {Object.entries(cadenceLabels).map(([cadence, label]) => (
                    <option key={cadence} value={cadence}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                When
                <input name="when" type="text" placeholder="e.g. Every Monday" />
              </label>
            </>
          )}
          {kind === "task" && (
            <>
              <label className="field">
                Due
                <input name="due" type="date" />
              </label>
              <label className="field">
                Content type
                <select name="contentType">
                  <option value="">Not a content piece</option>
                  {listOptions(settings.contentTypes, null)}
                </select>
              </label>
              <label className="field">
                Publish date
                <input name="publishDate" type="date" />
              </label>
            </>
          )}
          {kind === "project" && (
            <>
              <label className="field">
                Template
                <select name="templateId">
                  <option value="">No template</option>
                  {settings.templates.map((template) => (
                    <option key={template.id} value={template.id}>
                      {template.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Start
                <input name="start" type="date" defaultValue={findIndiaDay()} />
              </label>
              <label className="field">
                Due
                <input name="due" type="date" />
              </label>
            </>
          )}
          <label className="field">
            <span>
              Activity type <span className="hint required">required</span>
            </span>
            <select name="actType" defaultValue="">
              <option value="">Choose an activity type</option>
              {activityTypeOptions(settings.activityTypes, null)}
            </select>
          </label>
          <label className="field">
            <span>
              Quantity <span className="hint">batch count, e.g. 18 posts</span>
            </span>
            <input name="qty" type="number" min="1" step="1" placeholder="1" />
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
