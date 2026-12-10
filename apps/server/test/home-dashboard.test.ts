import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { HomeDashboard } from "@platform/shared";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { indiaTodaySql } from "../src/items";
import { findMonday } from "../src/routine-log";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like weekly-sheet.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed. The items and requests
// already in the database are moved to the trash inside that transaction, so the counts are this test's own.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; the dashboard stores no files.
const storage = createTestStorage();

// The people of every test; filled with their new ids in beforeEach.
let admin = { user: 0, member: 0 };
let worker = { user: 0, member: 0 };

// India today as "YYYY-MM-DD"; filled in beforeEach.
let today = "";

// The order of the next item added, so items keep the order they were added in.
let nextOrder = 0;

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

// Adds a login and a team member with the same email and returns both ids. A manager or a removed member can be asked for.
async function addPerson(name: string, options: { manager?: boolean; active?: boolean } = {}) {
  const email = `${name.toLowerCase()}@home-dashboard.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    `INSERT INTO team_members (name, email, role, active, is_manager, user_id) VALUES ($1, $2, 'member', $3, $4, $5)
     RETURNING id`,
    [name, email, options.active ?? true, options.manager ?? false, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one GET as the given login (or as nobody) to a fresh app on the test database.
function getAs(userId: number | null, url: string) {
  const headers = userId === null ? {} : { "x-dev-user-id": String(userId) };
  return buildApp({ db, devAuth: true, storage }).inject({ method: "GET", url, headers });
}

// Reads the Home dashboard as the worker.
async function readDashboard(): Promise<HomeDashboard> {
  const response = await getAs(worker.user, "/api/dashboard/home");
  expect(response.statusCode).toBe(200);
  return response.json();
}

// Adds an item with the given columns, owned by the worker unless the columns say otherwise, and returns its id.
async function addItem(columns: Record<string, unknown>): Promise<number> {
  const values = { owner_id: worker.member, sort_order: nextOrder++, ...columns };
  const names = Object.keys(values);
  const result = await client.query(
    `INSERT INTO items (${names.join(", ")}) VALUES (${names.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`,
    Object.values(values),
  );
  return Number(result.rows[0].id);
}

// Adds a milestone to an item and returns its id.
async function addMilestone(itemId: number, date: string | null, columns: { done?: boolean; deleted?: boolean } = {}) {
  const result = await client.query(
    "INSERT INTO milestones (item_id, name, date, done, deleted, sort_order) VALUES ($1, 'Step', $2, $3, $4, 0) RETURNING id",
    [itemId, date, columns.done ?? false, columns.deleted ?? false],
  );
  return Number(result.rows[0].id);
}

// Saves the admin's check-in entry for an item on a day.
async function addCheckinEntry(itemId: number, date: string) {
  await client.query(
    `INSERT INTO checkin_entries (date, member_id, item_id, health, note, blocker, item_kind, "by", at, updated_at)
     VALUES ($1, $2, $3, 'on', '', '', 'task', $2, now(), now())`,
    [date, admin.member, itemId],
  );
}

// Saves a routine's state for one period.
async function addRoutineState(itemId: number, periodKey: string, state: string) {
  await client.query(`INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, $3, $4, now(), now())`, [
    itemId,
    periodKey,
    state,
    admin.member,
  ]);
}

// Adds a request in a stage and returns its id; a deleted one goes straight to the trash.
async function addRequest(stage: string, deleted = false): Promise<number> {
  const result = await client.query(
    `INSERT INTO requests (title, stage, sort_order, deleted_at, deleted_by) VALUES ('Flyer', $1, 0, $2, $3) RETURNING id`,
    [stage, deleted ? new Date() : null, deleted ? admin.member : null],
  );
  return Number(result.rows[0].id);
}

// The day a number of days after (or before, when negative) a "YYYY-MM-DD" day.
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Opens the test transaction, adds the settings and the people, and moves the existing items and requests to the trash.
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
  await client.query("UPDATE items SET deleted_at = now() WHERE deleted_at IS NULL");
  await client.query("UPDATE requests SET deleted_at = now() WHERE deleted_at IS NULL");
  admin = await addPerson("Homeadmin");
  worker = await addPerson("Homeworker");
  today = (await client.query(`SELECT ${indiaTodaySql}::text AS today`)).rows[0].today;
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

// Database test files run at once and each holds the app_settings rows in its open transaction, so a test can wait
// for another file; these tests get more time than the 5 s default.
describe("GET /api/dashboard/home", { timeout: 15000 }, () => {
  it("counts each header stat as the artifact does, with DEMO work and without archived or deleted records", async () => {
    const project = await addItem({ kind: "project", title: "Launch", due_date: addDays(today, 7) });
    await addItem({ kind: "project", title: "Archived launch", archived: true });
    await addItem({ kind: "project", title: "Done launch", status: "done" });
    const late = await addItem({ kind: "task", title: "Late flyer", due_date: addDays(today, -1) });
    await addItem({ kind: "task", title: "Demo task", demo: true, due_date: today });
    const later = await addItem({ kind: "task", title: "Starts later", start_date: addDays(today, 2) });
    await addItem({ kind: "task", title: "In review", status: "review" });
    await addItem({ kind: "task", title: "Archived review", status: "review", archived: true });
    await addItem({ kind: "task", title: "Dropped", status: "dropped", due_date: addDays(today, -3) });
    await addItem({ kind: "task", title: "Deleted", due_date: addDays(today, -3), deleted_at: new Date() });
    const daily = await addItem({ kind: "routine", title: "Daily post", cadence: "daily" });
    const weekly = await addItem({ kind: "routine", title: "Weekly report", cadence: "weekly" });
    const monthly = await addItem({ kind: "routine", title: "Monthly KPIs", cadence: "monthly" });
    const paused = await addItem({ kind: "routine", title: "Paused", cadence: "daily", active: false });
    await addItem({ kind: "routine", title: "Archived routine", cadence: "daily", archived: true });
    await addRoutineState(daily, today, "done");
    await addRoutineState(weekly, `W${findMonday(today)}`, "skip");
    await addRoutineState(monthly, addDays(today, -40).slice(0, 7), "done");
    await addRoutineState(paused, today, "done");
    await addRequest("new");
    await addRequest("new");
    await addRequest("review");
    await addRequest("new", true);
    await addCheckinEntry(project, today);
    await addCheckinEntry(later, today);
    await addCheckinEntry(late, addDays(today, -1));

    expect((await readDashboard()).stats).toEqual({
      activeProjects: 1,
      openTasks: 4,
      dueIn7Days: 2,
      overdue: 1,
      routinesDonePct: 67,
      newRequests: 2,
      needsReview: 1,
      checkedInToday: 1,
    });
  });

  it("answers null routines done when no routine is open", async () => {
    await addItem({ kind: "routine", title: "Paused", cadence: "daily", active: false });
    await addItem({ kind: "routine", title: "Archived", cadence: "weekly", archived: true });

    expect((await readDashboard()).stats.routinesDonePct).toBeNull();
  });

  it("lists the items that need attention in the artifact's order, at-risk ones last", async () => {
    const atRisk = await addItem({ kind: "task", title: "At risk", health: "risk" });
    const passedMilestone = await addItem({ kind: "project", title: "Passed milestone" });
    await addMilestone(passedMilestone, addDays(today, -2));
    const blocked = await addItem({ kind: "task", title: "Blocked", health: "blocked" });
    const overdue = await addItem({ kind: "task", title: "Overdue", due_date: addDays(today, -1) });
    const lateLight = await addItem({ kind: "project", title: "Late light", health: "late" });
    await addItem({ kind: "routine", title: "Blocked routine", cadence: "daily", health: "blocked" });
    await addItem({ kind: "task", title: "Done", status: "done", health: "blocked", due_date: addDays(today, -1) });
    await addItem({ kind: "task", title: "Archived", archived: true, health: "blocked" });
    await addItem({ kind: "task", title: "Deleted", health: "blocked", deleted_at: new Date() });
    await addItem({ kind: "task", title: "On track", health: "on", due_date: today });
    const doneMilestone = await addItem({ kind: "project", title: "Done milestone" });
    await addMilestone(doneMilestone, addDays(today, -2), { done: true });
    await addMilestone(doneMilestone, addDays(today, -2), { deleted: true });

    expect((await readDashboard()).needsAttention).toEqual([blocked, overdue, lateLight, atRisk, passedMilestone]);
  });

  it("lists open projects' undone milestones from today to 14 days from today, soonest first", async () => {
    const first = await addItem({ kind: "project", title: "First" });
    await addMilestone(first, addDays(today, -1));
    const lastDay = await addMilestone(first, addDays(today, 14));
    const todays = await addMilestone(first, today);
    await addMilestone(first, addDays(today, 15));
    await addMilestone(first, addDays(today, 3), { done: true });
    await addMilestone(first, addDays(today, 4), { deleted: true });
    await addMilestone(first, null);
    const second = await addItem({ kind: "project", title: "Second" });
    const secondMilestone = await addMilestone(second, addDays(today, 2));
    const archived = await addItem({ kind: "project", title: "Archived", archived: true });
    await addMilestone(archived, addDays(today, 1));
    const done = await addItem({ kind: "project", title: "Done", status: "done" });
    await addMilestone(done, addDays(today, 1));

    expect((await readDashboard()).milestonesNext14Days).toEqual([
      { itemId: first, milestoneId: todays },
      { itemId: second, milestoneId: secondMilestone },
      { itemId: first, milestoneId: lastDay },
    ]);
  });

  it("counts each active member's open work, helped on too, and leaves out managers and removed members", async () => {
    const idle = await addPerson("Homeidle");
    const manager = await addPerson("Homemanager", { manager: true });
    const removed = await addPerson("Homeremoved", { active: false });
    await addItem({ kind: "task", title: "Late", due_date: addDays(today, -1) });
    await addItem({ kind: "project", title: "Open project" });
    const helped = await addItem({ kind: "task", title: "Helped", owner_id: admin.member, due_date: addDays(today, -5) });
    await client.query("INSERT INTO item_helpers (item_id, member_id) VALUES ($1, $2)", [helped, worker.member]);
    await addItem({ kind: "task", title: "Done", status: "done" });
    await addItem({ kind: "task", title: "Archived", archived: true });
    await addItem({ kind: "routine", title: "Routine", cadence: "daily" });
    await addItem({ kind: "task", title: "Manager's", owner_id: manager.member });
    await addItem({ kind: "task", title: "Removed member's", owner_id: removed.member });

    const workload = (await readDashboard()).workload;
    expect(workload).toContainEqual({ member: worker.member, open: 3, overdue: 2 });
    expect(workload).toContainEqual({ member: admin.member, open: 1, overdue: 1 });
    expect(workload).toContainEqual({ member: idle.member, open: 0, overdue: 0 });
    const listed = workload.map((row) => row.member);
    expect(listed).not.toContain(manager.member);
    expect(listed).not.toContain(removed.member);
  });

  it("answers 401 to nobody and 403 to an unlinked or removed account", async () => {
    expect((await getAs(null, "/api/dashboard/home")).statusCode).toBe(401);
    const unlinked = await client.query(
      "INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@home-dashboard.test') RETURNING id",
    );
    const unlinkedResponse = await getAs(Number(unlinked.rows[0].id), "/api/dashboard/home");
    expect(unlinkedResponse.statusCode).toBe(403);
    expect(unlinkedResponse.json()).toEqual({ error: "No team member is linked to this email." });
    const removed = await addPerson("Homegone", { active: false });
    const removedResponse = await getAs(removed.user, "/api/dashboard/home");
    expect(removedResponse.statusCode).toBe(403);
    expect(removedResponse.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});

describe("GET /api/history?type=requests", { timeout: 15000 }, () => {
  // Writes a history line of a record by the admin, an hour ago.
  async function addHistory(recordType: string, recordId: number, action: string | null, field: string | null, values: unknown[] = [null, null]) {
    const result = await client.query(
      `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
       VALUES ($1, $2, now() - interval '1 hour', $3, $4, $5, $6, $7) RETURNING id`,
      [recordType, recordId, admin.member, action, field, JSON.stringify(values[0]), JSON.stringify(values[1])],
    );
    return Number(result.rows[0].id);
  }

  it("lists the history of requests that are not deleted, newest first, with their ref", async () => {
    const request = await addRequest("review");
    const created = await addHistory("requests", request, "created", null);
    const staged = await addHistory("requests", request, null, "stage", ["new", "review"]);
    await client.query("UPDATE record_history SET at = now() - interval '30 minutes' WHERE id = $1", [staged]);
    const deleted = await addRequest("new", true);
    await addHistory("requests", deleted, "created", null);
    const item = await addItem({ kind: "task", title: "Item" });
    await addHistory("items", item, "created", null);
    const since = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

    const response = await getAs(worker.user, `/api/history?since=${since}&type=requests`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject([
      { id: staged, by: admin.member, field: "stage", t: "Stage: New → Reviewing", ref: { type: "requests", id: request } },
      { id: created, action: "created", t: "Request added", ref: { type: "requests", id: request } },
    ]);
    expect(response.json()).toHaveLength(2);

    const items = (await getAs(worker.user, `/api/history?since=${since}&type=items`)).json();
    expect(items.map((entry: { ref: unknown }) => entry.ref)).toEqual([{ type: "items", id: item }]);
  });

  it("refuses an unknown type with 400 and nobody with 401", async () => {
    const since = new Date().toISOString();
    expect((await getAs(worker.user, `/api/history?since=${since}&type=updates`)).statusCode).toBe(400);
    expect((await getAs(null, `/api/history?since=${since}&type=requests`)).statusCode).toBe(401);
  });
});
