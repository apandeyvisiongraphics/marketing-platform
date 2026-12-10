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

// The logins of every test; filled with their new ids in beforeEach.
const people = { admin: 0, ops: 0, member: 0, unlinked: 0 };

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

// Adds a login and a team member with the same email and returns the login id.
async function addPerson(name: string, role: string): Promise<number> {
  const user = await addLogin(name);
  await client.query("INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4)", [
    name,
    `${name.toLowerCase()}@settings.test`,
    role,
    user,
  ]);
  return user;
}

// Adds a login with no team member and returns its id.
async function addLogin(name: string): Promise<number> {
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [
    name,
    `${name.toLowerCase()}@settings.test`,
  ]);
  return Number(user.rows[0].id);
}

// Sends one PUT or GET as the given login (or nobody, when null) to a fresh app on the test database.
function requestAs(userId: number | null, method: "GET" | "PUT", url: string, payload?: object) {
  const headers = userId === null ? {} : { "x-dev-user-id": String(userId) };
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers });
}

// Reads every setting as the admin, as the Settings page does.
async function readSettings() {
  const response = await requestAs(people.admin, "GET", "/api/settings");
  expect(response.statusCode).toBe(200);
  return response.json();
}

// Opens the test transaction on empty lists and templates, as CI's new database has, with the default app settings,
// two brands and one work type, and the team.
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
  await client.query("DELETE FROM project_template_milestones");
  await client.query("DELETE FROM project_templates");
  await client.query("DELETE FROM list_values");
  await client.query(
    `INSERT INTO list_values (list, code, name, color, domain, sort_order) VALUES
       ('brands', 'vgc', 'VGC', '#111111', 'vgc.com', 0), ('brands', 'idx', 'IDX', '#222222', NULL, 1),
       ('workTypes', 'design', 'Design', '#333333', NULL, 0)`,
  );
  people.admin = await addPerson("Settingsadmin", "admin");
  people.ops = await addPerson("Settingsops", "ops");
  people.member = await addPerson("Settingsmember", "member");
  people.unlinked = await addLogin("Settingsunlinked");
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

describe("PUT /api/settings/lists/:list/:code", () => {
  // A new value is shown, keeps its code and goes after the last one; GET /api/settings lists it there.
  it("adds a value at the end of the list", async () => {
    const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/new_brand", {
      name: "  New brand ",
      color: "#8e8e92",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: "new_brand", name: "New brand", color: "#8e8e92", hidden: false });
    const settings = await readSettings();
    expect(settings.brands.map((value: { id: string }) => value.id)).toEqual(["vgc", "idx", "new_brand"]);
  });

  // Renaming changes only the name; colour and website stay, and the code never changes.
  it("renames a value and keeps its other fields", async () => {
    const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/vgc", { name: "VGC Group" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: "vgc", name: "VGC Group", color: "#111111", domain: "vgc.com", hidden: false });
    const settings = await readSettings();
    expect(settings.brands[0]).toEqual(response.json());
  });

  // Hide and Use again flip hidden; the value stays in the list in its place.
  it("hides a value and uses it again", async () => {
    const hidden = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/idx", { name: "IDX", hidden: true });
    expect(hidden.json().hidden).toBe(true);
    expect((await readSettings()).brands[1]).toEqual({ id: "idx", name: "IDX", color: "#222222", hidden: true });
    const back = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/idx", { name: "IDX", hidden: false });
    expect(back.json().hidden).toBe(false);
    expect((await readSettings()).brands[1].hidden).toBe(false);
  });

  // Colour, website and area change when sent; an empty website clears it.
  it("changes the colour, the website and the area", async () => {
    const changed = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/idx", {
      name: "IDX",
      color: "#abcdef",
      domain: " idx.com ",
      area: "website",
    });
    expect(changed.json()).toEqual({ id: "idx", name: "IDX", color: "#abcdef", domain: "idx.com", area: "website", hidden: false });
    const cleared = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/idx", { name: "IDX", domain: "" });
    expect(cleared.json()).toEqual({ id: "idx", name: "IDX", color: "#abcdef", area: "website", hidden: false });
    expect((await readSettings()).brands[1]).toEqual(cleared.json());
  });

  // Operations may edit the activity types (SPEC:592), but no other list.
  it("lets Operations change activity types only", async () => {
    const allowed = await requestAs(people.ops, "PUT", "/api/settings/lists/activityTypes/call", { name: "Call" });
    expect(allowed.statusCode).toBe(200);
    expect((await readSettings()).activityTypes).toEqual([{ id: "call", name: "Call", hidden: false }]);
    const refused = await requestAs(people.ops, "PUT", "/api/settings/lists/brands/vgc", { name: "Taken" });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: "Only Amit can change settings." });
    expect((await readSettings()).brands[0].name).toBe("VGC");
  });

  // A member may change no list, not even the activity types.
  it("refuses a member", async () => {
    for (const list of ["brands", "activityTypes"]) {
      const response = await requestAs(people.member, "PUT", `/api/settings/lists/${list}/vgc`, { name: "Taken" });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "Only Amit can change settings." });
    }
    expect((await readSettings()).brands[0].name).toBe("VGC");
  });

  // Nobody signed in gets 401; a login with no team member gets 403.
  it("refuses a caller who is not signed in or not linked", async () => {
    const anonymous = await requestAs(null, "PUT", "/api/settings/lists/brands/vgc", { name: "Taken" });
    expect(anonymous.statusCode).toBe(401);
    const unlinked = await requestAs(people.unlinked, "PUT", "/api/settings/lists/brands/vgc", { name: "Taken" });
    expect(unlinked.statusCode).toBe(403);
    expect(unlinked.json()).toEqual({ error: "No team member is linked to this email." });
  });

  // An unknown list answers 404.
  it("answers 404 for an unknown list", async () => {
    const response = await requestAs(people.admin, "PUT", "/api/settings/lists/colours/red", { name: "Red" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "No such list." });
  });

  // A code with other characters or over 40 characters is refused and nothing is saved.
  it("refuses a bad code", async () => {
    for (const code of ["has%20space", "a".repeat(41), "dot.code"]) {
      const response = await requestAs(people.admin, "PUT", `/api/settings/lists/brands/${code}`, { name: "Bad" });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The code must be 1 to 40 letters, digits, _ or -." });
    }
    expect((await readSettings()).brands).toHaveLength(2);
  });

  // A bad body is refused: empty name, a colour that is not #rrggbb, an unknown area, or an unknown field.
  it("refuses a bad body", async () => {
    const bodies = [
      { body: { name: "  " }, error: "name: Give it a name." },
      { body: { name: "x".repeat(201) }, error: "name: Keep it under 200 characters." },
      { body: { name: "VGC", color: "red" }, error: "color: Write the colour as #rrggbb." },
      { body: { name: "VGC", domain: "d".repeat(201) }, error: "domain: Keep it under 200 characters." },
    ];
    for (const { body, error } of bodies) {
      const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/vgc", body);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error });
    }
    for (const body of [{ name: "VGC", area: "space" }, { name: "VGC", code: "other" }]) {
      const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/vgc", body);
      expect(response.statusCode).toBe(400);
    }
    expect((await readSettings()).brands[0]).toEqual({ id: "vgc", name: "VGC", color: "#111111", domain: "vgc.com", hidden: false });
  });
});

