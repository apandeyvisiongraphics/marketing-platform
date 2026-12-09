import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like requests.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role, and a login no team member has; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let unlinkedUserId = 0;

// A valid create body: what the "+ Goal" modal sends. The quarter is added in beforeEach.
const goalBody = { title: "Grow trade show leads", quarter: "2091-Q1" };

// The refusal for a role without `goals` (legacy L:3659).
const goalsRefusal = { error: "Your role can view goals but not change them. Ask Priyanka or Amit." };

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
  const email = `${name.toLowerCase()}@goals.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "PUT" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Adds a goal as the given login and returns it as the API answered.
async function createGoalAs(userId: number, body: object = goalBody) {
  const response = await requestAs(userId, "POST", "/api/goals", body);
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Adds a KPI straight to the database and returns its id.
async function addKpi(name: string, archived = false): Promise<number> {
  const result = await client.query("INSERT INTO kpis (name, archived) VALUES ($1, $2) RETURNING id", [name, archived]);
  return Number(result.rows[0].id);
}

// Reads the history rows written about a goal, oldest first.
async function readHistory(goalId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'goals' AND record_id = $1 ORDER BY id`,
    [goalId],
  );
  return result.rows;
}

// Reads one quarter row as stored.
async function readQuarter(id: string) {
  const result = await client.query("SELECT id, hidden, archived, sort_order FROM quarters WHERE id = $1", [id]);
  return result.rows[0];
}

// Opens the test transaction and adds the default app settings, the quarters, brand and activity type used here, and the team.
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
  await client.query("INSERT INTO quarters (id, sort_order) VALUES ('2091-Q1', 1), ('2091-Q2', 2) ON CONFLICT (id) DO NOTHING");
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('brands', 'vg', 'Vision Graphics'), ('activityTypes', 'c_case', 'Case study')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Goaladmin", "admin");
  team.ops = await addPerson("Goalops", "ops");
  team.member = await addPerson("Goalmember", "member");
  const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@goals.test') RETURNING id");
  unlinkedUserId = Number(unlinked.rows[0].id);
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

