import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; bulk edit stores no files.
const storage = createTestStorage();

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// A valid create body: an Ad hoc one-off task with an activity type.
const taskBody = { kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "c_case" };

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
  const email = `${name.toLowerCase()}@bulk-edit.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the admin, owned by the given member (the plain member by default), and returns its id.
async function createItem(extra: object = {}): Promise<number> {
  const response = await requestAs(team.admin.user, "POST", "/api/items", { ...taskBody, owner: team.member.member, ...extra });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Sends a bulk edit as the given login.
function bulkEdit(userId: number, ids: unknown[], changes: object) {
  return requestAs(userId, "POST", "/api/items/bulk", { ids, changes });
}

// Reads rows of the test database.
async function selectRows(sql: string, values: unknown[] = []) {
  return (await client.query(sql, values)).rows;
}

// Reads the stored fields a bulk edit can change, for the listed items in id order.
function readItems(ids: number[]) {
  return selectRows(
    `SELECT id, status, priority, owner_id, due_date::text AS due, work_type AS type, brand,
       done_at IS NOT NULL AS has_done_at, approved_at IS NOT NULL AS has_approved_at, approved_by
     FROM items WHERE id = ANY($1::int[]) ORDER BY id`,
    [ids],
  );
}

// Opens the test transaction and adds the default settings, the list values used here, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study'),
       ('workTypes', 'w_bulk', 'Bulk type'), ('brands', 'b_bulk', 'Bulk brand') ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Bulkadmin", "admin");
  team.ops = await addPerson("Bulkops", "ops");
  team.member = await addPerson("Bulkmember", "member");
  otherMember = await addPerson("Bulkother", "member");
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

describe("POST /api/items/bulk", () => {
  it("changes every listed item, writes history per item and answers with the changed ids", async () => {
    const first = await createItem();
    const second = await createItem();
    const response = await bulkEdit(team.member.user, [second, first], { priority: "high", type: "w_bulk", brand: "b_bulk" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ updated: [first, second] });
    const items = await readItems([first, second]);
    expect(items.map((item) => [item.priority, item.type, item.brand])).toEqual([
      ["high", "w_bulk", "b_bulk"],
      ["high", "w_bulk", "b_bulk"],
    ]);
    const history = await selectRows(
      `SELECT record_id, field, new_value FROM record_history
       WHERE record_type = 'items' AND record_id = ANY($1::int[]) AND action = 'updated' ORDER BY record_id, field`,
      [[first, second]],
    );
    expect(history).toEqual(
      [first, second].flatMap((id) => [
        { record_id: id, field: "brand", new_value: "b_bulk" },
        { record_id: id, field: "priority", new_value: "high" },
        { record_id: id, field: "type", new_value: "w_bulk" },
      ]),
    );
  });

  it("clears type, brand and owner with null, and leaves out items that do not change", async () => {
    const changing = await createItem({ type: "w_bulk", brand: "b_bulk" });
    const unchanged = await createItem({ owner: null });
    const response = await bulkEdit(team.admin.user, [changing, unchanged], { type: null, brand: null, owner: null });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ updated: [changing] });
    expect(await readItems([changing])).toMatchObject([{ type: null, brand: null, owner_id: null }]);
  });

  it("marks work done like approve for a caller with approve, and skips routines", async () => {
    const task = await createItem();
    const routine = await createItem({ kind: "routine", cadence: "weekly" });
    const response = await bulkEdit(team.ops.user, [task, routine], { status: "done" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ updated: [task] });
    const [doneTask, untouchedRoutine] = await readItems([task, routine]);
    expect(doneTask).toMatchObject({ status: "done", has_done_at: true, has_approved_at: true, approved_by: team.ops.member });
    expect(untouchedRoutine).toMatchObject({ status: "todo", has_done_at: false });
  });

  it("refuses Mark done without approve and saves nothing", async () => {
    const task = await createItem();
    const response = await bulkEdit(team.member.user, [task], { status: "done" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.",
    });
    expect(await readItems([task])).toMatchObject([{ status: "todo", has_done_at: false }]);
  });

  it("sets a due date on items without one, and skips routines", async () => {
    const task = await createItem();
    const routine = await createItem({ kind: "routine", cadence: "weekly" });
    const response = await bulkEdit(team.member.user, [task, routine], { due: "2027-03-01" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ updated: [task] });
    expect((await readItems([task, routine])).map((item) => item.due)).toEqual(["2027-03-01", null]);
  });

  it("refuses the whole batch when any item already has a due date, even for an admin", async () => {
    const withoutDue = await createItem();
    const withDue = await createItem({ due: "2027-01-10" });
    const response = await bulkEdit(team.admin.user, [withoutDue, withDue], { due: "2027-03-01" });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "Due dates move by request, one card at a time." });
    expect((await readItems([withoutDue, withDue])).map((item) => item.due)).toEqual([null, "2027-01-10"]);
  });

  it("removes due dates for a caller with dates and refuses it for others", async () => {
    const withDue = await createItem({ due: "2027-01-10" });
    const refused = await bulkEdit(team.member.user, [withDue], { due: null });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual({ error: "Due dates move by request. Open the card and request a new date." });
    const cleared = await bulkEdit(team.ops.user, [withDue], { due: null });
    expect(cleared.statusCode).toBe(200);
    expect((await readItems([withDue]))[0].due).toBeNull();
  });

  it("notifies the new owner once for the whole batch", async () => {
    const ids = [await createItem(), await createItem(), await createItem()];
    const response = await bulkEdit(team.ops.user, ids, { owner: otherMember.member });
    expect(response.statusCode).toBe(200);
    const notifications = await selectRows(
      "SELECT to_member, from_member, kind, ref_id, text FROM notifications WHERE to_member = $1",
      [otherMember.member],
    );
    expect(notifications).toEqual([
      { to_member: otherMember.member, from_member: team.ops.member, kind: "assigned", ref_id: ids[0], text: "assigned you 3 items (bulk edit)" },
    ]);
  });

  it("tells the reviewers about each item sent to Review, as a single PATCH does", async () => {
    const task = await createItem();
    const response = await bulkEdit(team.member.user, [task], { status: "review" });
    expect(response.statusCode).toBe(200);
    const notifications = await selectRows(
      "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_id = $1 AND kind = 'review' ORDER BY to_member",
      [task],
    );
    expect(notifications).toEqual(
      expect.arrayContaining(
        [team.admin.member, team.ops.member].map((to_member) => ({
          to_member,
          from_member: team.member.member,
          kind: "review",
          text: "sent for review: Write the case study",
        })),
      ),
    );
  });

  it("refuses a change of owner without reassign", async () => {
    const task = await createItem();
    const response = await bulkEdit(team.member.user, [task], { owner: otherMember.member });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can assign or reassign work." });
  });

  it("refuses a caller whose selection includes someone else's work, and rolls every item back", async () => {
    const own = await createItem();
    const othersItem = await createItem({ owner: otherMember.member });
    const response = await bulkEdit(team.member.user, [own, othersItem], { priority: "urgent" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: "You can change your own work only. This belongs to Bulkother. Ask Priyanka or Amit.",
    });
    expect((await readItems([own, othersItem])).map((item) => item.priority)).toEqual(["medium", "medium"]);
    const history = await selectRows(
      "SELECT 1 FROM record_history WHERE record_type = 'items' AND record_id = ANY($1::int[]) AND action = 'updated'",
      [[own, othersItem]],
    );
    expect(history).toEqual([]);
  });

  it("refuses an unknown or deleted item with 404 and changes nothing", async () => {
    const task = await createItem();
    const deleted = await createItem();
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [deleted]);
    const response = await bulkEdit(team.admin.user, [task, deleted], { priority: "low" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Item not found." });
    expect((await readItems([task]))[0].priority).toBe("medium");
  });

  it("refuses 501 ids, a huge id, no ids, no change and an unknown field with 400", async () => {
    const ids = Array.from({ length: 501 }, (_, index) => index + 1);
    const tooMany = await bulkEdit(team.admin.user, ids, { priority: "low" });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json().error).toContain("Bulk edit at most 500 items at a time.");
    expect((await bulkEdit(team.admin.user, [2147483648], { priority: "low" })).statusCode).toBe(400);
    expect((await bulkEdit(team.admin.user, [], { priority: "low" })).json()).toEqual({ error: "ids: Pick at least one item." });
    expect((await bulkEdit(team.admin.user, [1], {})).json()).toEqual({ error: "changes: Pick at least one change." });
    expect((await bulkEdit(team.admin.user, [1], { title: "New" })).statusCode).toBe(400);
  });

  it("refuses a code that is not in its settings list", async () => {
    const task = await createItem();
    const response = await bulkEdit(team.admin.user, [task], { brand: "b_missing" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "brand: This code is not in the brands list." });
  });

  it("links every item to a real goal, and refuses an unknown or deleted goal", async () => {
    const goal = await selectRows("INSERT INTO goals (title, sort_order) VALUES ('Bulk goal', 0) RETURNING id");
    const goalId = Number(goal[0].id);
    const tasks = [await createItem(), await createItem()];
    const response = await bulkEdit(team.admin.user, tasks, { goalId });
    expect(response.json()).toEqual({ updated: tasks });
    expect(await selectRows("SELECT is_ad_hoc, goal_id FROM items WHERE id = ANY($1::int[])", [tasks])).toEqual([
      { is_ad_hoc: false, goal_id: goalId },
      { is_ad_hoc: false, goal_id: goalId },
    ]);
    await selectRows("UPDATE goals SET deleted_at = now() WHERE id = $1", [goalId]);
    const other = await createItem();
    for (const refusedGoalId of [goalId, 2147483000]) {
      const refused = await bulkEdit(team.admin.user, [other], { goalId: refusedGoalId });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error: "goalId: No goal has this id." });
    }
  });
});
