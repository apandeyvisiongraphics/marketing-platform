import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like goals.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed. The automatic KPI fixtures
// sit in 2001, a year no other data uses.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role, a login no team member has and a removed member; filled in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let unlinkedUserId = 0;
let inactiveMemberId = 0;

// A valid create body: what the "New KPI" form sends.
const kpiBody = {
  name: "Booth leads",
  group: "Leads & pipeline",
  unit: "#",
  target: 20,
  dir: "up",
  source: "CRM",
  headline: true,
  level: "company",
  brand: null,
  member: null,
  archived: false,
};

// The refusals of KPI writes (slice 9 brief, decision 1).
const definitionsRefusal = { error: "Only Amit can change KPI definitions." };
const numbersRefusal = { error: "Your role cannot enter numbers. Ask Priyanka or Amit." };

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

// Adds one row to a table with the given column values and returns its id.
async function insertRow(table: string, values: Record<string, unknown>): Promise<number> {
  const columns = Object.keys(values);
  const result = await client.query(
    `INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(", ")})
     VALUES (${columns.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`,
    Object.values(values),
  );
  return Number(result.rows[0].id);
}

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string) {
  const email = `${name.toLowerCase()}@kpis.test`;
  const user = await insertRow("users", { name, email });
  const member = await insertRow("team_members", { name, email, role, user_id: user });
  return { user, member };
}

// Adds a KPI straight to the database, as the import would, and returns its id.
function addKpi(values: Record<string, unknown>): Promise<number> {
  return insertRow("kpis", { sort_order: 1, ...values });
}

// Adds a work item straight to the database (a task unless told otherwise) and returns its id.
function addItem(values: Record<string, unknown>): Promise<number> {
  return insertRow("items", { kind: "task", title: "KPI fixture", sort_order: 0, ...values });
}

// Adds a request straight to the database and returns its id.
function addRequest(values: Record<string, unknown>): Promise<number> {
  return insertRow("requests", { title: "KPI fixture request", sort_order: 0, ...values });
}

// Adds one history line about a request.
async function addRequestHistory(requestId: number, values: Record<string, unknown>) {
  await insertRow("record_history", { record_type: "requests", record_id: requestId, ...values });
}

// Sends one request as the given login (none for 0) to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object) {
  const headers = userId === 0 ? {} : { "x-dev-user-id": String(userId) };
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers });
}

