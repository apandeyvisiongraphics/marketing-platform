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

// The team of every test: two admins, one ops and one member, each with a login; filled in beforeEach.
const team = {
  admin: { user: 0, member: 0 },
  secondAdmin: { user: 0, member: 0 },
  ops: { user: 0, member: 0 },
  member: { user: 0, member: 0 },
};
// A login that no team member has the email of.
let unlinkedUserId = 0;

// The palette a new member's colour comes from, in turn by team size (legacy `madd`).
const palette = ["#3f6b00", "#2f6f9f", "#8f5600", "#7b3fa0", "#b42318", "#0f766e", "#c2185b", "#475569"];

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

// Adds a login and returns its id.
async function addUser(name: string, email: string): Promise<number> {
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  return Number(user.rows[0].id);
}

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string) {
  const email = `${name.toLowerCase()}@team-admin.test`;
  const user = await addUser(name, email);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, email, role, user],
  );
  return { user, member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Sends one request with nobody signed in.
function requestSignedOut(method: "POST" | "PATCH" | "PUT", url: string, payload: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload });
}

// Reads the history lines written about a member, oldest first.
async function readMemberHistory(memberId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'members' AND record_id = $1 ORDER BY id`,
    [memberId],
  );
  return result.rows;
}

// Reads the size of the team and the largest order, as POST /api/members sees them before it adds a member.
async function readTeamSizeAndLastOrder() {
  const result = await client.query("SELECT count(*)::int AS size, COALESCE(max(sort_order), 0) AS last FROM team_members");
  return { size: Number(result.rows[0].size), lastOrder: Number(result.rows[0].last) };
}

// Opens the test transaction and adds the default app settings and the team.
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
  team.admin = await addPerson("Teamadmin", "admin");
  team.secondAdmin = await addPerson("Teamsecond", "admin");
  team.ops = await addPerson("Teamops", "ops");
  team.member = await addPerson("Teammember", "member");
  unlinkedUserId = await addUser("Teamnobody", "nobody@team-admin.test");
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

describe("POST /api/members", () => {
  // The first word typed is the first name and the whole text the full name; the member starts as legacy `madd`:
  // role member, the palette colour by team size, active, last in the order, with a "created" history line.
  it("adds a member as the artifact does", async () => {
    const before = await readTeamSizeAndLastOrder();
    const response = await requestAs(team.admin.user, "POST", "/api/members", { name: "  Priya Sharma  " });
    expect(response.statusCode).toBe(201);
    const member = response.json();
    expect(member).toMatchObject({
      name: "Priya",
      fullName: "Priya Sharma",
      email: null,
      role: "member",
      color: palette[before.size % palette.length],
      active: true,
      mgr: false,
      order: before.lastOrder + 1,
      userId: null,
    });
    expect(await readMemberHistory(member.id)).toEqual([
      { by: team.admin.member, action: "created", field: null, old_value: null, new_value: null },
    ]);
  });

  // The full-name field wins over the typed name, and the email is trimmed.
  it("keeps the full name and a trimmed email", async () => {
    const response = await requestAs(team.admin.user, "POST", "/api/members", {
      name: "Priya",
      fullName: " Priya S. Rao ",
      email: "  Priya@Team-Admin.test ",
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ name: "Priya", fullName: "Priya S. Rao", email: "Priya@Team-Admin.test" });
  });

  // The next member gets the next palette colour and goes after the one just added.
  it("gives the next member the next colour and the next place", async () => {
    const first = (await requestAs(team.admin.user, "POST", "/api/members", { name: "One" })).json();
    const second = (await requestAs(team.admin.user, "POST", "/api/members", { name: "Two" })).json();
    expect(palette.indexOf(second.color)).toBe((palette.indexOf(first.color) + 1) % palette.length);
    expect(second.order).toBe(first.order + 1);
  });

  // An email another member has, in other capitals, is refused and no member is added.
  it("refuses an email another member has with 409", async () => {
    const before = await readTeamSizeAndLastOrder();
    const response = await requestAs(team.admin.user, "POST", "/api/members", {
      name: "Copy",
      email: "TEAMMEMBER@team-admin.test",
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "Another team member already has this email." });
    expect((await readTeamSizeAndLastOrder()).size).toBe(before.size);
  });

  // Bad input is refused with the field's message and nothing is added.
  it.each([
    [{ name: "Priya", email: "abc" }, "email: Enter a valid email address."],
    [{ name: "Priya", email: "" }, "email: Enter a valid email address."],
    [{ name: "   " }, "name: Give a first name."],
    [{}, "name: Give a first name."],
    [{ name: "x".repeat(201) }, "name: Keep it under 200 characters."],
    [{ name: "Priya", role: "admin" }, 'Unrecognized key: "role"'],
  ])("refuses %j with 400", async (payload, error) => {
    const before = await readTeamSizeAndLastOrder();
    const response = await requestAs(team.admin.user, "POST", "/api/members", payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect((await readTeamSizeAndLastOrder()).size).toBe(before.size);
  });

  // Only admins add members; ops and members get the artifact's message.
  it.each(["ops", "member"] as const)("refuses %s with 403", async (role) => {
    const response = await requestAs(team[role].user, "POST", "/api/members", { name: "Priya" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can change team members." });
  });

  // A login with no team member is refused with 403, and nobody signed in with 401.
  it("refuses an unlinked login with 403 and nobody signed in with 401", async () => {
    const unlinked = await requestAs(unlinkedUserId, "POST", "/api/members", { name: "Priya" });
    expect(unlinked.statusCode).toBe(403);
    expect(unlinked.json()).toEqual({ error: "No team member is linked to this email." });
    const signedOut = await requestSignedOut("POST", "/api/members", { name: "Priya" });
    expect(signedOut.statusCode).toBe(401);
  });
});

describe("PATCH /api/members/:id, the slice 8 fields", () => {
  // Each field is saved and written to history with who made the change, the old and the new value.
  it("changes name, full name, role, colour, manager flag and order with history", async () => {
    const id = team.member.member;
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${id}`, {
      name: "  Mona ",
      fullName: "Mona Lisa",
      role: "ops",
      color: "#2f6f9f",
      mgr: true,
      order: 7,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ name: "Mona", fullName: "Mona Lisa", role: "ops", color: "#2f6f9f", mgr: true, order: 7 });
    const changedBy = team.admin.member;
    expect(await readMemberHistory(id)).toEqual([
      { by: changedBy, action: "updated", field: "name", old_value: "Teammember", new_value: "Mona" },
      { by: changedBy, action: "updated", field: "fullName", old_value: "Teammember", new_value: "Mona Lisa" },
      { by: changedBy, action: "updated", field: "role", old_value: "member", new_value: "ops" },
      { by: changedBy, action: "updated", field: "color", old_value: "#626265", new_value: "#2f6f9f" },
      { by: changedBy, action: "updated", field: "mgr", old_value: false, new_value: true },
      { by: changedBy, action: "updated", field: "order", old_value: 0, new_value: 7 },
    ]);
  });

  // A value equal to the saved one is not a change, so no history line is written.
  it("writes no history when nothing changes", async () => {
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${team.member.member}`, {
      name: "Teammember",
      role: "member",
      mgr: false,
    });
    expect(response.statusCode).toBe(200);
    expect(await readMemberHistory(team.member.member)).toEqual([]);
  });

  // An empty full name is saved as null, so the full name shows the first name again.
  it("clears the full name", async () => {
    const id = team.member.member;
    await requestAs(team.admin.user, "PATCH", `/api/members/${id}`, { fullName: "Teammember Long" });
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${id}`, { fullName: "  " });
    expect(response.json().fullName).toBe("Teammember");
    const saved = await client.query("SELECT full_name FROM team_members WHERE id = $1", [id]);
    expect(saved.rows[0].full_name).toBeNull();
    expect((await readMemberHistory(id))[1]).toMatchObject({ field: "fullName", new_value: null });
  });

  // Move up/down is two PATCHes of order (legacy `mmove`); the team list follows the new order.
  it("moves a member up by swapping two orders", async () => {
    await requestAs(team.admin.user, "PATCH", `/api/members/${team.ops.member}`, { order: 2_000_000_001 });
    await requestAs(team.admin.user, "PATCH", `/api/members/${team.member.member}`, { order: 2_000_000_002 });
    await requestAs(team.admin.user, "PATCH", `/api/members/${team.member.member}`, { order: 2_000_000_001 });
    await requestAs(team.admin.user, "PATCH", `/api/members/${team.ops.member}`, { order: 2_000_000_002 });
    const list = (await requestAs(team.admin.user, "GET", "/api/members")).json() as { id: number }[];
    expect(list.slice(-2).map((member) => member.id)).toEqual([team.member.member, team.ops.member]);
  });

  // A member made admin gets the admin role and every permission on their next request.
  it("makes a member an admin", async () => {
    await requestAs(team.admin.user, "PATCH", `/api/members/${team.member.member}`, { role: "admin" });
    const me = (await requestAs(team.member.user, "GET", "/api/me")).json();
    expect(me.role).toBe("admin");
    expect(Object.values(me.can).every(Boolean)).toBe(true);
  });

  // An admin may take the admin role from another admin while an admin with an email remains.
  it("lets an admin change another admin's role", async () => {
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${team.secondAdmin.member}`, { role: "member" });
    expect(response.statusCode).toBe(200);
    expect(response.json().role).toBe("member");
  });

  // Taking the role from the only active admin with an email is refused, and nothing is saved.
  it("refuses a role change that leaves no active admin with an email", async () => {
    await client.query("UPDATE team_members SET active = false WHERE role = 'admin' AND id <> $1", [team.admin.member]);
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${team.admin.member}`, { role: "ops" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "The team must keep at least one active admin with an email." });
    const saved = await client.query("SELECT role FROM team_members WHERE id = $1", [team.admin.member]);
    expect(saved.rows[0].role).toBe("admin");
    expect(await readMemberHistory(team.admin.member)).toEqual([]);
  });

  // Bad values are refused with the field's message and nothing is saved.
  it.each([
    [{ name: "  " }, "name: Give a first name."],
    [{ name: null }, "name: Give a first name."],
    [{ color: "red" }, "color: Write the colour as #rrggbb."],
    [{ role: "owner" }, 'role: Invalid option: expected one of "admin"|"ops"|"member"'],
    [{ mgr: "yes" }, "mgr: Invalid input: expected boolean, received string"],
    [{ order: 1.5 }, "order: Invalid input: expected int, received number"],
    [{ fullName: "x".repeat(201) }, "fullName: Keep it under 200 characters."],
  ])("refuses %j with 400", async (payload, error) => {
    const response = await requestAs(team.admin.user, "PATCH", `/api/members/${team.member.member}`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(await readMemberHistory(team.member.member)).toEqual([]);
  });

  // Only admins edit members; ops and members get the artifact's message and nothing changes.
  it.each(["ops", "member"] as const)("refuses %s with 403", async (role) => {
    const response = await requestAs(team[role].user, "PATCH", `/api/members/${team.member.member}`, { mgr: true });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can change team members." });
    expect(await readMemberHistory(team.member.member)).toEqual([]);
  });

  // A login with no team member is refused with 403, and nobody signed in with 401.
  it("refuses an unlinked login with 403 and nobody signed in with 401", async () => {
    const url = `/api/members/${team.member.member}`;
    expect((await requestAs(unlinkedUserId, "PATCH", url, { mgr: true })).statusCode).toBe(403);
    expect((await requestSignedOut("PATCH", url, { mgr: true })).statusCode).toBe(401);
  });
});

