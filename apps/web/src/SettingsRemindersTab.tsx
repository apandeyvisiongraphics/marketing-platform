import { useState } from "react";
import { saveReminders } from "./api";

// The Reminders tab of Settings (F44, legacy setReminders, lines 3870-3876). Only "Escalate a blocker to Amit after
// (days)" is built at launch (Q46); the other legacy reminder choices come in Wave 2. "Save reminder settings" sends the
// number as typed, so the server's refusal (1 to 30 whole days) shows as the toast. Someone who is not the admin sees the
// field disabled and no button (brief decision 16).
export function SettingsRemindersTab({
  userId,
  escalationDays,
  canEdit,
  onSave,
}: {
  userId: number;
  escalationDays: number;
  canEdit: boolean;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const [days, setDays] = useState(String(escalationDays));

  return (
    <section className="panel settings-panel" aria-label="Reminders">
      <h3 className="panel-heading">Reminders</h3>
      <div className="field-grid">
        <label className="field">
          Escalate a blocker to Amit after (days)
          <input type="number" min="1" max="30" step="1" value={days} disabled={!canEdit} onChange={(event) => setDays(event.target.value)} />
        </label>
      </div>
      <p className="muted settings-note">Reminders and escalations show inside Marketing Desk and in the Inbox. Email reminders come with Vector.</p>
      {canEdit && (
        <div className="settings-add-row">
          <button type="button" className="btn primary" onClick={() => onSave(() => saveReminders(userId, { escDays: Number(days) }), "Reminder settings saved")}>
            Save reminder settings
          </button>
        </div>
      )}
    </section>
  );
}
