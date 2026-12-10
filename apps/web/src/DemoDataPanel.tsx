import { useState, type KeyboardEvent } from "react";
import type { DataExport } from "@platform/shared";
import { DeleteConfirmModal } from "./DeleteConfirmModal";

// The most DEMO rows the panel lists, like legacy (l.slice(0, 30), line 4115).
const shownRecordLimit = 30;

// The address that opens a record of each type (F49): #item-<id>, #goal-<id> or #request-<id>.
const addressPrefixes = { items: "item", goals: "goal", requests: "request" } as const;

// The DEMO panel of Settings → Data & backups (F46, legacy lines 4108-4120): the items, goals and requests labelled
// DEMO that are not deleted, each opening its record, and for the admin "Move all DEMO records to the trash" with the
// legacy confirm box. KPIs come in slice 9, so they are not listed.
export function DemoDataPanel({
  collections,
  loadError,
  isAdmin,
  onMoveAll,
}: {
  collections: DataExport["collections"] | null;
  loadError: string;
  isAdmin: boolean;
  onMoveAll: () => void;
}) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const demoRecords = collections
    ? (["items", "goals", "requests"] as const).flatMap((type) =>
        collections[type].filter((record) => record.demo).map((record) => ({ type, id: record.id, title: record.title })),
      )
    : [];

  // Closes the confirm box on Escape.
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") setConfirmOpen(false);
  }

  // Closes the confirm box and moves every DEMO record to the trash.
  function confirmMoveAll() {
    setConfirmOpen(false);
    onMoveAll();
  }

  // Draws the DEMO rows and the admin button, the empty text, or the loading line.
  function renderRecords() {
    if (loadError) {
      return (
        <p className="banner" role="alert">
          {loadError}
        </p>
      );
    }
    if (!collections) return <p className="muted">Loading…</p>;
    if (demoRecords.length === 0) {
      return <p className="muted settings-note">No records are labelled DEMO. Goals, KPIs and numbers carried over from Vector are real.</p>;
    }
    return (
      <>
        <ul className="settings-list">
          {demoRecords.slice(0, shownRecordLimit).map((record) => (
            <li key={`${record.type}-${record.id}`} className="settings-row">
              <span className="tag demo">DEMO</span>
              <span className="settings-row-text">
                <a href={`#${addressPrefixes[record.type]}-${record.id}`}>{record.title}</a>
              </span>
              <span className="tag line">{record.type}</span>
            </li>
          ))}
        </ul>
        {isAdmin && (
          <div className="add-row settings-add-row">
            <button type="button" className="btn sm danger" onClick={() => setConfirmOpen(true)}>
              Move all DEMO records to the trash
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <section className="panel settings-panel" aria-label="DEMO and placeholder data">
      <h3 className="panel-heading">
        DEMO and placeholder data <small className="muted">{collections ? `${demoRecords.length} records labelled DEMO` : ""}</small>
      </h3>
      <p className="settings-note">
        Anything labelled DEMO is example or placeholder data, not real work. Amit marks or unmarks a record from its ⋯ menu.
      </p>
      {renderRecords()}
      {confirmOpen && (
        <div onKeyDown={cancelOnEscape}>
          <div className="scrim" onClick={() => setConfirmOpen(false)} />
          <DeleteConfirmModal
            heading={`Move ${demoRecords.length} DEMO records to the trash?`}
            text="They stay in the trash for 30 days and can be restored."
            confirmLabel="Move to trash"
            onDelete={confirmMoveAll}
            onCancel={() => setConfirmOpen(false)}
          />
        </div>
      )}
    </section>
  );
}
