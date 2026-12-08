import { useId, useState, type FormEvent } from "react";
import type { Item } from "@platform/shared";
import { formatDay } from "./dates";

// The legacy "Decline the date change" modal (F19, legacy drno, line 3831) with an optional note for the person
// who asked. A publish date request says the publish date stays, where legacy wrongly names the due date.
// The drawer's scrim and Escape cancel it. onDecline answers whether the server took it.
export function DeclineDateModal({
  item,
  requesterName,
  onDecline,
  onCancel,
}: {
  item: Item;
  requesterName: string;
  onDecline: (note: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const headingId = useId();
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const request = item.dueReq!;

  // Declines the request with the note, keeping the button disabled until the server answers.
  async function decline(event: FormEvent) {
    event.preventDefault();
    setSending(true);
    await onDecline(note.trim());
    setSending(false);
  }

  return (
    <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={decline}>
      <h2 id={headingId}>Decline the date change</h2>
      <p className="modal-text">
        {request.field === "due"
          ? `${item.title} stays due ${formatDay(item.due)}.`
          : `${item.title} keeps its ${(request.label ?? "date").toLowerCase()} ${formatDay(request.from)}.`}
      </p>
      <label className="field">
        Note for {requesterName}
        <textarea rows={2} placeholder="Optional" value={note} autoFocus onChange={(event) => setNote(event.target.value)} />
      </label>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={sending}>
          Decline
        </button>
      </div>
    </form>
  );
}