describe("POST /api/goals", () => {
  // A new goal gets the artifact's defaults (SPEC:45): Not started, no brand, empty description and metric, ordered by
  // its creation time; the server writes the audit fields and a "created" history line.
  it("adds a goal with the server's defaults", async () => {
    const before = Date.now();
    const created = await createGoalAs(team.ops.user, { ...goalBody, title: "  Grow trade show leads  ", owner: team.member.member });
    expect(created).toMatchObject({
      title: "Grow trade show leads",
      quarter: "2091-Q1",
      owner: team.member.member,
      gstatus: "not",
      brand: null,
      stratId: null,
      desc: "",
      metric: { name: null, unit: "#", dir: "up", base: null, target: null, current: null },
      kpiIds: [],
      archived: false,
      demo: false,
      commentCount: 0,
      createdBy: team.ops.member,
      updatedBy: team.ops.member,
    });
    expect(created.order).toBeGreaterThanOrEqual(before);
    expect(created.order).toBeLessThanOrEqual(Date.now());
    expect(await readHistory(created.id)).toEqual([{ by: team.ops.member, action: "created", field: null, old_value: null, new_value: null }]);
  });

  // Without an owner the goal has none.
  it("adds a goal without an owner", async () => {
    expect((await createGoalAs(team.admin.user)).owner).toBeNull();
  });

  // Bad input answers 400 with a message and saves nothing.
  it.each([
    [{ ...goalBody, title: "  " }, "title: Name the goal first."],
    [{ ...goalBody, title: "x".repeat(201) }, "title: Keep it under 200 characters."],
    [{ title: "No quarter" }, "quarter: Invalid input: expected string, received undefined"],
    [{ ...goalBody, quarter: "Q1 2091" }, "quarter: Write the quarter as YYYY-Qn, for example 2026-Q1."],
    [{ ...goalBody, quarter: "2091-Q4" }, "quarter: This quarter is not in the list."],
    [{ ...goalBody, owner: 2147483000 }, "owner: No active team member has this id."],
    [{ ...goalBody, owner: 99999999999 }, "owner: Too big: expected number to be <=2147483647"],
    [{ ...goalBody, gstatus: "on" }, 'Unrecognized key: "gstatus"'],
  ])("refuses bad input %#", async (body, error) => {
    const before = await client.query("SELECT count(*)::int AS total FROM goals");
    const response = await requestAs(team.ops.user, "POST", "/api/goals", body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    const after = await client.query("SELECT count(*)::int AS total FROM goals");
    expect(after.rows[0].total).toBe(before.rows[0].total);
  });
});

describe("GET /api/goals", () => {
  // Every linked member sees the goals that are not deleted, in their saved order, with their linked KPIs.
  it("lists the goals that are not deleted in order", async () => {
    const first = await createGoalAs(team.ops.user);
    const second = await createGoalAs(team.ops.user, { ...goalBody, title: "Launch the new press" });
    const deleted = await createGoalAs(team.ops.user, { ...goalBody, title: "Old goal" });
    await requestAs(team.ops.user, "DELETE", `/api/goals/${deleted.id}`);
    const response = await requestAs(team.member.user, "GET", "/api/goals");
    expect(response.statusCode).toBe(200);
    const ids = response.json().map((goal: { id: number }) => goal.id);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
    expect(ids).not.toContain(deleted.id);
  });
});

describe("PATCH /api/goals/:id", () => {
  // Only the sent fields change, each metric field on its own, with one history line per changed field.
  it("changes only the sent fields and metric fields", async () => {
    const created = await createGoalAs(team.ops.user);
    const first = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, {
      gstatus: "risk",
      brand: "vg",
      stratId: "s1",
      desc: "Leads from the stand",
      quarter: "2091-Q2",
      metric: { name: "Qualified leads", target: 120 },
    });
    expect(first.statusCode).toBe(200);
    const second = await requestAs(team.admin.user, "PATCH", `/api/goals/${created.id}`, { metric: { current: 45.5, dir: "down" } });
    expect(second.json()).toMatchObject({
      title: goalBody.title,
      gstatus: "risk",
      brand: "vg",
      stratId: "s1",
      desc: "Leads from the stand",
      quarter: "2091-Q2",
      metric: { name: "Qualified leads", unit: "#", dir: "down", base: null, target: 120, current: 45.5 },
      updatedBy: team.admin.member,
    });
    expect((await readHistory(created.id)).slice(1)).toEqual([
      { by: team.ops.member, action: "updated", field: "quarter", old_value: "2091-Q1", new_value: "2091-Q2" },
      { by: team.ops.member, action: "updated", field: "gstatus", old_value: "not", new_value: "risk" },
      { by: team.ops.member, action: "updated", field: "brand", old_value: null, new_value: "vg" },
      { by: team.ops.member, action: "updated", field: "stratId", old_value: null, new_value: "s1" },
      { by: team.ops.member, action: "updated", field: "desc", old_value: "", new_value: "Leads from the stand" },
      { by: team.ops.member, action: "updated", field: "metric.name", old_value: null, new_value: "Qualified leads" },
      { by: team.ops.member, action: "updated", field: "metric.target", old_value: null, new_value: 120 },
      { by: team.admin.member, action: "updated", field: "metric.dir", old_value: "up", new_value: "down" },
      { by: team.admin.member, action: "updated", field: "metric.current", old_value: null, new_value: 45.5 },
    ]);
  });

  // A value equal to the stored one is not a change: no history line is written.
  it("writes nothing for an unchanged value", async () => {
    const created = await createGoalAs(team.ops.user);
    const response = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, { title: goalBody.title, metric: { unit: "#" } });
    expect(response.statusCode).toBe(200);
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // kpiIds replaces the linked KPIs; each new one must exist and not be archived (decision 2). A KPI archived after it
  // was linked stays linked.
  it("replaces the linked KPIs and refuses unknown or archived ones", async () => {
    const created = await createGoalAs(team.ops.user);
    const [leads, visits] = [await addKpi("Leads"), await addKpi("Visits")];
    const archived = await addKpi("Old KPI", true);
    const linked = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, { kpiIds: [visits, leads, leads] });
    expect(linked.json().kpiIds).toEqual([leads, visits].sort((first, second) => first - second));
    for (const kpiIds of [[leads, archived], [leads, 2147483000]]) {
      const refused = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, { kpiIds });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error: "kpiIds: Each KPI must exist and not be archived." });
    }
    await client.query("UPDATE kpis SET archived = true WHERE id = $1", [visits]);
    const kept = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, { kpiIds: [visits] });
    expect(kept.json().kpiIds).toEqual([visits]);
    const history = await readHistory(created.id);
    expect(history.at(-1)).toMatchObject({ field: "kpiIds", new_value: [visits] });
    expect(history).toHaveLength(3);
  });

  // The DEMO label is admin only, with the items' message (decision 9).
  it("lets only an admin change the DEMO label", async () => {
    const created = await createGoalAs(team.ops.user);
    const asOps = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, { demo: true });
    expect(asOps.statusCode).toBe(403);
    expect(asOps.json()).toEqual({ error: "Only Amit can change DEMO labels." });
    const asAdmin = await requestAs(team.admin.user, "PATCH", `/api/goals/${created.id}`, { demo: true, archived: true, order: 5 });
    expect(asAdmin.json()).toMatchObject({ demo: true, archived: true, order: 5 });
  });

  // Bad input answers 400 and changes nothing.
  it.each([
    [{}, "Send at least one field to change."],
    [{ metric: {} }, "metric: Send at least one metric field to change."],
    [{ metric: { unit: "kg" } }, 'metric.unit: Invalid option: expected one of "#"|"$"|"%"|"dec"'],
    [{ metric: { target: "ten" } }, "metric.target: Invalid input: expected number, received string"],
    [{ metric: { name: "x".repeat(201) } }, "metric.name: Keep it under 200 characters."],
    [{ metric: { other: 1 } }, 'metric: Unrecognized key: "other"; metric: Send at least one metric field to change.'],
    [{ gstatus: "great" }, 'gstatus: Invalid option: expected one of "not"|"on"|"risk"|"off"|"done"'],
    [{ desc: "x".repeat(20001) }, "desc: Keep it under 20000 characters."],
    [{ title: "" }, "title: Name the goal first."],
    [{ quarter: "2091-Q4" }, "quarter: This quarter is not in the list."],
    [{ brand: "nothing" }, "brand: This code is not in the brands list."],
    [{ owner: 2147483000 }, "owner: No active team member has this id."],
    [{ kpiIds: Array.from({ length: 101 }, (_, index) => index + 1) }, "kpiIds: A goal can link at most 100 KPIs."],
    [{ order: 1.5 }, "order: Invalid input: expected int, received number"],
    [{ progress: 50 }, 'Unrecognized key: "progress"; Send at least one field to change.'],
  ])("refuses bad input %#", async (body, error) => {
    const created = await createGoalAs(team.ops.user);
    const response = await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // A malformed id answers 400, an unknown or deleted one 404.
  it("answers 400 for a bad id and 404 for an unknown or deleted goal", async () => {
    const badId = await requestAs(team.ops.user, "PATCH", "/api/goals/99999999999", { title: "x" });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({ error: "The goal id must be a whole number." });
    const created = await createGoalAs(team.ops.user);
    await requestAs(team.ops.user, "DELETE", `/api/goals/${created.id}`);
    for (const id of [999999999, created.id]) {
      const response = await requestAs(team.ops.user, "PATCH", `/api/goals/${id}`, { title: "x" });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "Goal not found." });
    }
  });
});

