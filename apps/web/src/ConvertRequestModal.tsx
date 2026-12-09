import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Goal, Member, Request as PipelineRequest, RequestConvert, RequestConvertResult, Settings } from "@platform/shared";
import { convertRequest } from "./api";
import { findIndiaDay } from "./dates";
import { goalOptions, readGoalId } from "./goalOptions";
import { activityTypeOptions, listOptions, memberOptions, readCode } from "./options";

// The request types that become a project by default; the others become a one-off task (legacy ACT.convert, line 2056).
const projectRequestTypes = /video|landing|ads|event|webfix|print|deck|photo|email/;

// The template a project starts from by default, by request type, else "quick" (legacy line 2057).
const templateByRequestType: Record<string, string> = { video: "video", landing: "landing", ads: "ads", event: "event", blog: "blog", case: "blog", social: "social" };

// The content type chosen by default, by request type, else none (legacy line 2058).
const contentTypeByRequestType: Record<string, string> = {
  blog: "blog",
  case: "case_study",
  social: "social_post",
  video: "video",
  landing: "landing_page",
  email: "email",
};

// Finds the first thing to ask for before converting, with the messages of the item modal, and the field to put the
// cursor in. Returns null when nothing is missing.
function findMissing(form: FormData): { message: string; field: string } | null {
  if (!readCode(String(form.get("goalId") ?? ""))) return { message: "Pick a goal, or Ad hoc / business as usual.", field: "goalId" };
  if (!readCode(String(form.get("actType") ?? ""))) return { message: "Pick an activity type. It is what the Output dashboard counts.", field: "actType" };
  const quantity = readCode(String(form.get("qty") ?? ""));
  if (quantity !== null && !(Math.floor(Number(quantity)) >= 1)) return { message: "Quantity is a whole number, 1 or more.", field: "qty" };
  return null;
}

// Builds the convert body from the form. Empty fields are left out, never sent as null or "". The template and start
// go only with a project.
function buildConversion(form: FormData, kind: RequestConvert["kind"]): RequestConvert {
  // Reads a form field as a code, or null when it is empty.
  const readField = (name: string) => readCode(String(form.get(name) ?? ""));
  const owner = readField("owner");
  const quantity = readField("qty");
  const templateId = readField("templateId");
  const start = readField("start");
  const due = readField("due");
  const contentType = readField("contentType");
  return {
    kind,
    goalId: readGoalId(String(form.get("goalId") ?? ""))!,
    actType: readField("actType")!,
    ...(owner !== null && { owner: Number(owner) }),
    ...(kind === "project" && templateId !== null && { templateId }),
    ...(kind === "project" && start !== null && { start }),
    ...(due !== null && { due }),
    ...(contentType !== null && { contentType }),
    ...(quantity !== null && { qty: Math.floor(Number(quantity)) }),
  };
}

// The legacy "Convert to work" modal (F14, legacy ACT.convert, lines 2054-2063): a project with milestones or a one-off
// task, with the legacy defaults: the kind and template from the request type, owner = assignee, goal = the request's
// goal, due = needed by, start = today in India. Activity type and quantity are added by the spec (SPEC:519).
// "Create and link" checks the goal first with the legacy toast; the server's refusals show as toasts.
export function ConvertRequestModal({
  userId,
  request,
  members,
  settings,
  goals,
  onConverted,
  onClose,
  showToast,
}: {
  userId: number;
  request: PipelineRequest;
  members: Member[];
  settings: Settings;
  goals: Goal[];
  onConverted: (result: RequestConvertResult) => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const requestType = request.reqType ?? "";
  const [kind, setKind] = useState<RequestConvert["kind"]>(projectRequestTypes.test(requestType) ? "project" : "task");
  const [saving, setSaving] = useState(false);

  // Checks the form like the legacy page, then converts the request. The server's refusal shows as a toast.
  async function convert(event: FormEvent<HTMLFormElement>) {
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
      onConverted(await convertRequest(userId, request.id, buildConversion(form, kind)));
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
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={convert} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>Convert to work</h2>
        <p className="modal-text">{request.title}</p>
        <div className="segmented-control" role="group" aria-label="Kind">
          <button type="button" aria-pressed={kind === "project"} onClick={() => setKind("project")}>
            Project (with milestones)
          </button>
          <button type="button" aria-pressed={kind === "task"} onClick={() => setKind("task")}>
            One-off task in the work plan
          </button>
        </div>
        <div className="field-grid two">
          <label className="field">
            Owner
            <select name="owner" defaultValue={request.assignee ?? ""}>
              <option value="">No owner</option>
              {memberOptions(members, request.assignee)}
            </select>
          </label>
          <label className="field">
            Goal
            <select name="goalId" aria-label="Goal" defaultValue={request.goalId ?? ""}>
              <option value="">Choose a goal (required)</option>
              {goalOptions(goals, request.goalId)}
            </select>
          </label>
          {kind === "project" && (
            <>
              <label className="field">
                Template
                <select name="templateId" defaultValue={templateByRequestType[requestType] ?? "quick"}>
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
            </>
          )}
          <label className="field">
            Due
            <input name="due" type="date" defaultValue={request.neededBy ?? ""} />
          </label>
          <label className="field">
            Content type
            <select name="contentType" defaultValue={contentTypeByRequestType[requestType] ?? ""}>
              <option value="">Not a content piece</option>
              {listOptions(settings.contentTypes, null)}
            </select>
          </label>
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
            Create and link
          </button>
        </div>
      </form>
    </>
  );
}
