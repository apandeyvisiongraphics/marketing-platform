import { defineConfig } from "@playwright/test";

// End-to-end tests open the real web app in a browser.
// They start `pnpm dev` themselves if it is not running, and need the database migrated and seeded.
// All tests share one database and change the same seeded rows, so they run one at a time.
// scripts/e2e-fresh.sh sets WEB_PORT to run on its own app and empty database; then a running dev app is not reused.
const webPort = Number(process.env.WEB_PORT ?? 5173);

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  use: { baseURL: `http://localhost:${webPort}` },
  webServer: { command: "pnpm dev", url: `http://localhost:${webPort}`, reuseExistingServer: !process.env.WEB_PORT },
});