describe("DELETE /api/goals/:id", () => {
  // A goal moves to the trash: deletedAt and deletedBy are set, "deleted" history is written, and linked work keeps
  // its goal. A second delete answers 404.
  it("moves a goal to the trash and keeps the linked work's goal", async () => {
    const created = await createGoalAs(team.ops.user);
    const item = await requestAs(team.ops.user, "POST", "/api/items", { kind: "task", title: "Stand video", goalId: created.id, actType: "c_case" });
    const response = await requestAs(team.ops.user, "DELETE", `/api/goals/${created.id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const stored = await client.query("SELECT deleted_at IS NOT NULL AS deleted, deleted_by FROM goals WHERE id = $1", [created.id]);
    expect(stored.rows[0]).toEqual({ deleted: true, deleted_by: team.ops.member });
    expect((await readHistory(created.id)).at(-1)).toEqual({ by: team.ops.member, action: "deleted", field: null, old_value: null, new_value: null });
    expect((await requestAs(team.ops.user, "GET", `/api/items/${item.json().id}`)).json().goalId).toBe(created.id);
    const again = await requestAs(team.ops.user, "DELETE", `/api/goals/${created.id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: "Goal not found." });
  });

  // A malformed id answers 400.
  it("answers 400 for a bad id", async () => {
    const response = await requestAs(team.ops.user, "DELETE", "/api/goals/abc");
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "The goal id must be a whole number." });
  });
});

