import { useState } from "react";
import { saveReminders } from "./api";

// The Reminders tab of Settings (F44, legacy setReminders, lines 3870-3876). Only "Escalate a blocker to Amit after
// (days)" is built at launch (Q46); the other legacy reminder choices come in Wave 2. As legacy remset, the number saves
// when the field is left. It is sent as typed: the server refuses anything but 1 to 30 whole days and its text shows as
// the toast. Someone who is not the admin sees the field disabled (brief decision 16).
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

  // Saves the escalation days when the field is left and the number changed.
  function saveEscalationDays() {
    const newDays = Number(days);
    if (newDays !== escalationDays) onSave(() => saveReminders(userId, { escDays: newDays }), "Reminder settings saved");
  }

  return (
    <section className="panel settings-panel">
      <h3 className="panel-heading">Reminders</h3>
      <div className="field-grid">
        <label className="field">
          Escalate a blocker to Amit after (days)
          <input
            type="number"
            min="1"
            max="30"
            value={days}
            disabled={!canEdit}
            onChange={(event) => setDays(event.target.value)}
            onBlur={saveEscalationDays}
          />
        </label>
      </div>
      <p className="muted settings-note">Reminders and escalations show inside Marketing Desk and in the Inbox. Email reminders come with Vector.</p>
    </section>
  );
}