describe("PUT /api/settings/lists/:list/order", () => {
  // The list comes back in the sent order and GET /api/settings keeps it; "order" is not taken as a value code.
  it("puts the list in the new order", async () => {
    await requestAs(people.admin, "PUT", "/api/settings/lists/brands/third", { name: "Third" });
    const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/order", {
      codes: ["third", "vgc", "idx"],
    });
    expect(response.statusCode).toBe(200);
    expect(response.json().map((value: { id: string }) => value.id)).toEqual(["third", "vgc", "idx"]);
    const settings = await readSettings();
    expect(settings.brands.map((value: { id: string }) => value.id)).toEqual(["third", "vgc", "idx"]);
  });

  // Operations may arrange the activity types, but not the brands; a member neither.
  it("checks the same rights as a value change", async () => {
    await requestAs(people.admin, "PUT", "/api/settings/lists/activityTypes/call", { name: "Call" });
    await requestAs(people.admin, "PUT", "/api/settings/lists/activityTypes/meet", { name: "Meet" });
    const allowed = await requestAs(people.ops, "PUT", "/api/settings/lists/activityTypes/order", {
      codes: ["meet", "call"],
    });
    expect(allowed.statusCode).toBe(200);
    const refused = [
      await requestAs(people.ops, "PUT", "/api/settings/lists/brands/order", { codes: ["idx", "vgc"] }),
      await requestAs(people.member, "PUT", "/api/settings/lists/activityTypes/order", { codes: ["call", "meet"] }),
    ];
    for (const response of refused) {
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "Only Amit can change settings." });
    }
    const settings = await readSettings();
    expect(settings.activityTypes.map((value: { id: string }) => value.id)).toEqual(["meet", "call"]);
    expect(settings.brands.map((value: { id: string }) => value.id)).toEqual(["vgc", "idx"]);
  });

  // A missing, extra, unknown or repeated code changes nothing.
  it("refuses codes that are not every code of the list once", async () => {
    for (const codes of [["idx"], ["idx", "vgc", "new"], ["idx", "other"], ["idx", "idx"], ["idx", "vgc", "vgc"]]) {
      const response = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/order", { codes });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "codes: Send every code of the list once." });
    }
    const settings = await readSettings();
    expect(settings.brands.map((value: { id: string }) => value.id)).toEqual(["vgc", "idx"]);
  });

  // A body that is not a list of codes, and an unknown list, are refused.
  it("refuses a bad body and an unknown list", async () => {
    const badBody = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/order", { codes: "vgc" });
    expect(badBody.statusCode).toBe(400);
    for (const code of ["a".repeat(41), "dot.code", ""]) {
      const badCode = await requestAs(people.admin, "PUT", "/api/settings/lists/brands/order", { codes: ["vgc", code] });
      expect(badCode.statusCode).toBe(400);
      expect(badCode.json()).toEqual({ error: "codes.1: The code must be 1 to 40 letters, digits, _ or -." });
    }
    const unknownList = await requestAs(people.admin, "PUT", "/api/settings/lists/colours/order", { codes: [] });
    expect(unknownList.statusCode).toBe(404);
    expect(unknownList.json()).toEqual({ error: "No such list." });
  });
});

