import { fileURLToPath } from "node:url";
import { buildApp } from "./app";
import { refuseDevLoginInProduction } from "./auth";
import { escalateBlockers } from "./blocker-escalation";
import { createPool } from "./db";
import { createLocalFileStorage } from "./file-storage";
import { scheduleDailyJob } from "./job-schedule";
import { cleanUpNotifications } from "./notifications";
import { purgeTrash } from "./trash-purge";

// The folder for uploaded files when FILE_STORAGE_DIR is not set: apps/server/uploads, which git ignores.
const defaultFileFolder = fileURLToPath(new URL("../uploads/", import.meta.url));

// Starts the server: refuses dev login in production, connects to PostgreSQL, keeps uploaded files
// in the local folder, listens on the configured port, then starts the blocker escalation, trash purge and notification cleanup jobs.
async function main() {
  refuseDevLoginInProduction(process.env);
  const db = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  const storage = createLocalFileStorage(process.env.FILE_STORAGE_DIR || defaultFileFolder);
  const app = buildApp({ db, devAuth: process.env.DEV_AUTH === "true", storage });
  await app.listen({ port: Number(process.env.PORT ?? 3001), host: "0.0.0.0" });
  scheduleDailyJob(db, "escalation", () => escalateBlockers(db), app.log);
  scheduleDailyJob(db, "trashPurge", () => purgeTrash(db, storage, app.log), app.log);
  scheduleDailyJob(db, "notificationCleanup", () => cleanUpNotifications(db), app.log);
}

main();
