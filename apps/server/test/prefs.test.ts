import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like checkins.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; prefs store no files.
const storage = createTestStorage();

// The logins of two linked members; filled with their new ids in beforeEach.
let firstUser = 0;
let secondUser = 0;

// Runs the app's statements on the test's own connection, turning BEGIN, COMMIT and ROLLBACK into savepoints.
function wrapForTransactions(connection: pg.PoolClient): DbWithTransactions {
  const savepoints: Record<string, string> = {
    BEGIN: "SAVEPOINT app_transaction",
    COMMIT: "RELEASE SAVEPOINT app_transaction",
    ROLLBACK: "ROLLBACK TO SAVEPOINT app_transaction",
  };
  // Sends each statement to the test's connection, in its savepoint form when it is a transaction statement.
  const query: Db["query"] = (sql, values) => connection.query(savepoints[sql] ?? sql, values);
  return { query, connect: async () => ({ query, release: () => {} }) };
}

// Adds a login and an active team member with the same email and returns the login id.
async function addPerson(name: string) {
  const email = `${name.toLowerCase()}@prefs.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, 'member', true, $3)",
    [name, email, user.rows[0].id],
  );
  return Number(user.rows[0].id);
}

// Sends one prefs request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "PUT", payload?: unknown) {
  return buildApp({ db, devAuth: true, storage }).inject({
    method,
    url: "/api/me/prefs",
    payload: payload === undefined ? undefined : JSON.stringify(payload),
    headers: { "x-dev-user-id": String(userId), "content-type": "application/json" },
  });
}

// Opens the test transaction, sets the permission matrix and adds two members.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  firstUser = await addPerson("Prefsfirst");
  secondUser = await addPerson("Prefssecond");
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

describe("/api/me/prefs", () => {
  it("answers an empty object when the person has saved nothing", async () => {
    const response = await requestAs(firstUser, "GET");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ prefs: {} });
  });

  it("saves the prefs and reads them back", async () => {
    const prefs = { wpView: "kanban", gBrand: "acme", kord: { todo: [3, 1] } };
    const saved = await requestAs(firstUser, "PUT", { prefs });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toEqual({ prefs });
    expect((await requestAs(firstUser, "GET")).json()).toEqual({ prefs });
  });

  it("replaces the whole object on each save", async () => {
    await requestAs(firstUser, "PUT", { prefs: { wpView: "kanban", pjBy: "owner" } });
    await requestAs(firstUser, "PUT", { prefs: { pjZoom: "month" } });
    expect((await requestAs(firstUser, "GET")).json()).toEqual({ prefs: { pjZoom: "month" } });
  });

  it("refuses prefs that are not a plain object", async () => {
    for (const body of [{ prefs: [1, 2] }, { prefs: "kanban" }, { prefs: null }, {}, [1]]) {
      const response = await requestAs(firstUser, "PUT", body);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toEqual(expect.any(String));
    }
    expect((await requestAs(firstUser, "GET")).json()).toEqual({ prefs: {} });
  });

  it("refuses a body over 64 KB with a JSON error and saves nothing", async () => {
    const response = await requestAs(firstUser, "PUT", { prefs: { big: "x".repeat(64 * 1024) } });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "The preferences are too large (at most 64 KB)." });
    expect((await requestAs(firstUser, "GET")).json()).toEqual({ prefs: {} });
  });

  it("keeps each person's prefs to themselves", async () => {
    await requestAs(firstUser, "PUT", { prefs: { wpView: "kanban" } });
    expect((await requestAs(secondUser, "GET")).json()).toEqual({ prefs: {} });
    await requestAs(secondUser, "PUT", { prefs: { wpView: "list" } });
    expect((await requestAs(firstUser, "GET")).json()).toEqual({ prefs: { wpView: "kanban" } });
  });

  it("refuses a caller who is not signed in", async () => {
    const response = await buildApp({ db, devAuth: true, storage }).inject({ method: "GET", url: "/api/me/prefs" });
    expect(response.statusCode).toBe(401);
  });
});
