import { defineConfig } from "@playwright/test";

// End-to-end tests open the real web app in a browser.
// They start `pnpm dev` themselves if it is not running, and need the database migrated and seeded.
// All tests share one database and change the same seeded rows, so they run one at a time.
// scripts/e2e-fresh.sh sets WEB_PORT to run on its own app and empty database. Then the server and the web app start
// as two processes, and the web app passes --bypass-lock: Vite refuses a second dev server for the same project
// otherwise, and a running `pnpm dev` must keep working beside the tests.
const webPort = Number(process.env.WEB_PORT ?? 5173);
const isFreshRun = process.env.WEB_PORT !== undefined;

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  use: { baseURL: `http://localhost:${webPort}` },
  webServer: isFreshRun
    ? [
        { command: "pnpm --filter @platform/server dev", port: Number(process.env.PORT) },
        { command: "pnpm --filter @platform/web exec vite --bypass-lock", url: `http://localhost:${webPort}` },
      ]
    : { command: "pnpm dev", url: `http://localhost:${webPort}`, reuseExistingServer: true },
});
