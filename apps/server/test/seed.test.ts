import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPool, type Db } from "../src/db";
import { seedDatabase } from "../src/seed-database";

// Test values for the first admin. The fake-database tests only record them;
// the real-database tests write them inside a transaction that is rolled back.
const firstAdmin = { FIRST_ADMIN_NAME: "Vitest Admin", FIRST_ADMIN_EMAIL: "vitest-admin@example.test" };

// Builds a fake database that records the values of every query. It answers each query with one
// row, enough for the seed's "count" and "was it inserted" questions.
function createRecordingDb() {
  const recordedValues: unknown[] = [];
  const db: Db = {
    query: async (...queryArguments) => {
      recordedValues.push(...(queryArguments[1] ?? []));
      return { rows: [{ total: 0 }] };
    },
  };
  return { db, recordedValues };
}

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

describe("seed and the dev login", () => {
  // Dev users and their team members exist only when the dev login is switched on.
  it("adds the dev users only with DEV_AUTH=true", async () => {
    const withoutDevLogin = createRecordingDb();
    await seedDatabase(withoutDevLogin.db, firstAdmin);
    expect(withoutDevLogin.recordedValues).toContain("vitest-admin@example.test");
    expect(withoutDevLogin.recordedValues).not.toContain("asha@example.com");

    const withDevLogin = createRecordingDb();
    await seedDatabase(withDevLogin.db, { ...firstAdmin, DEV_AUTH: "true" });
    expect(withDevLogin.recordedValues).toContain("asha@example.com");
  });

  // The first admin's email is written without the spaces around it.
  it("trims the first admin's email", async () => {
    const recording = createRecordingDb();
    await seedDatabase(recording.db, { ...firstAdmin, FIRST_ADMIN_EMAIL: "  vitest-admin@example.test " });
    expect(recording.recordedValues).toContain("vitest-admin@example.test");
    expect(recording.recordedValues).not.toContain("  vitest-admin@example.test ");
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
    await seedDatabase(client, { ...firstAdmin, DEV_AUTH: "true" });
    const afterFirstRun = await readSeededRows(client);
    await seedDatabase(client, { ...firstAdmin, DEV_AUTH: "true" });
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

  // The seed must create a login for the first admin, so the dev login can pick them.
  it("creates a users row for the first admin", async () => {
    await seedDatabase(client, firstAdmin);
    const users = await client.query("SELECT name FROM users WHERE email = $1", [firstAdmin.FIRST_ADMIN_EMAIL]);
    expect(users.rows).toEqual([{ name: "Vitest Admin" }]);
  });

  // With dev login on, each dev user gets a team member with the agreed role (spec Q52).
  it("gives the dev users their team roles", async () => {
    await seedDatabase(client, { ...firstAdmin, DEV_AUTH: "true" });
    const members = await client.query(
      "SELECT email, role FROM team_members WHERE email IN ('asha@example.com', 'manu@example.com', 'mira@example.com') ORDER BY email",
    );
    expect(members.rows).toEqual([
      { email: "asha@example.com", role: "admin" },
      { email: "manu@example.com", role: "ops" },
      { email: "mira@example.com", role: "member" },
    ]);
  });

  // A first admin email that differs only in capital letters must not create a second login or member.
  it("matches users and team members without regard to capital letters", async () => {
    await seedDatabase(client, firstAdmin);
    await seedDatabase(client, { ...firstAdmin, FIRST_ADMIN_EMAIL: "Vitest-Admin@Example.TEST" });
    const users = await client.query("SELECT count(*) AS total FROM users WHERE lower(email) = 'vitest-admin@example.test'");
    const members = await client.query(
      "SELECT count(*) AS total FROM team_members WHERE lower(email) = 'vitest-admin@example.test'",
    );
    expect(Number(users.rows[0].total)).toBe(1);
    expect(Number(members.rows[0].total)).toBe(1);
  });

  // Two logins whose emails differ only in capital letters are refused, and so is an untrimmed email.
  it("rejects duplicate or untrimmed user emails", async () => {
    await client.query("INSERT INTO users (name, email) VALUES ('Case', 'Case@Example.test')");
    await client.query("SAVEPOINT before_duplicate");
    await expect(
      client.query("INSERT INTO users (name, email) VALUES ('Case', 'case@example.TEST')"),
    ).rejects.toMatchObject({ code: "23505" });
    await client.query("ROLLBACK TO SAVEPOINT before_duplicate");
    await expect(
      client.query("INSERT INTO users (name, email) VALUES ('Space', ' space@example.test')"),
    ).rejects.toMatchObject({ code: "23514" });
  });

  // The database must refuse a role outside admin, ops and member.
  it("rejects an invalid team member role", async () => {
    await expect(
      client.query("INSERT INTO team_members (name, role) VALUES ('Nobody', 'manager')"),
    ).rejects.toMatchObject({ code: "23514" });
  });

  // Two emails that differ only in capital letters belong to one person, so the second is refused.
  it("rejects an email that differs from another only in capital letters", async () => {
    await client.query("INSERT INTO team_members (name, role, email) VALUES ('Case', 'member', 'Case@Example.test')");
    await expect(
      client.query("INSERT INTO team_members (name, role, email) VALUES ('Case', 'member', 'case@example.TEST')"),
    ).rejects.toMatchObject({ code: "23505" });
  });

  // Imported history keys repeat across records, so two history rows may share a legacy_id.
  it("lets two history rows share a legacy_id", async () => {
    const insertHistory =
      "INSERT INTO record_history (legacy_id, record_type, record_id, at) VALUES ('h1', 'items', $1, now())";
    await client.query(insertHistory, [1]);
    await client.query(insertHistory, [2]);
    const rows = await client.query("SELECT count(*) AS total FROM record_history WHERE legacy_id = 'h1'");
    expect(Number(rows.rows[0].total)).toBe(2);
  });

  // The database must refuse an email stored with spaces around it.
  it("rejects an email that is not trimmed", async () => {
    await expect(
      client.query("INSERT INTO team_members (name, role, email) VALUES ('Space', 'member', ' space@example.test')"),
    ).rejects.toMatchObject({ code: "23514" });
  });
});