describe("PUT /api/settings/perms/:permission/:role", () => {
  // Ticking a cell answers the whole matrix, and GET /api/settings shows it.
  it("sets one cell and answers the matrix", async () => {
    const response = await requestAs(team.admin.user, "PUT", "/api/settings/perms/goals/member", { allowed: true });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ...defaultAppSettings.perms, goals: { ops: 1, member: 1 } });
    const settings = (await requestAs(team.member.user, "GET", "/api/settings")).json();
    expect(settings.perms.goals).toEqual({ ops: 1, member: 1 });
  });

  // The change applies to the member's next request: GET /api/me and a route that needs `goals`.
  it("gives a member a permission on their next request", async () => {
    const quarter = "/api/settings/quarters/2099-Q1";
    expect((await requestAs(team.member.user, "PUT", quarter, { hidden: true })).statusCode).toBe(403);
    await requestAs(team.admin.user, "PUT", "/api/settings/perms/goals/member", { allowed: true });
    expect((await requestAs(team.member.user, "GET", "/api/me")).json().can.goals).toBe(true);
    expect((await requestAs(team.member.user, "PUT", quarter, { hidden: true })).statusCode).toBe(200);
  });

  // Unticking a cell takes the permission from that role only.
  it("takes a permission from ops", async () => {
    await requestAs(team.admin.user, "PUT", "/api/settings/perms/approve/ops", { allowed: false });
    expect((await requestAs(team.ops.user, "GET", "/api/me")).json().can.approve).toBe(false);
    expect((await requestAs(team.admin.user, "GET", "/api/me")).json().can.approve).toBe(true);
  });

  // An unknown permission or role, including the fixed admin column, answers 404.
  it.each([
    ["/api/settings/perms/fly/member", "No such permission."],
    ["/api/settings/perms/goals/admin", "No such role."],
    ["/api/settings/perms/goals/boss", "No such role."],
  ])("answers 404 for %s", async (url, error) => {
    const response = await requestAs(team.admin.user, "PUT", url, { allowed: true });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error });
  });

  // A body without a true or false `allowed`, or with other keys, is refused and the matrix stays.
  it.each([[{}], [{ allowed: "yes" }], [{ allowed: true, ops: 1 }]])("refuses %j with 400", async (payload) => {
    const response = await requestAs(team.admin.user, "PUT", "/api/settings/perms/goals/member", payload);
    expect(response.statusCode).toBe(400);
    const settings = (await requestAs(team.admin.user, "GET", "/api/settings")).json();
    expect(settings.perms).toEqual(defaultAppSettings.perms);
  });

  // Only admins change the matrix; ops and members get the artifact's message and nothing changes.
  it.each(["ops", "member"] as const)("refuses %s with 403", async (role) => {
    const response = await requestAs(team[role].user, "PUT", "/api/settings/perms/goals/member", { allowed: true });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can change permissions." });
    const settings = (await requestAs(team.admin.user, "GET", "/api/settings")).json();
    expect(settings.perms.goals.member).toBe(0);
  });

  // A login with no team member is refused with 403, and nobody signed in with 401.
  it("refuses an unlinked login with 403 and nobody signed in with 401", async () => {
    const url = "/api/settings/perms/goals/member";
    expect((await requestAs(unlinkedUserId, "PUT", url, { allowed: true })).statusCode).toBe(403);
    expect((await requestSignedOut("PUT", url, { allowed: true })).statusCode).toBe(401);
  });
});