describe("PUT /api/settings/quarters/:id", () => {
  // A missing quarter is created, shown and not archived unless sent otherwise; it then appears in the settings.
  it("creates a missing quarter", async () => {
    const response = await requestAs(team.ops.user, "PUT", "/api/settings/quarters/2091-Q3", { order: 3 });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ id: "2091-Q3", hidden: false, archived: false });
    expect(await readQuarter("2091-Q3")).toEqual({ id: "2091-Q3", hidden: false, archived: false, sort_order: 3 });
    const settings = (await requestAs(team.member.user, "GET", "/api/settings")).json();
    expect(settings.quarters).toContainEqual({ id: "2091-Q3", hidden: false, archived: false });
  });

  // Only the sent fields of an existing quarter change.
  it("changes only the sent fields of a quarter", async () => {
    const hidden = await requestAs(team.admin.user, "PUT", "/api/settings/quarters/2091-Q1", { hidden: true });
    expect(hidden.json()).toEqual({ id: "2091-Q1", hidden: true, archived: false });
    await requestAs(team.ops.user, "PUT", "/api/settings/quarters/2091-Q1", { archived: true });
    expect(await readQuarter("2091-Q1")).toEqual({ id: "2091-Q1", hidden: true, archived: true, sort_order: 1 });
  });

  // A malformed id or body answers 400 and creates nothing.
  it.each([
    ["Q3-2091", {}, "The quarter id must look like 2026-Q1."],
    ["2091-Q5", {}, "The quarter id must look like 2026-Q1."],
    ["2091-Q3", { hidden: "yes" }, "hidden: Invalid input: expected boolean, received string"],
    ["2091-Q3", { order: 2147483648 }, "order: Too big: expected number to be <=2147483647"],
    ["2091-Q3", { name: "Q3" }, 'Unrecognized key: "name"'],
  ])("refuses %s %j", async (id, body, error) => {
    const response = await requestAs(team.ops.user, "PUT", `/api/settings/quarters/${id}`, body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(await readQuarter("2091-Q3")).toBeUndefined();
  });
});

describe("goal permissions", () => {
  // A member without `goals` (the default) can view goals but every goal and quarter write is refused with the
  // artifact's message, and nothing changes.
  it("refuses every write of a member without goals", async () => {
    const created = await createGoalAs(team.ops.user);
    expect((await requestAs(team.member.user, "GET", "/api/goals")).statusCode).toBe(200);
    const writes = [
      ["POST", "/api/goals", goalBody],
      ["PATCH", `/api/goals/${created.id}`, { title: "Changed" }],
      ["DELETE", `/api/goals/${created.id}`, undefined],
      ["PUT", "/api/settings/quarters/2091-Q3", { hidden: true }],
    ] as const;
    // One at a time: the test's single database connection cannot run two requests' queries at once.
    for (const [method, url, payload] of writes) {
      const response = await requestAs(team.member.user, method, url, payload);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual(goalsRefusal);
    }
    expect(await readHistory(created.id)).toHaveLength(1);
    expect(await readQuarter("2091-Q3")).toBeUndefined();
  });

  // A member given `goals` in the matrix may write goals and quarters.
  it("lets a member with goals write", async () => {
    await client.query(`UPDATE app_settings SET value = jsonb_set(value, '{goals,member}', '1') WHERE key = 'perms'`);
    const created = await createGoalAs(team.member.user);
    expect((await requestAs(team.member.user, "PATCH", `/api/goals/${created.id}`, { gstatus: "on" })).statusCode).toBe(200);
    expect((await requestAs(team.member.user, "PUT", "/api/settings/quarters/2091-Q3", {})).statusCode).toBe(200);
  });

  // An unlinked account is refused on every goal route, reads included.
  it.each([
    ["GET", "/api/goals", undefined],
    ["POST", "/api/goals", goalBody],
    ["PATCH", "/api/goals/1", { title: "x" }],
    ["DELETE", "/api/goals/1", undefined],
    ["PUT", "/api/settings/quarters/2091-Q3", {}],
    ["GET", "/api/legacy/goals/gl-1", undefined],
  ] as const)("refuses an unlinked account on %s %s", async (method, url, payload) => {
    const response = await requestAs(unlinkedUserId, method, url, payload);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
  });
});

describe("GET /api/legacy/goals/:legacyId", () => {
  // An imported goal is found by its old artifact id; a deleted or unknown one answers 404.
  it("finds a goal by its old id", async () => {
    const created = await createGoalAs(team.ops.user);
    await client.query("UPDATE goals SET legacy_id = 'gl-test-legacy' WHERE id = $1", [created.id]);
    const found = await requestAs(team.member.user, "GET", "/api/legacy/goals/gl-test-legacy");
    expect(found.json()).toEqual({ type: "goals", id: created.id });
    await requestAs(team.ops.user, "DELETE", `/api/goals/${created.id}`);
    const deleted = await requestAs(team.member.user, "GET", "/api/legacy/goals/gl-test-legacy");
    expect(deleted.statusCode).toBe(404);
  });
});

