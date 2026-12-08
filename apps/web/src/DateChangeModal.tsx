import { useId, useState, type FormEvent } from "react";
import type { DateChange, Item } from "@platform/shared";
import { formatDay } from "./dates";

// How each movable date is named in the modal: in headings ("the due date") and before the dates (legacy askDate, line 4151).
const dateNames: Record<DateChange["field"], { words: string; label: string | null }> = {
  due: { words: "due date", label: null },
  publishDate: { words: "publish date", label: "Publish date" },
};

// The modal that moves a date which is already set (F19). With `dates` it is legacy dueChange (line 3421):
// "Change the due date" with a required reason and the green or red marker note. Without it, it is the legacy
// request (lines 3811 and 4151): "Request a new due date" or "Request a new publish date", which an approver
// decides on. It has no scrim or Escape of its own: the drawer's scrim and Escape cancel it, as in the legacy page.
// onSend answers whether the server took it; the modal stays open after a refusal.
export function DateChangeModal({
  item,
  field,
  to,
  canChangeDirectly,
  onSend,
  onCancel,
  showToast,
}: {
  item: Item;
  field: DateChange["field"];
  to: string;
  canChangeDirectly: boolean;
  onSend: (reason: string) => Promise<boolean>;
  onCancel: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const from = item[field]!;
  const name = dateNames[field];
  const firstDue = item.dueOrig ?? from;

  // Sends the change or the request, or asks for the reason first like the legacy page.
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim()) {
      showToast("Add a reason for the new date.");
      return;
    }
    setSending(true);
    await onSend(reason.trim());
    setSending(false);
  }

  return (
    <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={send}>
      <h2 id={headingId}>{canChangeDirectly ? `Change the ${name.words}` : `Request a new ${name.words}`}</h2>
      <p className="modal-text">
        {item.title}
        <br />
        {!canChangeDirectly && name.label && `${name.label}: `}
        {formatDay(from)} → <b>{formatDay(to)}</b> ({to < from ? "earlier" : "later"})
      </p>
      <label className="field">
        Reason (required)
        <textarea
          rows={3}
          placeholder={canChangeDirectly ? "Why is the date moving?" : "Why does the date need to move?"}
          value={reason}
          autoFocus
          onChange={(event) => setReason(event.target.value)}
        />
      </label>
      {canChangeDirectly && field === "due" && (
        <p className="muted modal-note">
          The date gets a {to < firstDue ? "light green" : "light red"} marker until the task is closed, and the change shows in the weekly report.
        </p>
      )}
      {!canChangeDirectly && <p className="muted modal-note">Priyanka or Amit approves or declines. The date stays as it is until then.</p>}
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={sending}>
          {canChangeDirectly ? "Change date" : "Send request"}
        </button>
      </div>
    </form>
  );
}
