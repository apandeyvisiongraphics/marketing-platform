import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like routine-log.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed. The counted work is put in
// April 2003, long before any real data, and the rows are written directly so every date and flag is exact.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; the Output dashboard stores no files.
const storage = createTestStorage();

// The team of every test; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, member: { user: 0, member: 0 }, other: { user: 0, member: 0 } };

// The period most tests ask for: April 2003.
const april = "from=2003-04-01&to=2003-04-30";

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
  const email = `${name.toLowerCase()}@output.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// The columns of a test item; anything not given takes the default below.
type TestItem = {
  kind?: string;
  status?: string;
  owner?: number | null;
  brand?: string | null;
  actType?: string | null;
  qty?: number;
  approvedAt?: string | null;
  doneAt?: string | null;
  due?: string | null;
  cadence?: string | null;
  archived?: boolean;
  demo?: boolean;
  deleted?: boolean;
};

// Writes an item directly (approved work owned by the member by default) and returns its id.
async function insertItem(item: TestItem): Promise<number> {
  const result = await client.query(
    `INSERT INTO items (kind, title, status, owner_id, brand, activity_type, quantity, approved_at, done_at, due_date,
       cadence, archived, demo, deleted_at, sort_order)
     VALUES ($1, 'Output test', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, CASE WHEN $13 THEN now() END, 0)
     RETURNING id`,
    [
      item.kind ?? "task",
      item.status ?? "done",
      item.owner === undefined ? team.member.member : item.owner,
      item.brand ?? null,
      item.actType === undefined ? "c_blog" : item.actType,
      item.qty ?? 1,
      item.approvedAt === undefined ? "2003-04-10T06:00:00Z" : item.approvedAt,
      item.doneAt ?? null,
      item.due ?? null,
      item.cadence ?? null,
      item.archived ?? false,
      item.demo ?? false,
      item.deleted ?? false,
    ],
  );
  return Number(result.rows[0].id);
}

// Writes a weekly routine owned by the member, ticked with the given states, and returns its id.
async function insertRoutine(ticks: Record<string, string>, item: TestItem = {}): Promise<number> {
  const id = await insertItem({ kind: "routine", status: "todo", cadence: "weekly", approvedAt: null, actType: "c_case", ...item });
  for (const [periodKey, state] of Object.entries(ticks)) {
    await client.query(
      `INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, $3, $4, now(), now())`,
      [id, periodKey, state, team.admin.member],
    );
  }
  return id;
}

// Writes one history line of an item at a moment: a structured action, or an imported line that could not be read.
async function insertHistory(itemId: number, at: string, action: string | null, parseStatus: string | null = null) {
  await client.query(
    `INSERT INTO record_history (record_type, record_id, at, action, legacy_text, legacy_parse_status)
     VALUES ('items', $1, $2, $3, $4, $5)`,
    [itemId, at, action, parseStatus ? "Something old" : null, parseStatus],
  );
}

// Writes the history line of a status change of an item at a moment, as a PATCH or bulk edit writes it.
async function insertStatusChange(itemId: number, at: string, from: string, to: string) {
  await client.query(
    `INSERT INTO record_history (record_type, record_id, at, action, field, old_value, new_value)
     VALUES ('items', $1, $2, 'updated', 'status', $3, $4)`,
    [itemId, at, JSON.stringify(from), JSON.stringify(to)],
  );
}

// Asks for the Output of a query as the given login.
function readOutputAs(userId: number, query: string) {
  return buildApp({ db, devAuth: true, storage }).inject({
    method: "GET",
    url: `/api/output?${query}`,
    headers: { "x-dev-user-id": String(userId) },
  });
}

// Reads the Output of a query as the member and checks it answered 200.
async function readOutput(query: string) {
  const response = await readOutputAs(team.member.user, query);
  expect(response.statusCode).toBe(200);
  return response.json() as {
    rows: { key: string; actType: string; count: number }[];
    people: { member: number; activities: number; approvedItems: number; routineTicks: number; onTimePct: number | null; approvalRatePct: number | null }[];
  };
}

// Reads today's Output (India day) by person; the routes write their lines at the test transaction's now().
async function readTodayOutput() {
  const today = (await client.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS today")).rows[0].today;
  return readOutput(`from=${today}&to=${today}&by=person`);
}

// The test transaction's now() as text, the moment every route of the test writes its history lines.
async function readNow(): Promise<string> {
  return (await client.query("SELECT now()::text AS now")).rows[0].now;
}

// Creates a task owned by the member through POST /api/items as the admin and returns its id.
async function createMemberTaskAsAdmin(): Promise<number> {
  await client.query(
    "INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study') ON CONFLICT (list, code) DO NOTHING",
  );
  const created = await buildApp({ db, devAuth: true, storage }).inject({
    method: "POST",
    url: "/api/items",
    payload: { kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "c_case", owner: team.member.member },
    headers: { "x-dev-user-id": String(team.admin.user) },
  });
  expect(created.statusCode).toBe(201);
  return Number(created.json().id);
}

// Changes an item through PATCH /api/items/:id as the admin (an undo when expectedUpdatedAt is sent) and returns it.
async function patchItemAsAdmin(id: number, payload: Record<string, unknown>) {
  const response = await buildApp({ db, devAuth: true, storage }).inject({
    method: "PATCH",
    url: `/api/items/${id}`,
    payload,
    headers: { "x-dev-user-id": String(team.admin.user) },
  });
  expect(response.statusCode).toBe(200);
  return response.json() as { updatedAt: string; history: { action: string }[] };
}

// The rows of one key, by activity type.
function rowsOf(output: Awaited<ReturnType<typeof readOutput>>, key: string) {
  return output.rows.filter((row) => row.key === key);
}

// The people row of one member.
function personOf(output: Awaited<ReturnType<typeof readOutput>>, member: number) {
  return output.people.find((person) => person.member === member);
}

// Opens the test transaction and adds the default settings and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  for (const key of ["perms", "checkin"] as const) {
    await client.query(
      "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [key, JSON.stringify(defaultAppSettings[key])],
    );
  }
  team.admin = await addPerson("Outputadmin", "admin");
  team.member = await addPerson("Outputmember", "member");
  team.other = await addPerson("Outputother", "member");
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

describe("GET /api/output counting", () => {
  it("sums quantities by person and activity type, by approvedAt or else doneAt, India days", async () => {
    await insertItem({ qty: 3 });
    await insertItem({ qty: 2, approvedAt: null, doneAt: "2003-04-12T06:00:00Z" });
    await insertItem({ actType: "c_case", approvedAt: "2003-03-31T20:00:00Z" });
    await insertItem({ actType: "c_case", approvedAt: "2003-04-30T19:00:00Z" });
    await insertItem({ owner: team.other.member, qty: 4 });
    await insertItem({ approvedAt: "2003-05-02T06:00:00Z", doneAt: "2003-04-10T06:00:00Z" });
    await insertItem({ status: "review", approvedAt: null, doneAt: null });
    await insertItem({ status: "doing", approvedAt: "2003-04-10T06:00:00Z" });
    const output = await readOutput(`${april}&by=person`);
    expect(rowsOf(output, String(team.member.member))).toEqual([
      { key: String(team.member.member), actType: "c_blog", count: 5 },
      { key: String(team.member.member), actType: "c_case", count: 1 },
    ]);
    expect(rowsOf(output, String(team.other.member))).toEqual([{ key: String(team.other.member), actType: "c_blog", count: 4 }]);
    expect(personOf(output, team.member.member)).toMatchObject({ activities: 6, approvedItems: 3, routineTicks: 0 });
  });

  it("groups by brand code, with \"none\" for work without a brand or owner, and \"\" for no activity type", async () => {
    await insertItem({ brand: "outputbrand", qty: 2 });
    await insertItem({ brand: "outputbrand", actType: null });
    await insertItem({ brand: null, owner: null, qty: 7 });
    const byBrand = await readOutput(`${april}&by=brand`);
    expect(rowsOf(byBrand, "outputbrand")).toEqual([
      { key: "outputbrand", actType: "", count: 1 },
      { key: "outputbrand", actType: "c_blog", count: 2 },
    ]);
    expect(rowsOf(byBrand, "none")).toEqual([{ key: "none", actType: "c_blog", count: 7 }]);
    const byPerson = await readOutput(`${april}&by=person`);
    expect(rowsOf(byPerson, "none")).toEqual([{ key: "none", actType: "c_blog", count: 7 }]);
    expect(rowsOf(byPerson, String(team.member.member))).toEqual([
      { key: String(team.member.member), actType: "", count: 1 },
      { key: String(team.member.member), actType: "c_blog", count: 2 },
    ]);
  });

  it("counts done routine ticks whose period starts in the period, times quantity, for the routine's owner", async () => {
    await insertRoutine({ "W2003-04-07": "done", "W2003-04-14": "todo", "W2003-04-21": "skip", "W2003-03-31": "done" }, { qty: 2 });
    await insertRoutine({ "2003-04": "done", "2003-05": "done" }, { cadence: "monthly" });
    await insertRoutine({ "2003-Q2": "done" }, { cadence: "quarterly", actType: null });
    await insertRoutine({ "2003-04-30": "done", "2003-05-01": "done" }, { cadence: "daily" });
    const output = await readOutput(`${april}&by=person`);
    expect(rowsOf(output, String(team.member.member))).toEqual([
      { key: String(team.member.member), actType: "", count: 1 },
      { key: String(team.member.member), actType: "c_case", count: 4 },
    ]);
    expect(personOf(output, team.member.member)).toMatchObject({ activities: 5, approvedItems: 0, routineTicks: 4, onTimePct: null });
  });

  it("counts the ticks of a routine with no owner for the person who ticked", async () => {
    await insertRoutine({ "W2003-04-07": "done" }, { owner: null });
    const output = await readOutput(`${april}&by=person`);
    expect(rowsOf(output, String(team.admin.member))).toEqual([{ key: String(team.admin.member), actType: "c_case", count: 1 }]);
    expect(rowsOf(output, "none")).toEqual([]);
    expect(personOf(output, team.admin.member)).toMatchObject({ activities: 1, routineTicks: 1 });
  });

  it("leaves out ticks whose period key is not a real day, instead of failing", async () => {
    const badKeys = ["2003-04-31", "W2003-02-30", "2003-13", "0000-04", "0000-Q2", "2003-Q5", "W", "April"];
    await insertRoutine(Object.fromEntries([...badKeys, "2003-04-30"].map((key) => [key, "done"])), { cadence: "daily" });
    const output = await readOutput(`${april}&by=person`);
    expect(personOf(output, team.member.member)).toMatchObject({ activities: 1, routineTicks: 1 });
  });

  it("leaves out archived, DEMO and deleted work and routines", async () => {
    await insertItem({ archived: true });
    await insertItem({ demo: true });
    await insertItem({ deleted: true });
    await insertRoutine({ "W2003-04-07": "done" }, { archived: true });
    await insertRoutine({ "W2003-04-07": "done" }, { demo: true });
    await insertRoutine({ "W2003-04-07": "done" }, { deleted: true });
    const output = await readOutput(`${april}&by=person`);
    expect(rowsOf(output, String(team.member.member))).toEqual([]);
    expect(personOf(output, team.member.member)).toEqual({
      member: team.member.member,
      activities: 0,
      approvedItems: 0,
      routineTicks: 0,
      onTimePct: null,
      approvalRatePct: null,
    });
  });

  it("counts work finished on or before its due date as on time, by India day, leaving out work without one", async () => {
    await insertItem({ due: "2003-04-10", approvedAt: "2003-04-10T18:00:00Z" });
    await insertItem({ due: "2003-04-10", approvedAt: "2003-04-10T18:40:00Z" });
    await insertItem({ due: "2003-04-20" });
    await insertItem({ due: null });
    const output = await readOutput(`${april}&by=person`);
    expect(personOf(output, team.member.member)).toMatchObject({ approvedItems: 4, onTimePct: 67 });
  });

  it("lists every active member and other members with counted work, and no other removed member", async () => {
    await client.query("UPDATE team_members SET is_manager = true WHERE id = $1", [team.admin.member]);
    const removedWithWork = await addPerson("Outputremovedwork", "member");
    const removed = await addPerson("Outputremoved", "member");
    await client.query("UPDATE team_members SET active = false WHERE id = ANY($1::int[])", [[removedWithWork.member, removed.member]]);
    await insertItem({ owner: removedWithWork.member });
    const output = await readOutput(`${april}&by=person`);
    const members = output.people.map((person) => person.member);
    expect(members).toEqual(expect.arrayContaining([team.admin.member, team.member.member, team.other.member, removedWithWork.member]));
    expect(members).not.toContain(removed.member);
    expect(members.indexOf(removedWithWork.member)).toBeGreaterThan(members.indexOf(team.other.member));
    expect(personOf(output, removedWithWork.member)).toMatchObject({ activities: 1, approvedItems: 1 });
  });
});

describe("GET /api/output approval rate", () => {
  it("counts approvals against send-backs in the period on the owner's items, leaving out approvals undone later", async () => {
    const first = await insertItem({});
    await insertHistory(first, "2003-04-02T06:00:00Z", "sent_back");
    await insertHistory(first, "2003-04-03T06:00:00Z", "approved");
    const undone = await insertItem({ status: "review", approvedAt: null });
    await insertHistory(undone, "2003-04-04T06:00:00Z", "approved");
    await insertHistory(undone, "2003-05-04T06:00:00Z", "approval_undone");
    const reapproved = await insertItem({});
    await insertHistory(reapproved, "2003-04-05T06:00:00Z", "approved");
    await insertHistory(reapproved, "2003-04-06T06:00:00Z", "submitted");
    await insertHistory(reapproved, "2003-04-07T06:00:00Z", "approval_undone");
    const outside = await insertItem({});
    await insertHistory(outside, "2003-03-31T18:00:00Z", "sent_back");
    const output = await readOutput(`${april}&by=person`);
    expect(personOf(output, team.member.member)?.approvalRatePct).toBe(67);
  });

  it("counts a status change to Done as an approval and no other status change", async () => {
    const patched = await insertItem({});
    await insertStatusChange(patched, "2003-04-02T06:00:00Z", "doing", "done");
    const otherStatus = await insertItem({ status: "doing", approvedAt: null });
    await insertStatusChange(otherStatus, "2003-04-05T06:00:00Z", "todo", "doing");
    const sentBack = await insertItem({});
    await insertHistory(sentBack, "2003-04-06T06:00:00Z", "sent_back");
    const output = await readOutput(`${april}&by=person`);
    expect(personOf(output, team.member.member)?.approvalRatePct).toBe(50);
  });

  it("counts an approver's Mark done through PATCH /api/items/:id as an approval today", async () => {
    const id = await createMemberTaskAsAdmin();
    await patchItemAsAdmin(id, { status: "done" });
    const output = await readTodayOutput();
    expect(personOf(output, team.member.member)).toMatchObject({ approvedItems: 1, approvalRatePct: 100 });
  });

  it("leaves out a Mark done taken back by the undo route, and keeps one that was not", async () => {
    const undone = await createMemberTaskAsAdmin();
    const done = await patchItemAsAdmin(undone, { status: "done" });
    await patchItemAsAdmin(undone, { status: "doing", expectedUpdatedAt: done.updatedAt });
    const kept = await createMemberTaskAsAdmin();
    await patchItemAsAdmin(kept, { status: "done" });
    await insertHistory(await insertItem({}), await readNow(), "sent_back");
    const output = await readTodayOutput();
    expect(personOf(output, team.member.member)?.approvalRatePct).toBe(50);
  });

  it("counts an undo into Done through the undo route as a new approval", async () => {
    const id = await createMemberTaskAsAdmin();
    await patchItemAsAdmin(id, { status: "done" });
    const reopened = await patchItemAsAdmin(id, { status: "doing" });
    const redone = await patchItemAsAdmin(id, { status: "done", expectedUpdatedAt: reopened.updatedAt });
    expect(redone.history[0]).toMatchObject({ action: "undone" });
    await insertHistory(await insertItem({}), await readNow(), "sent_back");
    const output = await readTodayOutput();
    expect(personOf(output, team.member.member)?.approvalRatePct).toBe(67);
  });

  it("answers null with no reviews, with only reviews on archived, DEMO or deleted items, or with unparsed history", async () => {
    const archived = await insertItem({ owner: team.other.member, archived: true });
    await insertHistory(archived, "2003-04-03T06:00:00Z", "approved");
    const demo = await insertItem({ owner: team.other.member, demo: true });
    await insertHistory(demo, "2003-04-03T06:00:00Z", "sent_back");
    const deleted = await insertItem({ owner: team.other.member, deleted: true });
    await insertHistory(deleted, "2003-04-03T06:00:00Z", "approved");
    const imported = await insertItem({});
    await insertHistory(imported, "2003-04-03T06:00:00Z", "approved", "parsed");
    await insertHistory(imported, "2003-04-08T06:00:00Z", null, "unparsed");
    const output = await readOutput(`${april}&by=person`);
    expect(personOf(output, team.admin.member)?.approvalRatePct).toBeNull();
    expect(personOf(output, team.other.member)?.approvalRatePct).toBeNull();
    expect(personOf(output, team.member.member)?.approvalRatePct).toBeNull();
    const firstWeek = await readOutput("from=2003-04-01&to=2003-04-07&by=person");
    expect(personOf(firstWeek, team.member.member)?.approvalRatePct).toBe(100);
  });
});

describe("GET /api/output query and access", () => {
  it("refuses a missing or wrong by, a bad or missing day, to before from, and more than 366 days", async () => {
    const queries = [
      april,
      `${april}&by=team`,
      "from=2003-02-30&to=2003-04-30&by=person",
      "from=2003-04-01&to=2003-4-30&by=person",
      "to=2003-04-30&by=person",
      "from=2003-04-30&to=2003-04-01&by=person",
      "from=2004-01-01&to=2005-01-01&by=person",
    ];
    for (const query of queries) {
      const response = await readOutputAs(team.member.user, query);
      expect(response.statusCode, query).toBe(400);
      expect(response.json().error, query).toEqual(expect.any(String));
    }
    const leapYear = await readOutputAs(team.member.user, "from=2004-01-01&to=2004-12-31&by=brand");
    expect(leapYear.statusCode).toBe(200);
  });

  it("answers 401 to a caller who is not signed in and 403 to a login with no linked team member", async () => {
    const anonymous = await buildApp({ db, devAuth: true, storage }).inject({ method: "GET", url: `/api/output?${april}&by=person` });
    expect(anonymous.statusCode).toBe(401);
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Outputstranger', 'stranger@output.test') RETURNING id");
    const response = await readOutputAs(Number(unlinked.rows[0].id), `${april}&by=person`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
  });
});