describe("GET /api/history?type=goals", () => {
  // A moment before every line the test writes.
  const since = () => new Date(Date.now() - 60 * 60 * 1000).toISOString();

  // Every goal field change reads as in the drawer's history, newest first, with the goal as `ref` (F16).
  it("lists goal lines with their text and goal", async () => {
    const created = await createGoalAs(team.ops.user);
    const kpiId = await addKpi("Booth leads");
    const changes = [
      { title: "Trade show leads" },
      { quarter: "2091-Q2" },
      { owner: team.ops.member },
      { gstatus: "on" },
      { brand: "vg" },
      { stratId: "s1" },
      { desc: "Leads from the stand" },
      { metric: { name: "Qualified leads" } },
      { metric: { unit: "%" } },
      { metric: { dir: "down" } },
      { metric: { base: 10 } },
      { metric: { target: 120 } },
      { metric: { current: 45.5 } },
      { kpiIds: [kpiId] },
      { order: 5 },
      { archived: true },
    ];
    for (const change of changes) {
      expect((await requestAs(team.ops.user, "PATCH", `/api/goals/${created.id}`, change)).statusCode).toBe(200);
    }
    expect((await requestAs(team.admin.user, "PATCH", `/api/goals/${created.id}`, { demo: true })).statusCode).toBe(200);
    const response = await requestAs(team.member.user, "GET", `/api/history?since=${since()}&type=goals`);
    expect(response.statusCode).toBe(200);
    const lines = response.json().filter((entry: { ref: { id: number } }) => entry.ref.id === created.id);
    expect(lines[0]).toMatchObject({ ref: { type: "goals", id: created.id }, by: team.admin.member, action: "updated", field: "demo" });
    expect(lines.map((entry: { t: string }) => entry.t)).toEqual([
      "Marked as DEMO / placeholder",
      "Archived",
      "Re-ordered",
      "Linked KPIs: None → Booth leads",
      "Goal metric now 45.5",
      "Target: — → 120",
      "Starting value: — → 10",
      "Better when: Higher → Lower",
      "Unit: Count → Percent",
      "Metric: — → Qualified leads",
      "Details edited",
      "Strategy: — → s1",
      "Brand: — → Vision Graphics",
      "Status: Not started → On track",
      "Owner: No owner → Goalops",
      "Quarter: 2091-Q1 → 2091-Q2",
      "Title: Grow trade show leads → Trade show leads",
      "Created",
    ]);
  });

  // memberId keeps only that member's lines; a deleted goal's lines are left out; without `type` or with
  // `type=items` the answer is the items' history, as before.
  it("filters by member, leaves out deleted goals and keeps items as the default", async () => {
    const kept = await createGoalAs(team.ops.user);
    await requestAs(team.admin.user, "PATCH", `/api/goals/${kept.id}`, { gstatus: "done" });
    const deleted = await createGoalAs(team.admin.user);
    await requestAs(team.admin.user, "DELETE", `/api/goals/${deleted.id}`);
    const byAdmin = await requestAs(team.member.user, "GET", `/api/history?since=${since()}&type=goals&memberId=${team.admin.member}`);
    const adminLines = byAdmin.json().filter((entry: { ref: { id: number } }) => [kept.id, deleted.id].includes(entry.ref.id));
    expect(adminLines).toMatchObject([{ ref: { type: "goals", id: kept.id }, by: team.admin.member, t: "Status: Not started → Achieved" }]);
    for (const url of [`/api/history?since=${since()}`, `/api/history?since=${since()}&type=items`]) {
      const response = await requestAs(team.member.user, "GET", url);
      expect(response.statusCode).toBe(200);
      expect(response.json().filter((entry: { ref: { type: string } }) => entry.ref.type !== "items")).toEqual([]);
    }
  });

  // Record types without a history feed are refused, and nobody signed in gets 401.
  it("refuses a bad type with 400 and a signed-out caller with 401", async () => {
    for (const type of ["requests", "updates", "goal"]) {
      expect((await requestAs(team.member.user, "GET", `/api/history?since=${since()}&type=${type}`)).statusCode).toBe(400);
    }
    const signedOut = await buildApp({ db, devAuth: true, storage: testStorage }).inject({
      method: "GET",
      url: `/api/history?since=${since()}&type=goals`,
    });
    expect(signedOut.statusCode).toBe(401);
  });
});
