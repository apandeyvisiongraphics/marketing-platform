import { createPool } from "./db";
import { seedDatabase } from "./seed-database";

// Fills the database with the default settings, the first admin and, with DEV_AUTH=true, the dev users.
// The first admin's name and email come from FIRST_ADMIN_NAME and FIRST_ADMIN_EMAIL.
async function runSeed() {
  const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  await seedDatabase(pool, process.env);
  await pool.end();
  const devUsersNote = process.env.DEV_AUTH === "true" ? " and dev users" : "";
  console.log(`seeded settings, first admin${devUsersNote}`);
}

await runSeed();
