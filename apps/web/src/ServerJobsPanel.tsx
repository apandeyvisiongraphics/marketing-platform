import { useState } from "react";
import type { JobName, JobScheduleUpdate, Settings } from "@platform/shared";
import { saveJobSchedule } from "./api";
import { WeekdayChoice } from "./WeekdayChoice";

// The server jobs in the order and with the labels of brief decision 9.
const serverJobs: { job: JobName; label: string }[] = [
  { job: "escalation", label: "Blocker escalation" },
  { job: "trashPurge", label: "Trash purge" },
  { job: "notificationCleanup", label: "Notification cleanup" },
];

// The "Server jobs" panel at the end of the Check-in tab (Q16, brief decision 9; legacy has none): a row per job, named
// after the job, with its run time (India) and the seven day checkboxes. As on the check-in panel, a ticked day saves at
// once and a time saves when the field is left. Someone who is not the admin sees the fields disabled (decision 16).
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

  // Changes the time or the days of one job on screen.
  function changeJob(job: JobName, changes: JobScheduleUpdate) {
    setDraftJobs((current) => ({ ...current, [job]: { ...current[job], ...changes } }));
  }

  // Saves one job's time or days.
  function saveJob(job: JobName, changes: JobScheduleUpdate) {
    onSave(() => saveJobSchedule(userId, job, changes), "Job times saved");
  }

  // Saves a job's time when the field is left and the time changed. An emptied field puts the stored time back unsaved.
  function saveTime(job: JobName) {
    const time = draftJobs[job].time;
    if (!time) changeJob(job, { time: jobs[job].time });
    else if (time !== jobs[job].time) saveJob(job, { time });
  }

  // Saves a job's days as soon as one is ticked or unticked.
  function saveDays(job: JobName, days: number[]) {
    changeJob(job, { days });
    saveJob(job, { days });
  }

  return (
    <section className="panel settings-panel">
      <h3 className="panel-heading">Server jobs</h3>
      <ul className="settings-list">
        {serverJobs.map(({ job, label }) => (
          <li key={job} className="settings-row" role="group" aria-label={label}>
            <b className="settings-job">{label}</b>
            <input
              type="time"
              aria-label="Time (India time)"
              value={draftJobs[job].time}
              disabled={!canEdit}
              onChange={(event) => changeJob(job, { time: event.target.value })}
              onBlur={() => saveTime(job)}
            />
            <WeekdayChoice label="Run days" days={draftJobs[job].days} disabled={!canEdit} onChange={(days) => saveDays(job, days)} />
          </li>
        ))}
      </ul>
      <p className="muted settings-note">Times are India time. The jobs run inside the server once a day.</p>
    </section>
  );
}