describe("PUT /api/settings/templates/:code", () => {
  // "+ Add template" saves legacy tadd's new template; GET /api/settings lists it.
  it("creates a template with its milestones", async () => {
    const body = { name: "New template", type: null, ms: [["Kick-off", 0], ["Review", 7], ["Done", 14]] };
    const response = await requestAs(people.admin, "PUT", "/api/settings/templates/tp_abc123", body);
    expect(response.statusCode).toBe(200);
    const template = { id: "tp_abc123", name: "New template", kind: "project", type: null, ms: body.ms };
    expect(response.json()).toEqual(template);
    expect((await readSettings()).templates).toEqual([template]);
  });

  // Saving again renames it, sets the work type and replaces every milestone; a new template goes last.
  it("updates a template and replaces its milestones", async () => {
    await requestAs(people.admin, "PUT", "/api/settings/templates/tp_one", { name: "One", type: null, ms: [["A", 0], ["B", 3], ["C", 9]] });
    await requestAs(people.admin, "PUT", "/api/settings/templates/tp_two", { name: "Two", type: null, ms: [] });
    const response = await requestAs(people.admin, "PUT", "/api/settings/templates/tp_one", {
      name: " Launch ",
      type: "design",
      ms: [["Brief", 0], [" Go live ", 21]],
    });
    expect(response.statusCode).toBe(200);
    const updated = { id: "tp_one", name: "Launch", kind: "project", type: "design", ms: [["Brief", 0], ["Go live", 21]] };
    expect(response.json()).toEqual(updated);
    expect((await readSettings()).templates).toEqual([updated, { id: "tp_two", name: "Two", kind: "project", type: null, ms: [] }]);
  });

  // A type that is not a work-type code changes nothing.
  it("refuses an unknown work type", async () => {
    const response = await requestAs(people.admin, "PUT", "/api/settings/templates/tp_one", {
      name: "One",
      type: "vgc",
      ms: [["A", 0]],
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "type: This code is not in the workTypes list." });
    expect((await readSettings()).templates).toEqual([]);
  });

  // Empty names, negative or broken days, a missing field and a bad code are refused.
  it("refuses a bad body or code", async () => {
    const bodies = [
      { name: "", type: null, ms: [] },
      { name: "One", type: null, ms: [[" ", 1]] },
      { name: "One", type: null, ms: [["A", -1]] },
      { name: "One", type: null, ms: [["A", 1.5]] },
      { name: "One", ms: [] },
    ];
    for (const body of bodies) {
      const response = await requestAs(people.admin, "PUT", "/api/settings/templates/tp_one", body);
      expect(response.statusCode).toBe(400);
    }
    const badCode = await requestAs(people.admin, "PUT", "/api/settings/templates/tp.one", { name: "One", type: null, ms: [] });
    expect(badCode.statusCode).toBe(400);
    expect(badCode.json()).toEqual({ error: "The code must be 1 to 40 letters, digits, _ or -." });
    expect((await readSettings()).templates).toEqual([]);
  });

  // Only an admin may change templates: Operations and members get 403, nobody signed in 401, an unlinked login 403.
  it("refuses everyone but an admin", async () => {
    const body = { name: "One", type: null, ms: [] };
    for (const person of [people.ops, people.member]) {
      const response = await requestAs(person, "PUT", "/api/settings/templates/tp_one", body);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "Only Amit can change settings." });
    }
    expect((await requestAs(null, "PUT", "/api/settings/templates/tp_one", body)).statusCode).toBe(401);
    const unlinked = await requestAs(people.unlinked, "PUT", "/api/settings/templates/tp_one", body);
    expect(unlinked.statusCode).toBe(403);
    expect(unlinked.json()).toEqual({ error: "No team member is linked to this email." });
    expect((await readSettings()).templates).toEqual([]);
  });
});
