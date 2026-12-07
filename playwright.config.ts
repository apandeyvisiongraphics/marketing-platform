import { defineConfig } from "@playwright/test";

// End-to-end tests open the real web app in a browser.
// They start `pnpm dev` themselves if it is not running, and need the database migrated and seeded.
// All tests share one database and change the same seeded rows, so they run one at a time.
export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  use: { baseURL: "http://localhost:5173" },
  webServer: { command: "pnpm dev", url: "http://localhost:5173", reuseExistingServer: true },
});
