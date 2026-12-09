import { useId } from "react";

// The legacy "Delete this?" confirm box (F28, legacy ACT.del and confirmBox, lines 1790 and 1423), with the text
// its caller gives: items leave out legacy's "restore it from Settings → Data & backups", a screen that comes in
// slice 8; requests keep the full legacy text (slice 5 brief, decision 4). The drawer's scrim and Escape cancel it.
export function DeleteConfirmModal({ text, onDelete, onCancel }: { text: string; onDelete: () => void; onCancel: () => void }) {
  const headingId = useId();
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
      <h2 id={headingId}>Delete this?</h2>
      <p className="modal-text">{text}</p>
      <div className="modal-actions">
        <button type="button" className="btn" autoFocus onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn dark" onClick={onDelete}>
          Delete
        </button>
      </div>
    </div>
  );
}
