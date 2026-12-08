import { SettingsSchema, type JobSchedule, type Settings } from "@platform/shared";
import type { Db } from "./db";

// The India day, weekday (0 = Sunday … 6 = Saturday) and "HH:MM" time of a moment.
// India has no daylight saving time, so India time is always UTC + 5:30.
function toIndiaTime(moment: Date) {
  const india = new Date(moment.getTime() + 330 * 60 * 1000);
  return { day: india.toISOString().slice(0, 10), weekday: india.getUTCDay(), time: india.toISOString().slice(11, 16) };
}

// Tells whether a job's run time has come on the India day of the moment: the day is one of its days
// and the time is at or after its time.
export function hasRunTimeCome(schedule: JobSchedule, moment: Date): boolean {
  const india = toIndiaTime(moment);
  return schedule.days.includes(india.weekday) && india.time >= schedule.time;
}

// Reads when a server job runs (app_settings jobs, India time, Q16).
async function readJobSchedule(db: Db, job: keyof Settings["jobs"]): Promise<JobSchedule> {
  const result = await db.query("SELECT value FROM app_settings WHERE key = 'jobs'");
  return SettingsSchema.shape.jobs.parse(result.rows[0]?.value)[job];
}

// Starts a daily server job inside the server (spec section 5, server jobs): every minute it reads the job's run time
// from settings, and runs the job once per India day when its time has come. A restart after the run time runs it
// again that day, so every job must be safe to run twice. Errors are logged and the next minute tries again.
export function scheduleDailyJob(
  db: Db,
  job: keyof Settings["jobs"],
  run: () => Promise<unknown>,
  log: { error: (error: unknown) => void },
) {
  let lastRunDay: string | null = null;
  setInterval(async () => {
    try {
      const now = new Date();
      const today = toIndiaTime(now).day;
      if (lastRunDay === today || !hasRunTimeCome(await readJobSchedule(db, job), now)) return;
      await run();
      lastRunDay = today;
    } catch (error) {
      log.error(error);
    }
  }, 60 * 1000);
}
