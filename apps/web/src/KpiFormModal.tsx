import { useId, useState, type FormEvent, type KeyboardEvent } from "react";
import type { Kpi, KpiCreate, KpiUpdate, ListValue, Member } from "@platform/shared";
import { createKpi, updateKpi } from "./api";
import { kpiGroups } from "./kpiNumbers";
import { listOptions, memberOptions, readCode } from "./options";

// The units with their legacy names (legacy kForm, line 3053).
const unitLabels: [Kpi["unit"], string][] = [
  ["#", "Count"],
  ["$", "Dollars"],
  ["%", "Percent"],
  ["dec", "Score (1 decimal)"],
  ["x", "Multiple (x)"],
  ["d", "Days"],
];

// The levels with their legacy names.
const levelLabels: [Kpi["level"], string][] = [
  ["company", "Company"],
  ["brand", "Brand"],
  ["employee", "Employee"],
];

// The Marketing Desk numbers an automatic KPI can show, for the "Edit KPI" form ("" is a typed KPI).
const automaticLabels: [NonNullable<Kpi["auto"]> | "", string][] = [
  ["", "No (values are typed)"],
  ["ontime", "On-time delivery %"],
  ["turnaround", "Request turnaround (days)"],
  ["checkin", "Check-in rate %"],
  ["routines", "Routines done %"],
  ["published", "Content published"],
  ["requests", "New requests"],
];

// Trims a typed text, null when nothing is left.
function readTrimmedText(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

// Reads the form's fields as the KPI to save, the name trimmed. The brand and person count only for their level; an
// empty target or source is null.
function readKpiFields(form: FormData): KpiCreate {
  const level = String(form.get("level")) as Kpi["level"];
  const target = String(form.get("target") ?? "");
  const member = String(form.get("member") ?? "");
  return {
    name: String(form.get("name") ?? "").trim(),
    group: String(form.get("group")) as KpiCreate["group"],
    unit: String(form.get("unit")) as Kpi["unit"],
    target: target === "" ? null : Number(target),
    dir: String(form.get("dir")) as Kpi["dir"],
    source: readTrimmedText(String(form.get("source") ?? "")),
    headline: form.get("headline") === "on",
    level,
    brand: level === "brand" ? readCode(String(form.get("brand") ?? "")) : null,
    member: level === "employee" && member !== "" ? Number(member) : null,
    archived: form.get("archived") === "on",
  };
}

// Keeps only the fields that differ from the saved KPI, so an edit sends just what changed.
function findChanges(kpi: Kpi, fields: KpiCreate & { auto: Kpi["auto"] }): KpiUpdate {
  return Object.fromEntries(Object.entries(fields).filter(([field, value]) => value !== kpi[field as keyof Kpi])) as KpiUpdate;
}

// The legacy "New KPI" / "Edit KPI" form (legacy kForm, lines 3049-3073, admin only): "Name", "Group", "Unit",
// "Level", "Brand (brand level)", "Person (employee level)", "Target (monthly)", "Better when", "Source",
// "Headline tile", and when editing "Archived" and "Calculated from Marketing Desk" (new: automatic KPIs are made
// here). "Save" adds the KPI with every field, or sends only the changed fields; the server checks the rules and a
// refusal shows its message as a toast.
export function KpiFormModal({
  userId,
  kpi,
  brands,
  members,
  onSaved,
  onClose,
  showToast,
}: {
  userId: number;
  kpi: Kpi | null;
  brands: ListValue[];
  members: Member[];
  onSaved: () => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const headingId = useId();
  const [saving, setSaving] = useState(false);
  const group = kpi?.group ?? kpiGroups[0];

  // Adds or changes the KPI, then tells the page; a refusal shows the server's message.
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fields = readKpiFields(form);
    setSaving(true);
    try {
      if (!kpi) await createKpi(userId, fields);
      else {
        const changes = findChanges(kpi, { ...fields, auto: (readCode(String(form.get("auto") ?? "")) as Kpi["auto"]) ?? null });
        if (Object.keys(changes).length > 0) await updateKpi(userId, kpi.id, changes);
      }
      onSaved();
    } catch (error) {
      showToast((error as Error).message);
      setSaving(false);
    }
  }

  // Closes the form with Escape, like the legacy page.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <form className="modal" role="dialog" aria-modal="true" aria-labelledby={headingId} onSubmit={save} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>{kpi ? "Edit KPI" : "New KPI"}</h2>
        <div className="field-grid two">
          <label className="field full">
            Name
            <input name="name" type="text" defaultValue={kpi?.name ?? ""} autoFocus />
          </label>
          <label className="field">
            Group
            <select name="group" defaultValue={group}>
              {kpiGroups.map((value) => (
                <option key={value}>{value}</option>
              ))}
              {!(kpiGroups as readonly string[]).includes(group) && <option>{group}</option>}
            </select>
          </label>
          <label className="field">
            Unit
            <select name="unit" defaultValue={kpi?.unit ?? "#"}>
              {unitLabels.map(([unit, label]) => (
                <option key={unit} value={unit}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Level
            <select name="level" defaultValue={kpi?.level ?? "company"}>
              {levelLabels.map(([level, label]) => (
                <option key={level} value={level}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Brand (brand level)
            <select name="brand" defaultValue={kpi?.brand ?? ""}>
              <option value="">Choose</option>
              {listOptions(brands, kpi?.brand ?? null)}
            </select>
          </label>
          <label className="field">
            Person (employee level)
            <select name="member" defaultValue={kpi?.member ?? ""}>
              <option value="">Choose</option>
              {memberOptions(members, kpi?.member ?? null)}
            </select>
          </label>
          <label className="field">
            Target (monthly)
            <input name="target" type="number" step="any" defaultValue={kpi?.target ?? ""} />
          </label>
          <label className="field">
            Better when
            <select name="dir" defaultValue={kpi?.dir ?? "up"}>
              <option value="up">Higher</option>
              <option value="down">Lower</option>
            </select>
          </label>
          <label className="field full">
            Source
            <input name="source" type="text" defaultValue={kpi?.source ?? ""} placeholder="e.g. Google Ads, GA4, Semrush" />
          </label>
          {kpi && (
            <label className="field full">
              Calculated from Marketing Desk
              <select name="auto" defaultValue={kpi.auto ?? ""}>
                {automaticLabels.map(([automatic, label]) => (
                  <option key={automatic} value={automatic}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="check-label">
            <input name="headline" type="checkbox" defaultChecked={kpi?.headline ?? false} /> Headline tile
          </label>
          {kpi && (
            <label className="check-label">
              <input name="archived" type="checkbox" defaultChecked={kpi.archived} /> Archived
            </label>
          )}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            Save
          </button>
        </div>
      </form>
    </>
  );
}
