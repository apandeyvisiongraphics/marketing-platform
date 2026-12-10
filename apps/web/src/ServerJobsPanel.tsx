import { useState } from "react";
import type { JobName, Settings } from "@platform/shared";
import { saveJobSchedule } from "./api";
import { WeekdayChoice } from "./WeekdayChoice";

// The server jobs in the order and with the labels of brief decision 9.
const serverJobs: { job: JobName; label: string }[] = [
  { job: "escalation", label: "Blocker escalation" },
  { job: "trashPurge", label: "Trash purge" },
  { job: "notificationCleanup", label: "Notification cleanup" },
];

// The "Server jobs" panel at the end of the Check-in tab (Q16, brief decision 9; legacy has none): a row per job with its
// run time (India) and the seven day checkboxes. "Save job times" saves every job, one after the other. Someone who is
// not the admin sees the fields disabled and no button (brief decision 16).
export function ServerJobsPanel({
  userId,
  jobs,
  canEdit,
  onSave,
}: {
  userId: number;
  jobs: Settings["jobs"];
  canEdit: boolean;
  onSave: (save: () => Promise<unknown>, message?: string) => void;
}) {
  const [draftJobs, setDraftJobs] = useState(jobs);

  // Changes the time or the days of one job in the draft.
  function changeJob(job: JobName, changes: Partial<Settings["jobs"][JobName]>) {
    setDraftJobs((current) => ({ ...current, [job]: { ...current[job], ...changes } }));
  }

  // Sends each job's time and days; the first refusal stops the rest and shows as the toast.
  async function saveEveryJob() {
    for (const { job } of serverJobs) await saveJobSchedule(userId, job, draftJobs[job]);
  }

  return (
    <section className="panel settings-panel" aria-label="Server jobs">
      <h3 className="panel-heading">Server jobs</h3>
      <ul className="settings-list">
        {serverJobs.map(({ job, label }) => (
          <li key={job} className="settings-row">
            <b className="settings-job">{label}</b>
            <input
              type="time"
              aria-label={`${label} time`}
              value={draftJobs[job].time}
              disabled={!canEdit}
              onChange={(event) => changeJob(job, { time: event.target.value })}
            />
            <WeekdayChoice label={`${label} days`} days={draftJobs[job].days} disabled={!canEdit} onChange={(days) => changeJob(job, { days })} />
          </li>
        ))}
      </ul>
      <p className="muted settings-note">Times are India time. The jobs run inside the server once a day.</p>
      {canEdit && (
        <div className="settings-add-row">
          <button type="button" className="btn primary" onClick={() => onSave(saveEveryJob, "Job times saved")}>
            Save job times
          </button>
        </div>
      )}
    </section>
  );
}