// Adds a KPI as the admin through the API and returns it as answered.
async function createKpiAsAdmin(body: object = kpiBody) {
  const response = await requestAs(team.admin.user, "POST", "/api/kpis", body);
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Reads one KPI's values from GET /api/kpi-values as a map of month to value.
async function readValues(kpiId: number, from: string, to: string): Promise<Record<string, number | null>> {
  const response = await requestAs(team.member.user, "GET", `/api/kpi-values?from=${from}&to=${to}`);
  expect(response.statusCode).toBe(200);
  const values = response.json().filter((value: { kpiId: number }) => value.kpiId === kpiId);
  return Object.fromEntries(values.map((value: { month: string; v: number | null }) => [value.month, value.v]));
}

// Reads the history rows written about a KPI, oldest first.
async function readHistory(kpiId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'kpis' AND record_id = $1 ORDER BY id`,
    [kpiId],
  );
  return result.rows;
}

// Reads the typed value rows of a KPI.
async function readStoredValues(kpiId: number) {
  const result = await client.query('SELECT month, value::float8 AS value, "by" FROM kpi_values WHERE kpi_id = $1 ORDER BY month', [
    kpiId,
  ]);
  return result.rows;
}

// This month, India time, as "YYYY-MM".
function findThisMonth(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
}

// Opens the test transaction and adds the default app settings, a brand and the team.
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
  await client.query(
    "INSERT INTO list_values (list, code, name) VALUES ('brands', 'kpibrand', 'KPI Brand') ON CONFLICT (list, code) DO NOTHING",
  );
  team.admin = await addPerson("Kpiadmin", "admin");
  team.ops = await addPerson("Kpiops", "ops");
  team.member = await addPerson("Kpimember", "member");
  unlinkedUserId = await insertRow("users", { name: "Kpinobody", email: "kpinobody@kpis.test" });
  inactiveMemberId = await insertRow("team_members", { name: "Kpigone", role: "member", active: false });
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

describe("GET /api/kpis", () => {
  // Every linked member sees the KPIs that are not deleted, archived ones too; a row the minimal table of slice 6 left
  // answers the artifact's defaults.
  it("lists KPIs that are not deleted, with defaults for unset columns", async () => {
    const minimal = await addKpi({ name: "Old KPI" });
    const archived = await addKpi({ name: "Archived KPI", archived: true });
    const deleted = await addKpi({ name: "Deleted KPI", deleted_at: new Date(), deleted_by: team.admin.member });
    const response = await requestAs(team.member.user, "GET", "/api/kpis");
    expect(response.statusCode).toBe(200);
    const kpis = response.json();
    expect(kpis).toContainEqual({
      id: minimal,
      name: "Old KPI",
      group: "Other",
      unit: "#",
      target: null,
      dir: "up",
      source: null,
      headline: false,
      level: "company",
      brand: null,
      member: null,
      auto: null,
      freq: "monthly",
      archived: false,
      demo: false,
      order: 1,
    });
    const ids = kpis.map((kpi: { id: number }) => kpi.id);
    expect(ids).toContain(archived);
    expect(ids).not.toContain(deleted);
  });

  // Nobody signed in answers 401; a login with no team member answers 403.
  it("refuses callers who are not linked team members", async () => {
    expect((await requestAs(0, "GET", "/api/kpis")).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "GET", "/api/kpis")).statusCode).toBe(403);
  });
});

describe("POST /api/kpis", () => {
  // The admin's new KPI is typed by hand, monthly, not DEMO, goes last, and has a "created" history line; the brand
  // and person a company-level KPI does not use are cleared.
  it("adds a KPI with the server's defaults and history", async () => {
    await addKpi({ name: "Far down", sort_order: 9_000_000_000_000 });
    const created = await createKpiAsAdmin({ ...kpiBody, name: "  Booth leads  ", brand: "kpibrand", member: team.member.member });
    expect(created).toMatchObject({
      ...kpiBody,
      auto: null,
      freq: "monthly",
      demo: false,
    });
    expect(created.order).toBe(9_000_000_000_001);
    const second = await createKpiAsAdmin({ ...kpiBody, level: "employee", member: team.member.member });
    expect(second).toMatchObject({ level: "employee", member: team.member.member, brand: null });
    expect(second.order).toBeGreaterThan(created.order);
    expect(await readHistory(created.id)).toEqual([
      { by: team.admin.member, action: "created", field: null, old_value: null, new_value: null },
    ]);
  });

  // A brand-level KPI keeps its brand from the brands list.
  it("adds a brand-level KPI", async () => {
    const created = await createKpiAsAdmin({ ...kpiBody, level: "brand", brand: "kpibrand", target: null, dir: "down" });
    expect(created).toMatchObject({ level: "brand", brand: "kpibrand", target: null, dir: "down" });
  });

  // The source is trimmed and empty text is saved as null (not set), on create and on change.
  it("saves an empty source as null", async () => {
    const created = await createKpiAsAdmin({ ...kpiBody, source: "   " });
    expect(created.source).toBeNull();
    const named = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { source: "  GA4  " });
    expect(named.json().source).toBe("GA4");
    const cleared = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { source: "" });
    expect(cleared.json().source).toBeNull();
    const stored = await client.query("SELECT source FROM kpis WHERE id = $1", [created.id]);
    expect(stored.rows[0].source).toBeNull();
  });

  // Operations and members are refused with the artifact's text; signed out answers 401 and unlinked 403. Nothing is saved.
  it("refuses everyone but an admin", async () => {
    for (const userId of [team.ops.user, team.member.user]) {
      const refused = await requestAs(userId, "POST", "/api/kpis", kpiBody);
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toEqual(definitionsRefusal);
    }
    expect((await requestAs(0, "POST", "/api/kpis", kpiBody)).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "POST", "/api/kpis", kpiBody)).statusCode).toBe(403);
    const stored = await client.query("SELECT count(*)::int AS total FROM kpis WHERE name = 'Booth leads'");
    expect(stored.rows[0].total).toBe(0);
  });

  // Bad input answers 400 with the form's message and saves nothing (decision 2).
  it("refuses bad input", async () => {
    const cases: [object, string][] = [
      [{ ...kpiBody, name: "   " }, "name: Name the KPI."],
      [{ ...kpiBody, name: "x".repeat(201) }, "name: Keep it under 200 characters."],
      [{ ...kpiBody, level: "brand" }, "brand: Choose the brand for a brand-level KPI."],
      [{ ...kpiBody, level: "employee" }, "member: Choose the person for an employee-level KPI."],
      [{ ...kpiBody, level: "brand", brand: "nobrand" }, "brand: This code is not in the brands list."],
      [{ ...kpiBody, level: "employee", member: inactiveMemberId }, "member: No active team member has this id."],
      [{ ...kpiBody, level: "employee", member: 2147483647 }, "member: No active team member has this id."],
      [{ ...kpiBody, group: "Other" }, "group: Pick a group from the list."],
      [{ ...kpiBody, target: 1e13 }, "target: Keep the number within a trillion either way."],
      [{ ...kpiBody, source: "x".repeat(201) }, "source: Keep it under 200 characters."],
    ];
    for (const [body, error] of cases) {
      const refused = await requestAs(team.admin.user, "POST", "/api/kpis", body);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error });
    }
    const { archived: _archived, ...withoutArchived } = kpiBody;
    for (const body of [{ ...kpiBody, auto: "ontime" }, { ...kpiBody, demo: true }, withoutArchived, { ...kpiBody, member: 9999999999 }]) {
      expect((await requestAs(team.admin.user, "POST", "/api/kpis", body)).statusCode).toBe(400);
    }
    const stored = await client.query("SELECT count(*)::int AS total FROM kpis WHERE name LIKE 'Booth leads%'");
    expect(stored.rows[0].total).toBe(0);
  });
});

describe("PATCH /api/kpis/:id", () => {
  // Only the sent fields change, each with a history line; the brand goes when the level stops being brand.
  it("changes the sent fields and writes history per field", async () => {
    const created = await createKpiAsAdmin();
    const changed = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, {
      target: 25,
      level: "brand",
      brand: "kpibrand",
      headline: true,
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ target: 25, level: "brand", brand: "kpibrand", headline: true });
    const company = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { level: "company", archived: true, order: 3 });
    expect(company.json()).toMatchObject({ level: "company", brand: null, archived: true, order: 3 });
    const history = await readHistory(created.id);
    expect(history.slice(1).map((line) => [line.field, line.old_value, line.new_value])).toEqual([
      ["target", 20, 25],
      ["level", "company", "brand"],
      ["brand", null, "kpibrand"],
      ["level", "brand", "company"],
      ["brand", "kpibrand", null],
      ["archived", false, true],
      ["order", created.order, 3],
    ]);
    expect(history.every((line) => line.by === team.admin.member)).toBe(true);
  });

  // A value equal to the stored one is not a change and writes nothing.
  it("writes nothing for unchanged values", async () => {
    const created = await createKpiAsAdmin();
    const same = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { name: "Booth leads", target: 20 });
    expect(same.statusCode).toBe(200);
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // Setting auto makes a KPI automatic (SPEC:536): its typed values are ignored, GET answers computed values, and
  // typing a value is refused. demo changes with a history line; freq "monthly" is no change.
  it("makes a KPI automatic and changes demo", async () => {
    const created = await createKpiAsAdmin();
    await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-07`, { v: 50 });
    await addRequest({ created_at: "2001-07-03T10:00:00+05:30" });
    const changed = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { auto: "requests", demo: true, freq: "monthly" });
    expect(changed.statusCode).toBe(200);
    expect(changed.json()).toMatchObject({ auto: "requests", demo: true, freq: "monthly" });
    const response = await requestAs(team.member.user, "GET", "/api/kpi-values?from=2001-07&to=2001-08");
    const values = response.json().filter((value: { kpiId: number }) => value.kpiId === created.id);
    expect(values).toEqual([
      { kpiId: created.id, month: "2001-07", v: 1, auto: true, by: null, at: null },
      { kpiId: created.id, month: "2001-08", v: 0, auto: true, by: null, at: null },
    ]);
    const refused = await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-07`, { v: 5 });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ error: "This KPI is calculated from Marketing Desk." });
    const history = await readHistory(created.id);
    expect(history.slice(1).map((line) => [line.field, line.old_value, line.new_value])).toEqual([
      ["auto", null, "requests"],
      ["demo", false, true],
    ]);
  });

  // Bad values of auto, freq and demo, an empty body, bad ids, and a missing brand for a brand level are refused.
  it("refuses bad input", async () => {
    const created = await createKpiAsAdmin();
    for (const body of [{ auto: "leads" }, { freq: "weekly" }, { demo: "yes" }]) {
      expect((await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, body)).statusCode).toBe(400);
    }
    const empty = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, {});
    expect(empty.json()).toEqual({ error: "Send at least one field to change." });
    const noBrand = await requestAs(team.admin.user, "PATCH", `/api/kpis/${created.id}`, { level: "brand" });
    expect(noBrand.statusCode).toBe(400);
    expect(noBrand.json()).toEqual({ error: "brand: Choose the brand for a brand-level KPI." });
    for (const id of ["abc", "0", "99999999999"]) {
      const refused = await requestAs(team.admin.user, "PATCH", `/api/kpis/${id}`, { target: 1 });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error: "The KPI id must be a whole number." });
    }
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // An unknown or deleted KPI answers 404; Operations and members are refused with the artifact's text.
  it("answers 404 for unknown or deleted KPIs and refuses non-admins", async () => {
    const deleted = await addKpi({ name: "Deleted KPI", deleted_at: new Date() });
    for (const id of [deleted, 999999999]) {
      const missing = await requestAs(team.admin.user, "PATCH", `/api/kpis/${id}`, { target: 1 });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: "No such KPI." });
    }
    const created = await createKpiAsAdmin();
    for (const userId of [team.ops.user, team.member.user]) {
      const refused = await requestAs(userId, "PATCH", `/api/kpis/${created.id}`, { target: 1 });
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toEqual(definitionsRefusal);
    }
    expect((await requestAs(0, "PATCH", `/api/kpis/${created.id}`, { target: 1 })).statusCode).toBe(401);
  });
});

describe("PUT /api/kpi-values/:kpiId/:month", () => {
  // A member with `numbers` saves a month, saves it again (one row, updated) and clears it with null.
  it("saves, updates and clears a month's value", async () => {
    const created = await createKpiAsAdmin();
    const saved = await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: 12 });
    expect(saved.statusCode).toBe(200);
    expect(saved.json()).toMatchObject({ kpiId: created.id, month: "2001-03", v: 12, auto: false, by: team.member.member });
    expect(Date.parse(saved.json().at)).not.toBeNaN();
    const updated = await requestAs(team.ops.user, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: -2.5 });
    expect(updated.json()).toMatchObject({ v: -2.5, by: team.ops.member });
    expect(await readStoredValues(created.id)).toEqual([{ month: "2001-03", value: -2.5, by: team.ops.member }]);
    expect(await readValues(created.id, "2001-01", "2001-06")).toEqual({ "2001-03": -2.5 });
    const cleared = await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: null });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toEqual({ kpiId: created.id, month: "2001-03", v: null, auto: false, by: null, at: null });
    expect(await readStoredValues(created.id)).toEqual([]);
    expect(await readValues(created.id, "2001-01", "2001-06")).toEqual({});
  });

  // An automatic KPI is calculated, so typing its value is refused; an archived, deleted or unknown KPI is no KPI.
  it("refuses automatic, archived, deleted and unknown KPIs", async () => {
    const automatic = await addKpi({ name: "Requests", auto: "requests" });
    const refused = await requestAs(team.member.user, "PUT", `/api/kpi-values/${automatic}/2001-03`, { v: 1 });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ error: "This KPI is calculated from Marketing Desk." });
    const archived = await addKpi({ name: "Archived", archived: true });
    const deleted = await addKpi({ name: "Deleted", deleted_at: new Date() });
    for (const id of [archived, deleted, 999999999]) {
      const missing = await requestAs(team.member.user, "PUT", `/api/kpi-values/${id}/2001-03`, { v: 1 });
      expect(missing.statusCode).toBe(404);
      expect(missing.json()).toEqual({ error: "No such KPI." });
    }
    const stored = await client.query("SELECT count(*)::int AS total FROM kpi_values WHERE kpi_id = ANY($1::int[])", [
      [automatic, archived, deleted],
    ]);
    expect(stored.rows[0].total).toBe(0);
  });

  // A bad id, month or value answers 400.
  it("refuses bad ids, months and values", async () => {
    const created = await createKpiAsAdmin();
    const cases: [string, object, string][] = [
      ["99999999999/2001-03", { v: 1 }, "The KPI id must be a whole number."],
      [`${created.id}/2001-13`, { v: 1 }, "Write the month as YYYY-MM (year 1900 to 9999), for example 2026-12."],
      [`${created.id}/2001-3`, { v: 1 }, "Write the month as YYYY-MM (year 1900 to 9999), for example 2026-12."],
      [`${created.id}/0000-01`, { v: 1 }, "Write the month as YYYY-MM (year 1900 to 9999), for example 2026-12."],
      [`${created.id}/2001-03`, { v: 1e13 }, "v: Keep the number within a trillion either way."],
      [`${created.id}/2001-03`, { v: "12" }, "v: Send a number."],
      [`${created.id}/2001-03`, {}, "v: Send a number."],
    ];
    for (const [path, body, error] of cases) {
      const refused = await requestAs(team.member.user, "PUT", `/api/kpi-values/${path}`, body);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error });
    }
    expect((await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: 1, by: 1 })).statusCode).toBe(400);
    expect(await readStoredValues(created.id)).toEqual([]);
  });

  // A role without `numbers` is refused with the artifact's text; signed out answers 401 and unlinked 403.
  it("refuses callers without numbers", async () => {
    const created = await createKpiAsAdmin();
    await client.query("UPDATE app_settings SET value = jsonb_set(value, '{numbers,member}', '0') WHERE key = 'perms'");
    const refused = await requestAs(team.member.user, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: 1 });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual(numbersRefusal);
    expect((await requestAs(0, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: 1 })).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "PUT", `/api/kpi-values/${created.id}/2001-03`, { v: 1 })).statusCode).toBe(403);
    expect(await readStoredValues(created.id)).toEqual([]);
  });
});

describe("GET /api/kpi-values", () => {
  // from and to are both required months of the years 1900 to 9999, from on or before to, at most 36 months; signed
  // out answers 401. A year-0 range with a check-in KPI is a 400, never a database error.
  it("refuses bad ranges", async () => {
    await addKpi({ name: "Check-ins", auto: "checkin" });
    const monthError = "Write the month as YYYY-MM (year 1900 to 9999), for example 2026-12.";
    const cases: [string, string][] = [
      ["from=0000-01&to=0000-02", `from: ${monthError}; to: ${monthError}`],
      ["from=1899-12&to=1900-01", `from: ${monthError}`],
      ["from=2001-03", "to: Invalid input: expected string, received undefined"],
      ["from=2001-05&to=2001-03", "from must be on or before to."],
      ["from=2001-01&to=2004-01", "from and to must be at most 36 months, both included."],
      ["from=2001-1&to=2001-03", `from: ${monthError}`],
    ];
    for (const [query, error] of cases) {
      const refused = await requestAs(team.member.user, "GET", `/api/kpi-values?${query}`);
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error });
    }
    expect((await requestAs(team.member.user, "GET", "/api/kpi-values?from=2001-01&to=2003-12")).statusCode).toBe(200);
    expect((await requestAs(0, "GET", "/api/kpi-values?from=2001-01&to=2001-02")).statusCode).toBe(401);
  });

  // Typed values of an automatic KPI are ignored, and automatic values stop at this month (India).
  it("computes automatic values up to this month only", async () => {
    const automatic = await addKpi({ name: "Requests", auto: "requests" });
    await client.query("INSERT INTO kpi_values (kpi_id, month, value) VALUES ($1, '2001-03', 99)", [automatic]);
    expect(await readValues(automatic, "2001-03", "2001-03")).toEqual({ "2001-03": 0 });
    const thisMonth = findThisMonth();
    const nextYear = `${Number(thisMonth.slice(0, 4)) + 1}${thisMonth.slice(4)}`;
    expect(Object.keys(await readValues(automatic, thisMonth, nextYear))).toEqual([thisMonth]);
    const response = await requestAs(team.member.user, "GET", `/api/kpi-values?from=${thisMonth}&to=${thisMonth}`);
    expect(response.json()).toContainEqual({ kpiId: automatic, month: thisMonth, v: expect.any(Number), auto: true, by: null, at: null });
  });
});

describe("automatic KPI values", () => {
  // On time: of the tasks and projects done in the month with a due date, the share done by it (India day).
  // DEMO, archived and deleted work, routines, work with no due date and open work are left out.
  it("computes on time", async () => {
    const kpi = await addKpi({ name: "On time", auto: "ontime" });
    await addItem({ status: "done", due_date: "2001-03-10", done_at: "2001-03-09T12:00:00+05:30" });
    await addItem({ status: "done", due_date: "2001-03-10", done_at: "2001-03-11T01:00:00+05:30" });
    await addItem({ kind: "project", status: "done", due_date: "2001-03-20", done_at: "2001-03-15T12:00:00+05:30" });
    const late = { status: "done", due_date: "2001-03-01", done_at: "2001-03-05T12:00:00+05:30" };
    await addItem({ ...late, demo: true });
    await addItem({ ...late, archived: true });
    await addItem({ ...late, deleted_at: new Date() });
    await addItem({ ...late, kind: "routine", cadence: "daily" });
    await addItem({ ...late, status: "doing" });
    await addItem({ status: "done", done_at: "2001-03-05T12:00:00+05:30" });
    const values = await readValues(kpi, "2001-03", "2001-04");
    expect(values["2001-03"]).toBeCloseTo(200 / 3);
    expect(values["2001-04"]).toBeNull();
  });

  // Turnaround: the average days from creation to the "converted" action of the month's converted requests; a month
  // with unparsed history on one of them is no data (Q42). DEMO and deleted requests are left out.
  it("computes request turnaround, with null for unparsed history", async () => {
    const kpi = await addKpi({ name: "Turnaround", auto: "turnaround" });
    const item = await addItem({});
    // Adds a request made at a time and converted the given number of days later, with its "converted" history line.
    const converted = async (createdAt: string, days: number, flags: Record<string, unknown> = {}) => {
      const request = await addRequest({ created_at: createdAt, converted_item_id: item, ...flags });
      const at = new Date(Date.parse(createdAt) + days * 86400000);
      await addRequestHistory(request, { at, action: "converted", field: "convertedTo" });
      return request;
    };
    await converted("2001-04-02T10:00:00+05:30", 2);
    await converted("2001-04-05T10:00:00+05:30", 4);
    await addRequest({ created_at: "2001-04-06T10:00:00+05:30", converted_item_id: item });
    await addRequest({ created_at: "2001-04-07T10:00:00+05:30" });
    await converted("2001-04-08T10:00:00+05:30", 30, { demo: true });
    await converted("2001-04-09T10:00:00+05:30", 30, { deleted_at: new Date() });
    const unparsed = await converted("2001-05-02T10:00:00+05:30", 1);
    await addRequestHistory(unparsed, { at: new Date("2001-05-02T12:00:00+05:30"), legacy_text: "Moved", legacy_parse_status: "unparsed" });
    const values = await readValues(kpi, "2001-04", "2001-06");
    expect(values["2001-04"]).toBeCloseTo(3);
    expect(values["2001-05"]).toBeNull();
    expect(values["2001-06"]).toBeNull();
  });

  // Check-in rate: each work day (Monday to Friday by default) an open owned project or task existed, it is expected;
  // the share with an entry that day. Work closed before a day, a task not started, unowned and DEMO work are left out.
  it("computes the check-in rate", async () => {
    const kpi = await addKpi({ name: "Check-ins", auto: "checkin" });
    const owner = team.member.member;
    const made = "2001-05-30T10:00:00+05:30";
    const open = await addItem({ owner_id: owner, created_at: made, status: "doing" });
    await addItem({ owner_id: owner, created_at: made, status: "done", done_at: "2001-05-30T12:00:00+05:30" });
    await addItem({ owner_id: owner, created_at: made, start_date: "2001-06-01" });
    await addItem({ owner_id: owner, created_at: made, demo: true });
    await addItem({ kind: "project", created_at: made });
    await addItem({ kind: "routine", cadence: "daily", owner_id: owner, created_at: made });
    await client.query(
      `INSERT INTO checkin_entries (date, member_id, item_id, health, item_kind, "by", at, updated_at)
       VALUES ('2001-05-30', $1, $2, 'on', 'task', $1, now(), now())`,
      [owner, open],
    );
    const values = await readValues(kpi, "2001-04", "2001-05");
    expect(values["2001-05"]).toBeCloseTo(100 / 3);
    expect(values["2001-04"]).toBeNull();
  });

  // Routines done: of the log rows whose period starts in the month (a week by its Monday, a month by its 1st;
  // quarters left out), the share done. DEMO and archived routines are left out.
  it("computes routines done", async () => {
    const kpi = await addKpi({ name: "Routines", auto: "routines" });
    const routine = await addItem({ kind: "routine", cadence: "weekly" });
    const demo = await addItem({ kind: "routine", cadence: "daily", demo: true });
    const archived = await addItem({ kind: "routine", cadence: "daily", archived: true });
    const log: [number, string, string][] = [
      [routine, "2001-06-04", "done"],
      [routine, "W2001-06-11", "skip"],
      [routine, "2001-06", "done"],
      [routine, "2001-Q2", "done"],
      [routine, "W2001-05-28", "todo"],
      [demo, "2001-06-05", "todo"],
      [archived, "2001-06-06", "todo"],
    ];
    for (const [itemId, periodKey, state] of log) {
      await client.query(
        `INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, $3, $4, now(), now())`,
        [itemId, periodKey, state, team.member.member],
      );
    }
    const values = await readValues(kpi, "2001-05", "2001-07");
    expect(values["2001-06"]).toBeCloseTo(200 / 3);
    expect(values["2001-05"]).toBe(0);
    expect(values["2001-07"]).toBeNull();
  });

  // Published: content published (or done with no stage) by its publish date, else done day. Content not yet
  // published, work that is not content, and archived content are left out; a month with none is 0.
  it("counts published content", async () => {
    const kpi = await addKpi({ name: "Published", auto: "published" });
    await addItem({ content_type: "blog", content_stage: "published", publish_date: "2001-07-10" });
    await addItem({ content_type: "blog", status: "done", done_at: "2001-07-20T10:00:00+05:30" });
    await addItem({ content_type: "blog", content_stage: "approved", publish_date: "2001-07-11" });
    await addItem({ content_type: "blog", content_stage: "published", publish_date: "2001-07-12", archived: true });
    await addItem({ status: "done", done_at: "2001-07-20T10:00:00+05:30" });
    const values = await readValues(kpi, "2001-07", "2001-08");
    expect(values).toEqual({ "2001-07": 2, "2001-08": 0 });
  });

  // Requests: the requests made in the month (India day); DEMO and deleted ones are left out.
  it("counts requests received", async () => {
    const kpi = await addKpi({ name: "Requests", auto: "requests" });
    await addRequest({ created_at: "2001-07-03T10:00:00+05:30" });
    await addRequest({ created_at: "2001-08-01T01:00:00+05:30" });
    await addRequest({ created_at: "2001-07-04T10:00:00+05:30", demo: true });
    await addRequest({ created_at: "2001-07-05T10:00:00+05:30", deleted_at: new Date() });
    expect(await readValues(kpi, "2001-07", "2001-08")).toEqual({ "2001-07": 1, "2001-08": 1 });
  });
});

describe("KPIs in the exports and goals", () => {
  // kpis.csv has one row per KPI and month with a value, typed or automatic, with the formula guard; deleted KPIs and
  // cleared months are left out.
  it("writes kpis.csv rows", async () => {
    const typed = await createKpiAsAdmin({ ...kpiBody, name: "=SUM(1)" });
    await requestAs(team.member.user, "PUT", `/api/kpi-values/${typed.id}/2001-03`, { v: 12 });
    await requestAs(team.member.user, "PUT", `/api/kpi-values/${typed.id}/2001-04`, { v: 7.5 });
    const deleted = await addKpi({ name: "Gone KPI", deleted_at: new Date() });
    await client.query("INSERT INTO kpi_values (kpi_id, month, value) VALUES ($1, '2001-03', 5)", [deleted]);
    await addKpi({ name: "Requests received", kpi_group: "Team delivery", auto: "requests" });
    await addRequest({});
    const response = await requestAs(team.member.user, "GET", "/api/export/kpis.csv");
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="kpis\.csv"/);
    const lines = response.body.split("\r\n");
    expect(lines[0]).toBe("kpi,group,month,value,target,unit");
    expect(lines).toContain("'=SUM(1),Leads & pipeline,2001-03,12,20,#");
    expect(lines).toContain("'=SUM(1),Leads & pipeline,2001-04,7.5,20,#");
    const automaticRow = new RegExp(`^Requests received,Team delivery,${findThisMonth()},[1-9]\\d*,,#$`);
    expect(lines.some((line) => automaticRow.test(line))).toBe(true);
    expect(response.body).not.toContain("Gone KPI");
  });

  // The JSON export lists the full KPIs that are not deleted.
  it("exports full KPIs in the JSON file", async () => {
    const created = await createKpiAsAdmin();
    const deleted = await addKpi({ name: "Gone KPI", deleted_at: new Date() });
    const response = await requestAs(team.member.user, "GET", "/api/export.json");
    const { collections, dictionary } = response.json();
    expect(collections.kpis).toContainEqual(created);
    expect(collections.kpis.map((kpi: { id: number }) => kpi.id)).not.toContain(deleted);
    expect(Object.keys(dictionary.kpis.fields)).toEqual(Object.keys(created));
  });

  // A goal cannot newly link a deleted KPI (DEC:205), as it cannot link an archived one.
  it("refuses linking a deleted KPI to a goal", async () => {
    const goal = await insertRow("goals", { title: "KPI goal", sort_order: 0 });
    const deleted = await addKpi({ name: "Gone KPI", deleted_at: new Date() });
    const refused = await requestAs(team.admin.user, "PATCH", `/api/goals/${goal}`, { kpiIds: [deleted] });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ error: "kpiIds: Each KPI must exist and not be archived." });
  });
});
