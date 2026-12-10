import { useId } from "react";

// The legacy delete confirm box (F28, legacy ACT.del and confirmBox, lines 1790 and 1423), with the heading and text
// its caller gives: records ask "Delete this?" and comments "Delete this comment?" (F17). Items leave out legacy's
// "restore it from Settings → Data & backups", a screen that comes in slice 8; requests keep the full legacy text
// (slice 5 brief, decision 4). Its caller's scrim and Escape cancel it.
export function DeleteConfirmModal({
  heading,
  text,
  onDelete,
  onCancel,
}: {
  heading: string;
  text: string;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const headingId = useId();
  return (
    <div className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId}>
      <h2 id={headingId}>{heading}</h2>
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
