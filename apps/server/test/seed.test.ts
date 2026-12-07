import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPool, type Db } from "../src/db";
import { seedDatabase } from "../src/seed-database";

// Test values for the first admin. They exist only inside the rolled-back test transaction.
const firstAdmin = { FIRST_ADMIN_NAME: "Vitest Admin", FIRST_ADMIN_EMAIL: "vitest-admin@example.test" };

// Reads every row the seed writes, in a fixed order, so two runs can be compared.
async function readSeededRows(db: Db) {
  const tables = [
    "SELECT * FROM users ORDER BY id",
    "SELECT * FROM team_members ORDER BY id",
    "SELECT * FROM list_values ORDER BY list, code",
    "SELECT * FROM project_templates ORDER BY code",
    "SELECT * FROM project_template_milestones ORDER BY template_code, position",
    "SELECT * FROM quarters ORDER BY id",
    "SELECT * FROM app_settings ORDER BY key",
  ];
  const rows = [];
  for (const sql of tables) rows.push((await db.query(sql)).rows);
  return rows;
}

describe("seed without the first admin", () => {
  // A fake database that only records the SQL it is asked to run.
  const queries: string[] = [];
  const recordingDb: Db = {
    query: async (sql) => {
      queries.push(sql);
      return { rows: [] };
    },
  };

  // The seed must stop with a clear message, before writing anything, when a value is missing.
  it("fails with a clear message and writes nothing", async () => {
    await expect(seedDatabase(recordingDb, { FIRST_ADMIN_NAME: "Vitest Admin" })).rejects.toThrow(
      "Set FIRST_ADMIN_NAME and FIRST_ADMIN_EMAIL",
    );
    await expect(seedDatabase(recordingDb, { FIRST_ADMIN_NAME: "", FIRST_ADMIN_EMAIL: "" })).rejects.toThrow(
      "Set FIRST_ADMIN_NAME and FIRST_ADMIN_EMAIL",
    );
    expect(queries).toEqual([]);
  });
});

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`).
// Each one runs in a transaction that is rolled back, so the local data is not changed.
describe("seed and constraints on the real database", () => {
  const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
  let client: pg.PoolClient;

  // Opens a transaction for the test.
  beforeEach(async () => {
    client = await pool.connect();
    await client.query("BEGIN");
  });

  // Throws away everything the test wrote.
  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
  });

  // Closes the connections when all tests are done.
  afterAll(async () => {
    await pool.end();
  });

  // Running the seed a second time must change nothing.
  it("is safe to run twice", async () => {
    await seedDatabase(client, firstAdmin);
    const afterFirstRun = await readSeededRows(client);
    await seedDatabase(client, firstAdmin);
    expect(await readSeededRows(client)).toEqual(afterFirstRun);
  });

  // The seed must create the first admin as a team member with role admin.
  it("creates the first admin team member", async () => {
    await seedDatabase(client, firstAdmin);
    const admin = await client.query("SELECT name, full_name, role FROM team_members WHERE email = $1", [
      firstAdmin.FIRST_ADMIN_EMAIL,
    ]);
    expect(admin.rows).toEqual([{ name: "Vitest", full_name: "Vitest Admin", role: "admin" }]);
  });

  // The database must refuse a role outside admin, ops and member.
  it("rejects an invalid team member role", async () => {
    await expect(
      client.query("INSERT INTO team_members (name, role) VALUES ('Nobody', 'manager')"),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
