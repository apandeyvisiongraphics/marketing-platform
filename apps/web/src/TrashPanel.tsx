import type { Me, Member, Permission, TrashEntry } from "@platform/shared";
import { formatMoment } from "./dates";

// The permission that restores each type, the same as deleting it (SPEC:545). It only hides the button: the server decides.
const restorePermissions: Record<TrashEntry["type"], Permission> = { items: "delete", goals: "goals", requests: "pipeline" };

// The Trash panel of Settings → Data & backups (F46, legacy setData, line 3165): a row per record deleted in the last
// 30 days, newest first, with "<type> · deleted <time> by <name>" and "Restore" for those who may restore that type.
export function TrashPanel({
  me,
  entries,
  loadError,
  members,
  onRestore,
}: {
  me: Me;
  entries: TrashEntry[] | null;
  loadError: string;
  members: Member[];
  onRestore: (entry: TrashEntry) => void;
}) {
  // Gives the first name of whoever deleted the record, or "someone" like legacy mname.
  function findDeleterName(memberId: number): string {
    return members.find((member) => member.id === memberId)?.name ?? "someone";
  }

  // Draws the rows, the empty text, or the loading line.
  function renderEntries() {
    if (loadError) {
      return (
        <p className="banner" role="alert">
          {loadError}
        </p>
      );
    }
    if (!entries) return <p className="muted">Loading…</p>;
    if (entries.length === 0) return <p className="muted settings-note">The trash is empty.</p>;
    return (
      <ul className="settings-list">
        {entries.map((entry) => (
          <li key={`${entry.type}-${entry.id}`} className="settings-row">
            <span className="settings-row-text">
              <b>{entry.title}</b>
              <br />
              <span className="settings-code">
                {entry.type} · deleted {formatMoment(entry.at)} by {findDeleterName(entry.by)}
              </span>
            </span>
            {me.can[restorePermissions[entry.type]] && (
              <button type="button" className="link-button" onClick={() => onRestore(entry)}>
                Restore
              </button>
            )}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="panel settings-panel" aria-label="Trash">
      <h3 className="panel-heading">
        Trash <small className="muted">kept 30 days</small>
      </h3>
      {renderEntries()}
    </section>
  );
}
