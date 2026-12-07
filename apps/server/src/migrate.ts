import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createPool } from "./db";

// Folder that holds the numbered .sql migration files.
const migrationsFolder = fileURLToPath(new URL("../migrations/", import.meta.url));

// Applies every migration file that has not run yet, in file-name order.
// Each file runs in its own transaction and is recorded, so it never runs twice.
async function runMigrations() {
  const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  await pool.query("CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY)");

  const files = (await readdir(migrationsFolder)).filter((name) => name.endsWith(".sql")).sort();
  for (const file of files) {
    const done = await pool.query("SELECT 1 FROM schema_migrations WHERE name = $1", [file]);
    if (done.rows.length > 0) continue;

    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(await readFile(migrationsFolder + file, "utf8"));
      await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
      await client.query("COMMIT");
      console.log(`applied ${file}`);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }
  await pool.end();
}

await runMigrations();
