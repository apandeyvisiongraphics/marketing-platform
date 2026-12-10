import { useState } from "react";
import type { Settings } from "@platform/shared";
import { saveCheckinSettings } from "./api";
import { WeekdayChoice } from "./WeekdayChoice";

// The "Daily check-in" panel of the Check-in tab (F44, legacy setCheckin, lines 3127-3130): the due time in India time,
// the check-in days and the legacy note. As legacy ckset, a ticked day saves at once and the time saves when the field
// is left. Someone who is not the admin sees the fields disabled (brief decision 16).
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

  // Saves the due time when it changed; an emptied field means 18:00, as in legacy.
  function saveDue() {
    const newDue = due || "18:00";
    setDue(newDue);
    if (newDue !== checkin.due) onSave(() => saveCheckinSettings(userId, { due: newDue }), "Check-in settings saved");
  }

  // Saves the check-in days as soon as one is ticked or unticked.
  function saveDays(newDays: number[]) {
    setDays(newDays);
    onSave(() => saveCheckinSettings(userId, { days: newDays }), "Check-in settings saved");
  }

  return (
    <section className="panel settings-panel">
      <h3 className="panel-heading">Daily check-in</h3>
      <div className="field-grid two">
        <label className="field">
          Due time (India time)
          <input type="time" value={due} disabled={!canEdit} onChange={(event) => setDue(event.target.value)} onBlur={saveDue} />
        </label>
        <div className="field">
          Check-in days
          <WeekdayChoice label="Check-in days" days={days} disabled={!canEdit} onChange={saveDays} />
        </div>
      </div>
      <p className="muted settings-note">
        6:00 PM India time is about 7:30 AM in Detroit (8:30 AM during US daylight saving), so the day's check-ins are ready when Amit starts.
      </p>
    </section>
  );
}
