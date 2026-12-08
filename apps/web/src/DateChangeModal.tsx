import { useId, useState, type FormEvent } from "react";
import type { Item, Milestone } from "@platform/shared";
import { formatDay } from "./dates";

// The item dates that move by reason or request without a milestone: the due date and the publish date.
export type ItemDateField = "due" | "publishDate";

// The set date the modal moves: the due date, the publish date, or one milestone's date.
export type DateTarget = { field: ItemDateField } | { field: "milestone"; milestone: Milestone };

// Names the date and gives its value now: words for headings ("the due date"), the label before the dates
// (legacy askDate, line 4161, "Milestone date (<name>)"; the name keeps its capitals) and the day it moves from.
function describeTarget(item: Item, target: DateTarget): { words: string; label: string | null; from: string } {
  if (target.field === "milestone") {
    const label = `Milestone date (${target.milestone.name})`;
    return { words: `milestone date (${target.milestone.name})`, label, from: target.milestone.date! };
  }
  if (target.field === "publishDate") return { words: "publish date", label: "Publish date", from: item.publishDate! };
  return { words: "due date", label: null, from: item.due! };
}

// The modal that moves a date which is already set (F19). With `dates` it is legacy dueChange (line 3421):
// "Change the due date" with a required reason and the green or red marker note. Without it, it is the legacy
// request (lines 3811 and 4161): "Request a new due date", "Request a new publish date" or "Request a new milestone
// date (<name>)", which an approver decides on. It has no scrim or Escape of its own: the drawer's scrim and Escape cancel it, as in the legacy page.
// onSend answers whether the server took it; the modal stays open after a refusal.
export function DateChangeModal({
  item,
  target,
  to,
  canChangeDirectly,
  onSend,
  onCancel,
  showToast,
}: {
  item: Item;
  target: DateTarget;
  to: string;
  canChangeDirectly: boolean;
  onSend: (reason: string) => Promise<boolean>;
  onCancel: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const { words, label, from } = describeTarget(item, target);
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
      <h2 id={headingId}>{canChangeDirectly ? `Change the ${words}` : `Request a new ${words}`}</h2>
      <p className="modal-text">
        {item.title}
        <br />
        {!canChangeDirectly && label && `${label}: `}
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
      {canChangeDirectly && target.field === "due" && (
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
