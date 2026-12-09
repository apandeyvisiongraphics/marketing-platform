import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Me, Member, Request as PipelineRequest, RequestCreate, Settings } from "@platform/shared";
import { createRequest } from "./api";
import { adHocGoalLabel, priorityLabels } from "./itemLabels";
import { listOptions, memberOptions, readCode } from "./options";
import { RichTextField, storeMentionsAsIds } from "./RichTextField";

// Builds the create request from the form. Empty fields are left out as null; the purpose keeps @Name mentions
// as @{memberId}, and the details arrive already stored that way from their field.
function buildRequest(form: FormData, details: string, members: Member[]): RequestCreate {
  // Reads a form field as a code, or null when it is empty.
  const readField = (name: string) => readCode(String(form.get(name) ?? ""));
  const assignee = readField("assignee");
  return {
    title: readField("title")!,
    reqType: readField("reqType"),
    brand: readField("brand"),
    requester: readField("requester"),
    account: readField("account"),
    neededBy: readField("neededBy"),
    priority: readField("priority") as PipelineRequest["priority"],
    assignee: assignee === null ? null : Number(assignee),
    goalId: readField("goalId") === "_adhoc" ? "_adhoc" : null,
    purpose: storeMentionsAsIds(String(form.get("purpose") ?? ""), members),
    details,
  };
}

// The legacy "New marketing work request" modal (F13, legacy ACT.newreq, lines 2036-2046). Anyone may add a request,
// with any assignee. An empty title gives the legacy toast and no request; "Add to pipeline" saves it, and the page
// shows "Added to the pipeline" and opens the drawer. The details offer @ mentions like the drawer.
export function CreateRequestModal({
  userId,
  me,
  members,
  settings,
  onCreated,
  onClose,
  showToast,
}: {
  userId: number;
  me: Me;
  members: Member[];
  settings: Settings;
  onCreated: (request: PipelineRequest) => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [details, setDetails] = useState("");
  const [saving, setSaving] = useState(false);

  // Checks the title like the legacy page, then adds the request. The server's refusal shows as a toast.
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!readCode(String(form.get("title") ?? ""))) {
      (event.currentTarget.elements.namedItem("title") as HTMLElement).focus();
      showToast("Say what is needed first.");
      return;
    }
    setSaving(true);
    try {
      onCreated(await createRequest(userId, buildRequest(form, details, members)));
    } catch (error) {
      showToast((error as Error).message);
      setSaving(false);
    }
  }

  // Closes the modal with Escape, like the legacy page. Escape inside the @ picker only closes the picker.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={create} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>New marketing work request</h2>
        <label className="field">
          What is needed
          <input name="title" type="text" placeholder="e.g. 30-second video for the Northville fleet wrap" autoFocus />
        </label>
        <div className="field-grid two">
          <label className="field">
            Request type
            <select name="reqType" defaultValue="">
              <option value="">Choose a type</option>
              {listOptions(settings.requestTypes, null)}
            </select>
          </label>
          <label className="field">
            Brand
            <select name="brand" defaultValue="">
              <option value="">No brand</option>
              {listOptions(settings.brands, null)}
            </select>
          </label>
          <label className="field">
            Requested by
            <input name="requester" type="text" placeholder="Sales rep name" />
          </label>
          <label className="field">
            Customer / account
            <input name="account" type="text" />
          </label>
          <label className="field">
            Needed by
            <input name="neededBy" type="date" />
          </label>
          <label className="field">
            Priority
            <select name="priority" defaultValue="medium">
              {Object.entries(priorityLabels).map(([priority, label]) => (
                <option key={priority} value={priority}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Assign to
            <select name="assignee" defaultValue="">
              <option value="">Not assigned yet</option>
              {memberOptions(members, null)}
            </select>
          </label>
          <label className="field">
            Goal
            <select name="goalId" defaultValue="">
              <option value="">No goal</option>
              <option value="_adhoc">{adHocGoalLabel}</option>
            </select>
          </label>
        </div>
        <label className="field">
          Purpose and audience
          <textarea name="purpose" placeholder="Why is this needed? Who will see it?" />
        </label>
        <RichTextField
          label="Details and specs"
          value={details}
          placeholder="Sizes, length, channels, copy points, examples, links"
          members={members}
          myMemberId={me.memberId!}
          readOnly={false}
          onSave={setDetails}
        />
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            Add to pipeline
          </button>
        </div>
      </form>
    </>
  );
}
