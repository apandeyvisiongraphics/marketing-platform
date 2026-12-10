import { useState } from "react";
import type { Settings } from "@platform/shared";
import { saveCheckinSettings } from "./api";
import { WeekdayChoice } from "./WeekdayChoice";

// The "Daily check-in" panel of the Check-in tab (F44, legacy setCheckin, lines 3127-3130): the due time in India time,
// the check-in days and the legacy note. "Save check-in settings" sends both. Someone who is not the admin sees the
// fields disabled and no button (brief decision 16).
export function CheckinSettingsPanel({
  userId,
  checkin,
  canEdit,
  onSave,
}: {
  userId: number;
  checkin: Settings["checkin"];
  canEdit: boolean;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const [due, setDue] = useState(checkin.due);
  const [days, setDays] = useState(checkin.days);

  return (
    <section className="panel settings-panel" aria-label="Daily check-in">
      <h3 className="panel-heading">Daily check-in</h3>
      <div className="field-grid two">
        <label className="field">
          Due time (India time)
          <input type="time" value={due} disabled={!canEdit} onChange={(event) => setDue(event.target.value)} />
        </label>
        <div className="field">
          Check-in days
          <WeekdayChoice label="Check-in days" days={days} disabled={!canEdit} onChange={setDays} />
        </div>
      </div>
      <p className="muted settings-note">
        6:00 PM India time is about 7:30 AM in Detroit (8:30 AM during US daylight saving), so the day's check-ins are ready when Amit starts.
      </p>
      {canEdit && (
        <div className="settings-add-row">
          <button type="button" className="btn primary" onClick={() => onSave(() => saveCheckinSettings(userId, { due, days }), "Check-in settings saved")}>
            Save check-in settings
          </button>
        </div>
      )}
    </section>
  );
}
