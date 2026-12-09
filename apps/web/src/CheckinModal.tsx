import { useId, useState, type FormEvent } from "react";
import type { Health, Item } from "@platform/shared";
import { healthLabels } from "./itemLabels";

// The modal after a card is dropped on At risk, Blocked or Late (legacy boardCheckin, line 2365): it asks what is
// wrong and checks the item in for today. Enter submits. onSend answers whether the server took it; it stays open after a refusal.
export function CheckinModal({
  item,
  light,
  onSend,
  onCancel,
}: {
  item: Item;
  light: Health;
  onSend: (note: string) => Promise<boolean>;
  onCancel: () => void;
}) {
  const headingId = useId();
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const label = healthLabels[light];

  // Asks for the comment first, then sends the check-in (legacy ckdgo, line 2369).
  async function send(event: FormEvent) {
    event.preventDefault();
    if (!note.trim()) {
      setError(`Add a comment for ${label}.`);
      return;
    }
    setSending(true);
    const saved = await onSend(note);
    if (!saved) setSending(false);
  }

  return (
    <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={send}>
      <h2 id={headingId}>Check in: {label}</h2>
      <p className="modal-text">{item.title} · this counts as today's check-in.</p>
      <label className="field">
        What is wrong, what you need and from whom
        <input
          type="text"
          placeholder={`Required for ${label}. Type @ to tag someone.`}
          value={note}
          autoFocus
          onChange={(event) => {
            setNote(event.target.value);
            setError("");
          }}
        />
      </label>
      <p className="field-error" role="alert">
        {error}
      </p>
      <div className="modal-actions">
        <button type="button" className="btn" onClick={onCancel}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={sending}>
          Check in
        </button>
      </div>
    </form>
  );
}
