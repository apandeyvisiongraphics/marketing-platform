import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like comments.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test; filled with their new ids in beforeEach.
const team = {
  admin: { user: 0, member: 0 },
  member: { user: 0, member: 0 },
  other: { user: 0, member: 0 },
};
let inactiveMemberId = 0;

// Runs the app's transactions as savepoints inside the test's own transaction,
// so BEGIN, COMMIT and ROLLBACK still work and the test can throw everything away at the end.
function wrapForTransactions(connection: pg.PoolClient): DbWithTransactions {
  const savepoints: Record<string, string> = {
    BEGIN: "SAVEPOINT app_transaction",
    COMMIT: "RELEASE SAVEPOINT app_transaction",
    ROLLBACK: "ROLLBACK TO SAVEPOINT app_transaction",
  };
  // Sends each statement to the test's connection, turning BEGIN, COMMIT and ROLLBACK into their savepoint form.
  const query: Db["query"] = (sql, values) => connection.query(savepoints[sql] ?? sql, values);
  return { query, connect: async () => ({ query, release: () => {} }) };
}

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string) {
  const email = `${name.toLowerCase()}@updates.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Runs one SQL statement on the test transaction and returns the id of the first row.
async function insertReturningId(sql: string, values: unknown[]): Promise<number> {
  const result = await client.query(sql, values);
  return Number(result.rows[0].id);
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Posts an update as the given login and returns it as the API answered.
async function postUpdateAs(userId: number, text: string, pinned?: boolean) {
  const response = await requestAs(userId, "POST", "/api/updates", { text, pinned });
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Reads the notifications written about an update, oldest first.
async function readNotifications(updateId: number) {
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'updates' AND ref_id = $1 ORDER BY id",
    [updateId],
  );
  return result.rows;
}

// Reads whether an update is still stored.
async function updateExists(updateId: number): Promise<boolean> {
  const result = await client.query("SELECT 1 FROM team_updates WHERE id = $1", [updateId]);
  return result.rows.length > 0;
}

// Opens the test transaction, adds the default app settings, clears the updates so the list holds only this test's,
// and adds the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  for (const key of ["perms", "checkin", "reminders", "jobs"] as const) {
    await client.query(
      "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [key, JSON.stringify(defaultAppSettings[key])],
    );
  }
  await client.query("DELETE FROM team_updates");
  team.admin = await addPerson("Updateadmin", "admin");
  team.member = await addPerson("Updatemember", "member");
  team.other = await addPerson("Updateother", "member");
  inactiveMemberId = await insertReturningId(
    "INSERT INTO team_members (name, role, active) VALUES ('Updategone', 'member', false) RETURNING id",
    [],
  );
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

describe("GET /api/updates", () => {
  // Pinned updates come first, then newest first by time and id.
  it("lists pinned updates first, then newest first", async () => {
    const insert = `INSERT INTO team_updates (text, "by", pinned, at) VALUES ($1, $2, $3, now() - $4::interval) RETURNING id`;
    await insertReturningId(insert, ["Old pinned", team.admin.member, true, "10 days"]);
    await insertReturningId(insert, ["Old", team.member.member, false, "2 days"]);
    await insertReturningId(insert, ["Same time, lower id", team.member.member, false, "1 hour"]);
    await insertReturningId(insert, ["Same time, higher id", team.member.member, false, "1 hour"]);
    const response = await requestAs(team.other.user, "GET", "/api/updates");
    expect(response.statusCode).toBe(200);
    expect(response.json().map((update: { text: string }) => update.text)).toEqual([
      "Old pinned",
      "Same time, higher id",
      "Same time, lower id",
      "Old",
    ]);
  });
});

describe("POST /api/updates", () => {
  // A member posts an unpinned update with the trimmed text, and it is listed.
  it("lets a member post an update", async () => {
    const update = await postUpdateAs(team.member.user, "  Launched the site  ");
    expect(update).toMatchObject({ text: "Launched the site", by: team.member.member, pinned: false });
    expect(typeof update.at).toBe("string");
    expect((await requestAs(team.other.user, "GET", "/api/updates")).json()).toEqual([update]);
  });

  // A member asking to pin is refused and nothing is stored.
  it("refuses a pinned post by a member with 403", async () => {
    const response = await requestAs(team.member.user, "POST", "/api/updates", { text: "Look at me", pinned: true });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can pin updates." });
    expect((await client.query("SELECT 1 FROM team_updates")).rows).toEqual([]);
  });

  // An admin may post an update pinned.
  it("lets an admin post a pinned update", async () => {
    expect(await postUpdateAs(team.admin.user, "Focus this week", true)).toMatchObject({ pinned: true });
  });

  // Each active member @named gets one mention; the author and an inactive member are never told.
  it("tells each mentioned active member once, never the author or an inactive member", async () => {
    const text = `@{${team.other.member}} @{${team.admin.member}} @{${team.other.member}} @{${inactiveMemberId}} @{${team.member.member}}`;
    const update = await postUpdateAs(team.member.user, text);
    const told = await readNotifications(update.id);
    expect(told).toEqual(
      expect.arrayContaining([
        { to_member: team.other.member, from_member: team.member.member, kind: "mention", text },
        { to_member: team.admin.member, from_member: team.member.member, kind: "mention", text },
      ]),
    );
    expect(told).toHaveLength(2);
  });

  // Empty text, too long text, an unknown field or a pinned value that is not true or false answer 400.
  it("refuses bad input with 400", async () => {
    const empty = await requestAs(team.member.user, "POST", "/api/updates", { text: "   " });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: "text: Write an update first." });
    for (const payload of [{ text: "a".repeat(20001) }, { text: "Hi", by: team.other.member }, { text: "Hi", pinned: "yes" }, {}]) {
      expect((await requestAs(team.admin.user, "POST", "/api/updates", payload)).statusCode).toBe(400);
    }
    expect((await client.query("SELECT 1 FROM team_updates")).rows).toEqual([]);
  });
});

describe("PATCH /api/updates/:id", () => {
  // An admin pins and then unpins an update.
  it("lets an admin pin and unpin an update", async () => {
    const update = await postUpdateAs(team.member.user, "Pin me");
    const pinned = await requestAs(team.admin.user, "PATCH", `/api/updates/${update.id}`, { pinned: true });
    expect(pinned.statusCode).toBe(200);
    expect(pinned.json()).toEqual({ ...update, pinned: true });
    const unpinned = await requestAs(team.admin.user, "PATCH", `/api/updates/${update.id}`, { pinned: false });
    expect(unpinned.json()).toEqual(update);
  });

  // A member, even the author, is refused and the update stays unpinned.
  it("refuses a member with 403", async () => {
    const update = await postUpdateAs(team.member.user, "Mine");
    const response = await requestAs(team.member.user, "PATCH", `/api/updates/${update.id}`, { pinned: true });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can pin updates." });
    const stored = await client.query("SELECT pinned FROM team_updates WHERE id = $1", [update.id]);
    expect(stored.rows[0].pinned).toBe(false);
  });

  // An unknown update answers 404; a bad id, an unknown field or a missing pinned answer 400.
  it("answers 404 for an unknown update and 400 for bad input", async () => {
    const unknown = await requestAs(team.admin.user, "PATCH", "/api/updates/999999999", { pinned: true });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Update not found." });
    const badId = await requestAs(team.admin.user, "PATCH", "/api/updates/99999999999", { pinned: true });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({ error: "The update id must be a whole number." });
    const update = await postUpdateAs(team.admin.user, "Hi");
    for (const payload of [{}, { pinned: true, text: "Changed" }]) {
      expect((await requestAs(team.admin.user, "PATCH", `/api/updates/${update.id}`, payload)).statusCode).toBe(400);
    }
  });
});

describe("DELETE /api/updates/:id", () => {
  // The author deletes their update for good.
  it("lets the author delete their update", async () => {
    const update = await postUpdateAs(team.member.user, "Mine");
    const response = await requestAs(team.member.user, "DELETE", `/api/updates/${update.id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    expect(await updateExists(update.id)).toBe(false);
  });

  // An admin deletes anyone's update (Q24).
  it("lets an admin delete anyone's update", async () => {
    const update = await postUpdateAs(team.member.user, "Not the admin's");
    expect((await requestAs(team.admin.user, "DELETE", `/api/updates/${update.id}`)).statusCode).toBe(200);
    expect(await updateExists(update.id)).toBe(false);
  });

  // Another member is refused and the update stays.
  it("refuses another member with 403", async () => {
    const update = await postUpdateAs(team.member.user, "Not yours");
    const response = await requestAs(team.other.user, "DELETE", `/api/updates/${update.id}`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only the author or an admin can delete this update." });
    expect(await updateExists(update.id)).toBe(true);
  });

  // An unknown update answers 404.
  it("answers 404 for an unknown update", async () => {
    const response = await requestAs(team.admin.user, "DELETE", "/api/updates/999999999");
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Update not found." });
  });

  // An id that is not a positive whole number PostgreSQL can store answers 400.
  it("refuses a bad id with 400", async () => {
    for (const id of ["abc", "0", "99999999999"]) {
      const response = await requestAs(team.admin.user, "DELETE", `/api/updates/${id}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The update id must be a whole number." });
    }
  });
});

describe("update route access", () => {
  // The four update routes, each with a body that would otherwise be accepted.
  const routes = [
    ["GET", "/api/updates", undefined],
    ["POST", "/api/updates", { text: "Hi" }],
    ["PATCH", "/api/updates/1", { pinned: true }],
    ["DELETE", "/api/updates/1", undefined],
  ] as const;

  // Nobody signed in gets 401.
  it.each(routes)("refuses a signed-out caller on %s with 401", async (method, url, payload) => {
    const response = await buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload });
    expect(response.statusCode).toBe(401);
  });

  // A login no team member is linked to gets 403, reads included, and nothing is saved.
  it.each(routes)("refuses an unlinked account on %s with 403", async (method, url, payload) => {
    const unlinked = await insertReturningId("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@updates.test') RETURNING id", []);
    const response = await requestAs(unlinked, method, url, payload);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
    expect((await client.query("SELECT 1 FROM team_updates")).rows).toEqual([]);
  });
});
