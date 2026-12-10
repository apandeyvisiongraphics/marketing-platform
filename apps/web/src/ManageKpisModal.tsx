import { useId, type KeyboardEvent } from "react";
import type { Kpi } from "@platform/shared";

// The legacy "Manage KPIs" dialog (legacy ACT.kmanage, lines 3044-3047, admin only): its help text, one button per
// KPI in order, archived ones included, each with its group and the "Headline", "Automatic" and "Archived" tags;
// "Close", and "+ Add KPI" for the "New KPI" form. A KPI's button opens its "Edit KPI" form.
export function ManageKpisModal({
  kpis,
  onEdit,
  onAdd,
  onClose,
}: {
  kpis: Kpi[];
  onEdit: (kpi: Kpi) => void;
  onAdd: () => void;
  onClose: () => void;
}) {
  const headingId = useId();

  // Closes the dialog with Escape, like the legacy page.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>Manage KPIs</h2>
        <p className="modal-text">Click a KPI to edit its target, unit, source or group. Headline KPIs show as tiles at the top.</p>
        <ul className="settings-list kpi-manage-list">
          {kpis.map((kpi) => (
            <li key={kpi.id} className={`settings-row${kpi.archived ? " hidden-value" : ""}`}>
              <button type="button" className="link-button settings-row-text" onClick={() => onEdit(kpi)}>
                {kpi.name}
              </button>
              <span className="tag">{kpi.group}</span>
              {kpi.headline && <span className="tag accent">Headline</span>}
              {kpi.auto !== null && <span className="tag info">Automatic</span>}
              {kpi.archived && <span className="tag line">Archived</span>}
            </li>
          ))}
        </ul>
        <div className="modal-actions">
          <button type="button" className="btn" autoFocus onClick={onClose}>
            Close
          </button>
          <button type="button" className="btn primary" onClick={onAdd}>
            + Add KPI
          </button>
        </div>
      </div>
    </>
  );
}
