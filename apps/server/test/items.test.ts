import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createTestStorage } from "./test-storage";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like seed.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMemberId = 0;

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
async function addPerson(name: string, role: string, active = true) {
  const email = `${name.toLowerCase()}@items.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the given login and returns its id.
async function createItemAs(userId: number, body: object = taskBody): Promise<number> {
  const response = await requestAs(userId, "POST", "/api/items", body);
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Adds a goal straight to the database and returns its id.
async function addGoal(title: string): Promise<number> {
  const result = await client.query("INSERT INTO goals (title, sort_order) VALUES ($1, 0) RETURNING id", [title]);
  return Number(result.rows[0].id);
}

// Gives members one permission from the matrix, as an admin would in Team & permissions.
async function allowMembers(permission: string) {
  await client.query(
    `UPDATE app_settings SET value = jsonb_set(value, ARRAY[$1, 'member'], '1') WHERE key = 'perms'`,
    [permission],
  );
}

// Reads the notifications written about an item, oldest first.
async function readNotifications(itemId: number) {
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'items' AND ref_id = $1 ORDER BY id",
    [itemId],
  );
  return result.rows;
}

// Reads the history rows written about an item, oldest first.
async function readHistory(itemId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'items' AND record_id = $1 ORDER BY id`,
    [itemId],
  );
  return result.rows;
}

// Wraps the test database so every notification insert inside a transaction fails,
// as if the database broke part way through a write.
function failNotificationInserts(database: DbWithTransactions): DbWithTransactions {
  return {
    query: database.query,
    connect: async () => {
      const connection = await database.connect();
      // Refuses notification inserts and passes every other statement on.
      const query: Db["query"] = (sql, values) =>
        sql.startsWith("INSERT INTO notifications") ? Promise.reject(new Error("Notifications are down.")) : connection.query(sql, values);
      return { query, release: connection.release };
    },
  };
}

// The notifications about an item sent to this test's team, ignoring the other admins and ops in the local database.
async function readNotificationsToTeam(itemId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMemberId];
  const rows = await readNotifications(itemId);
  return rows.filter((row) => teamIds.includes(row.to_member)).sort((first, second) => first.to_member - second.to_member);
}

// Opens the test transaction and adds the default permissions, the list values used here and the team.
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
       ('activityTypes', 'c_blog', 'Blog'), ('brands', 'vg', 'Vision Graphics'), ('workTypes', 'content', 'Content writing'),
       ('contentTypes', 'blog', 'Blog')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Itemadmin", "admin");
  team.ops = await addPerson("Itemops", "ops");
  team.member = await addPerson("Itemmember", "member");
  otherMemberId = (await addPerson("Itemother", "member")).member;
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

describe("POST /api/items", () => {
  // A new item starts Assigned, Medium priority, entered by hand, Ad hoc, quantity 1, with a "Created" history line.
  it("creates a task with the artifact's defaults", async () => {
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, owner: team.member.member });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({
      kind: "task",
      title: "Write the case study",
      status: "todo",
      priority: "medium",
      source: "manual",
      goalId: "_adhoc",
      actType: "c_case",
      qty: 1,
      owner: team.member.member,
      helpers: [],
      desc: "",
      blocked: false,
      createdBy: team.member.member,
      updatedBy: team.member.member,
    });
    expect(response.json().history).toMatchObject([{ action: "created", field: null, t: "Created", by: team.member.member }]);
    expect(await readNotifications(response.json().id)).toEqual([]);
  });

  // Each kind can be created with its own fields: a routine (weekly by default), a content piece and a project.
  it.each([
    [{ kind: "routine", when: "Every Monday" }, { cadence: "weekly", when: "Every Monday", active: true }],
    [{ kind: "routine", cadence: "daily" }, { cadence: "daily" }],
    [
      { kind: "task", contentType: "blog", publishDate: "2026-12-20", due: "2026-12-18", qty: 3 },
      { contentType: "blog", publishDate: "2026-12-20", due: "2026-12-18", qty: 3, cadence: null },
    ],
    [
      { kind: "project", start: "2026-12-01", due: "2027-01-15", brand: "vg", type: "content", priority: "high" },
      { start: "2026-12-01", due: "2027-01-15", brand: "vg", type: "content", priority: "high" },
    ],
  ])("creates %j", async (fields, expected) => {
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, ...fields });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ ...expected, kind: fields.kind, status: "todo" });
  });

  // Work can be created for a real goal (slice 6 brief, decision 4): goal_id is set and it is not Ad hoc.
  it("creates work linked to a goal", async () => {
    const goalId = await addGoal("Grow trade show leads");
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, goalId });
    expect(response.statusCode).toBe(201);
    expect(response.json().goalId).toBe(goalId);
    const stored = await client.query("SELECT is_ad_hoc, goal_id FROM items WHERE id = $1", [response.json().id]);
    expect(stored.rows[0]).toEqual({ is_ad_hoc: false, goal_id: goalId });
  });

  // The goal, title, activity type and quantity rules answer with the artifact's messages.
  it.each([
    [{ goalId: undefined }, "goalId: Pick a goal, or Ad hoc / business as usual."],
    [{ goalId: "none" }, "goalId: Pick a goal, or Ad hoc / business as usual."],
    [{ goalId: 2147483000 }, "goalId: No goal has this id."],
    [{ title: "   " }, "title: Give it a title first."],
    [{ actType: undefined }, "actType: Pick an activity type. It is what the Output dashboard counts."],
    [{ qty: 0 }, "qty: Quantity is a whole number, 1 or more."],
    [{ qty: 1.5 }, "qty: Quantity is a whole number, 1 or more."],
    [{ actType: "nope" }, "actType: This code is not in the activityTypes list."],
    [{ brand: "nope" }, "brand: This code is not in the brands list."],
    [{ type: "nope" }, "type: This code is not in the workTypes list."],
    [{ brand: "" }, "brand: Send null instead of an empty value."],
    [{ templateId: "website" }, "templateId: Only projects use a template."],
  ])("refuses %j with 400", async (fields, error) => {
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, ...fields });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // Text fields take up to their limit and refuse one character more (spec Q57).
  it.each([
    ["title", 200],
    ["when", 200],
    ["initId", 200],
  ])("takes %s up to %i characters on create", async (field, limit) => {
    const atLimit = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, [field]: "x".repeat(limit) });
    expect(atLimit.statusCode).toBe(201);
    const overLimit = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, [field]: "x".repeat(limit + 1) });
    expect(overLimit.statusCode).toBe(400);
    expect(overLimit.json()).toEqual({ error: `${field}: Keep it under ${limit} characters.` });
  });

  // A member creates work for themselves only; the artifact's toast says who assigns work to others.
  it("refuses a member creating work for someone else with 403", async () => {
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, owner: otherMemberId });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: "You can create work for yourself. Priyanka or Amit assigns work to others.",
    });
    expect((await client.query("SELECT count(*)::int AS total FROM items WHERE title = $1", [taskBody.title])).rows[0].total).toBe(0);
  });

  // Ops may assign work, and the new owner is told about it.
  it("lets ops create work for someone else and notifies the owner", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.member.member });
    expect(await readNotifications(id)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "assigned", text: "assigned you: Write the case study" },
    ]);
  });

  // An owner who is not an active team member is bad input.
  it("refuses an unknown owner with 400", async () => {
    const response = await requestAs(team.admin.user, "POST", "/api/items", { ...taskBody, owner: 999999 });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "owner: No active team member has this id." });
  });

  // A member who has left the team cannot be given new work.
  it("refuses an inactive owner with 400", async () => {
    const gone = await addPerson("Itemgone", "member", false);
    const response = await requestAs(team.admin.user, "POST", "/api/items", { ...taskBody, owner: gone.member });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "owner: No active team member has this id." });
  });
});

describe("GET /api/items and /api/items/:id", () => {
  // Every signed-in member sees every item, in creation order, filtered by kind when asked.
  it("lists items and filters by kind", async () => {
    const taskId = await createItemAs(team.member.user);
    const routineId = await createItemAs(team.ops.user, { ...taskBody, kind: "routine", title: "Weekly post" });
    const all = await requestAs(team.member.user, "GET", "/api/items");
    const ids = all.json().map((item: { id: number }) => item.id);
    expect(ids.indexOf(taskId)).toBeLessThan(ids.indexOf(routineId));
    const routines = await requestAs(team.member.user, "GET", "/api/items?kind=routine");
    expect(routines.json().map((item: { id: number }) => item.id)).toContain(routineId);
    expect(routines.json().map((item: { id: number }) => item.id)).not.toContain(taskId);
  });

  // A filter value outside the list is bad input.
  it("refuses an unknown kind filter with 400", async () => {
    const response = await requestAs(team.member.user, "GET", "/api/items?kind=goal");
    expect(response.statusCode).toBe(400);
  });

  // One item comes with its history, newest first, with display text.
  it("returns one item with its history", async () => {
    const id = await createItemAs(team.member.user);
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { priority: "high" });
    const response = await requestAs(team.ops.user, "GET", `/api/items/${id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json().history.map((entry: { t: string }) => entry.t)).toEqual(["Priority: Medium → High", "Created"]);
  });

  // A malformed id is bad input; an unknown id answers 404.
  it("answers 400 for a malformed id and 404 for an unknown one", async () => {
    const malformed = await requestAs(team.member.user, "GET", "/api/items/abc");
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json()).toEqual({ error: "The item id must be a whole number." });
    const unknown = await requestAs(team.member.user, "GET", "/api/items/999999");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Item not found." });
  });
});

describe("PATCH /api/items/:id fields", () => {
  // Only the sent fields change, and each change gets a history line with the old and new value.
  it("changes only the sent fields and writes history", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, brand: "vg" });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, {
      title: "Write the Coca-Cola case study",
      when: "Mornings",
      estHours: 4,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ title: "Write the Coca-Cola case study", when: "Mornings", estHours: 4, brand: "vg" });
    expect((await readHistory(id)).slice(1)).toEqual([
      { by: team.member.member, action: "updated", field: "title", old_value: "Write the case study", new_value: "Write the Coca-Cola case study" },
      { by: team.member.member, action: "updated", field: "when", old_value: null, new_value: "Mornings" },
      { by: team.member.member, action: "updated", field: "estHours", old_value: null, new_value: 4 },
    ]);
  });

  // Sending the value already stored is not a change: no history, no new updatedAt.
  it("writes nothing for an unchanged value", async () => {
    const id = await createItemAs(team.member.user);
    const before = (await requestAs(team.member.user, "GET", `/api/items/${id}`)).json();
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { title: taskBody.title, desc: "" });
    expect(response.json().updatedAt).toBe(before.updatedAt);
    expect(await readHistory(id)).toHaveLength(1);
  });

  // Fields of later slices and bad values are refused before anything is saved.
  it.each([
    [{ health: "on" }, 'Unrecognized key: "health"'],
    [{ status: "closed" }, 'status: Invalid option: expected one of "todo"|"doing"|"waiting"|"review"|"revise"|"done"|"dropped"'],
    [{ due: "2026-13-01" }, "due: Invalid ISO date"],
    [{ goalId: null }, "goalId: Pick a goal, or Ad hoc / business as usual."],
    [{ actType: null }, "actType: Pick an activity type. It is what the Output dashboard counts."],
    [{ brand: "nope" }, "brand: This code is not in the brands list."],
    [{ type: "nope" }, "type: This code is not in the workTypes list."],
  ])("refuses %j with 400", async (payload, error) => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // Text fields take up to their limit and refuse one character more (spec Q57).
  it.each([
    ["title", 200],
    ["when", 200],
    ["initId", 200],
    ["desc", 20000],
    ["deliverables", 20000],
  ])("takes %s up to %i characters on change", async (field, limit) => {
    const id = await createItemAs(team.member.user);
    const atLimit = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { [field]: "x".repeat(limit) });
    expect(atLimit.statusCode).toBe(200);
    expect(atLimit.json()[field]).toHaveLength(limit);
    const overLimit = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { [field]: "x".repeat(limit + 1) });
    expect(overLimit.statusCode).toBe(400);
    expect(overLimit.json()).toEqual({ error: `${field}: Keep it under ${limit} characters.` });
  });

  // An item is linked to a real goal and made Ad hoc again: goal_id and is_ad_hoc change together,
  // and history names the goal by its title.
  it("links an item to a goal and makes it Ad hoc again", async () => {
    const id = await createItemAs(team.member.user);
    const goalId = await addGoal("Grow trade show leads");
    const linked = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { goalId });
    expect(linked.statusCode).toBe(200);
    expect(linked.json().goalId).toBe(goalId);
    expect(linked.json().history[0].t).toBe("Goal: Ad hoc / business as usual → Grow trade show leads");
    expect((await client.query("SELECT is_ad_hoc, goal_id FROM items WHERE id = $1", [id])).rows[0]).toEqual({ is_ad_hoc: false, goal_id: goalId });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { goalId: "_adhoc" });
    expect(response.json().goalId).toBe("_adhoc");
    expect(response.json().history[0].t).toBe("Goal: Grow trade show leads → Ad hoc / business as usual");
    const stored = await client.query("SELECT is_ad_hoc, goal_id FROM items WHERE id = $1", [id]);
    expect(stored.rows[0]).toEqual({ is_ad_hoc: true, goal_id: null });
  });

  // A goal id must be a goal that is not deleted (slice 6 brief, decision 4); an archived goal is still accepted.
  // An item that keeps a goal deleted since can still be changed.
  it("refuses an unknown or deleted goal and accepts an archived one", async () => {
    const id = await createItemAs(team.member.user);
    const deletedGoal = await addGoal("Old goal");
    const archivedGoal = await addGoal("Archived goal");
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [deletedGoal]);
    await client.query("UPDATE goals SET archived = true WHERE id = $1", [archivedGoal]);
    for (const goalId of [deletedGoal, 2147483000]) {
      const refused = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { goalId });
      expect(refused.statusCode).toBe(400);
      expect(refused.json()).toEqual({ error: "goalId: No goal has this id." });
    }
    const created = await requestAs(team.member.user, "POST", "/api/items", { ...taskBody, goalId: deletedGoal });
    expect(created.json()).toEqual({ error: "goalId: No goal has this id." });
    expect((await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { goalId: archivedGoal })).json().goalId).toBe(archivedGoal);
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [archivedGoal]);
    const kept = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { goalId: archivedGoal, title: "Renamed" });
    expect(kept.statusCode).toBe(200);
    expect(kept.json()).toMatchObject({ goalId: archivedGoal, title: "Renamed" });
  });

  // An unknown item answers 404.
  it("answers 404 for an unknown item", async () => {
    const response = await requestAs(team.admin.user, "PATCH", "/api/items/999999", { title: "x" });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Item not found." });
  });

  // Setting a first due date is free; moving or clearing a set one is refused for a member
  // (409 with the artifact's toast), who must request a new date instead (F19).
  it("sets a first due date, and refuses a member moving or clearing it with 409", async () => {
    const id = await createItemAs(team.member.user);
    const first = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { due: "2026-12-20" });
    expect(first.json().due).toBe("2026-12-20");
    const moved = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { due: "2026-12-30" });
    expect(moved.statusCode).toBe(409);
    expect(moved.json()).toEqual({ error: "Due dates move by request. Open the card and request a new date." });
    const cleared = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { due: null });
    expect(cleared.statusCode).toBe(409);
    expect(cleared.json()).toEqual({ error: "Due dates move by request. Open the card and request a new date." });
    expect(await readHistory(id)).toHaveLength(2);
  });

  // A `dates` holder may not move a set due date to another day here either: it needs a reason (F19),
  // so the refusal sends them to Change date. The date and its history stay as they were.
  it("refuses ops moving a set due date with 409", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member, due: "2026-12-20" });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { due: "2026-12-30" });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "Changing a set date needs a reason. Use Change date in the card." });
    expect((await requestAs(team.ops.user, "GET", `/api/items/${id}`)).json()).toMatchObject({ due: "2026-12-20", dueOrig: null, dueHist: [] });
    expect(await readHistory(id)).toHaveLength(1);
  });

  // A `dates` holder may clear a set due date directly, as in the artifact: a normal history line,
  // no reason, no due history, and the original due date untouched.
  it("lets ops clear a set due date", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member, due: "2026-12-20" });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { due: null });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ due: null, dueOrig: null, dueHist: [] });
    expect((await readHistory(id)).at(-1)).toEqual({
      by: team.ops.member,
      action: "updated",
      field: "due",
      old_value: "2026-12-20",
      new_value: null,
    });
  });

  // An approver may still set a due date on work that has none.
  it("lets ops set a first due date", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { due: "2026-12-20" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ due: "2026-12-20", dueOrig: null });
  });
});

describe("PATCH /api/items/:id owner rule", () => {
  // A member may not edit work owned by someone else; the toast names the owner.
  it("refuses a member editing someone else's item with 403", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { title: "Mine now" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "You can change your own work only. This belongs to Itemops. Ask Priyanka or Amit." });
    expect(await readHistory(id)).toHaveLength(1);
  });

  // Unowned work belongs to whoever created it; anyone else is told it belongs to no one yet.
  it("lets the creator of unowned work edit it, and no one else", async () => {
    const id = await createItemAs(team.ops.user);
    const creator = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { priority: "low" });
    expect(creator.statusCode).toBe(200);
    const other = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { priority: "high" });
    expect(other.json()).toEqual({ error: "You can change your own work only. This belongs to no one yet. Ask Priyanka or Amit." });
  });

  // Helpers can view and comment but not edit (spec Q5).
  it("refuses a helper", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { helpers: [team.member.member] });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { priority: "high" });
    expect(response.statusCode).toBe(403);
  });

  // With `editOthers`, a member may edit someone else's item.
  it("lets a member with editOthers edit someone else's item", async () => {
    await allowMembers("editOthers");
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { priority: "high" });
    expect(response.statusCode).toBe(200);
    expect(response.json().priority).toBe("high");
  });

  // Changing the owner or the helpers needs `reassign`.
  it.each(["owner", "helpers"])("refuses a member changing %s with 403", async (field) => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const payload = field === "owner" ? { owner: null } : { helpers: [otherMemberId] };
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, payload);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can assign or reassign work." });
  });

  // A member who has left the team cannot become the owner or a new helper.
  it.each([
    ["owner", "owner: No active team member has this id."],
    ["helpers", "helpers: Every helper must be an active team member."],
  ])("refuses an inactive member as %s with 400", async (field, error) => {
    const gone = await addPerson("Itemgone", "member", false);
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    const payload = field === "owner" ? { owner: gone.member } : { helpers: [otherMemberId, gone.member] };
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // An owner who has since left the team does not block a change that sends the same owner again.
  it("accepts the unchanged owner after they left the team", async () => {
    const leaving = await addPerson("Itemleaving", "member");
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: leaving.member });
    await client.query("UPDATE team_members SET active = false WHERE id = $1", [leaving.member]);
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { owner: leaving.member, priority: "high" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ owner: leaving.member, priority: "high" });
  });

  // A helper who has since left the team stays on the item and does not block later helper changes.
  it("keeps a helper who left the team and still lets helpers change", async () => {
    const leaving = await addPerson("Itemleaving", "member");
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { helpers: [leaving.member] });
    await client.query("UPDATE team_members SET active = false WHERE id = $1", [leaving.member]);
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { helpers: [leaving.member, otherMemberId] });
    expect(response.statusCode).toBe(200);
    expect(response.json().helpers).toEqual([leaving.member, otherMemberId].sort((a, b) => a - b));
  });
});

describe("PATCH /api/items/:id status (F4)", () => {
  // Members move freely between open statuses; Waiting marks the item blocked, leaving Waiting clears it.
  it("lets a member move between open statuses and sets and clears blocked", async () => {
    const id = await createItemAs(team.member.user);
    const waiting = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "waiting" });
    expect(waiting.json()).toMatchObject({ status: "waiting", blocked: true });
    expect(waiting.json().blockedSince).not.toBeNull();
    const doing = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "doing" });
    expect(doing.json()).toMatchObject({ status: "doing", blocked: false, blockedSince: null, escalatedAt: null });
    expect(doing.json().history[0].t).toBe("Status: Waiting / blocked → In progress");
  });

  // A member who tries to close open work submits it for review instead (legacy `submitReview`):
  // it records when and by whom, and the reviewers (admins and ops) are told.
  it.each(["done", "dropped"])("sends a member's %s to review and tells the reviewers", async (status) => {
    const id = await createItemAs(team.member.user);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ status: "review", reviewBy: team.member.member, doneAt: null, approvedBy: null });
    expect(response.json().reviewAt).not.toBeNull();
    const text = "submitted for review: Write the case study";
    expect(await readNotificationsToTeam(id)).toEqual([
      { to_member: team.admin.member, from_member: team.member.member, kind: "review", text },
      { to_member: team.ops.member, from_member: team.member.member, kind: "review", text },
    ]);
  });

  // Setting the status to Review tells the reviewers, except the person who set it (legacy `moveField`).
  // It records no review time or reviewer, as in the artifact.
  it("tells the other reviewers when the status is set to review", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "review" });
    expect(response.json()).toMatchObject({ status: "review", reviewAt: null, reviewBy: null });
    expect(await readNotificationsToTeam(id)).toEqual([
      { to_member: team.admin.member, from_member: team.ops.member, kind: "review", text: "sent for review: Write the case study" },
    ]);
  });

  // Work going to review needs an activity type first (F31). Cards from the artifact can lack one.
  it("refuses review without an activity type with 400", async () => {
    const id = await createItemAs(team.member.user);
    await client.query("UPDATE items SET activity_type = NULL WHERE id = $1", [id]);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "done" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Set the activity type first (in the card, under Output). Every card needs one." });
  });

  // Members may not send back work, or reopen or move closed work.
  it("refuses a member sending back or reopening work with 403", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const sendBack = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "revise" });
    expect(sendBack.statusCode).toBe(403);
    expect(sendBack.json()).toEqual({
      error: "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.",
    });
    await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "done" });
    const reopen = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "doing" });
    expect(reopen.statusCode).toBe(403);
  });

  // An approver closes work directly: Done records when and by whom.
  it("lets ops close work and records the approval", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "done" });
    expect(response.json()).toMatchObject({ status: "done", approvedBy: team.ops.member });
    expect(response.json().doneAt).not.toBeNull();
    expect(response.json().approvedAt).toBe(response.json().doneAt);
  });

  // A normal reopen of approved work into Review (not an undo) keeps the approval, writes an "updated" line,
  // and tells the other reviewers, as since slice 2a.
  it("keeps the approval when ops reopens done work into review", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const done = (await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "done" })).json();
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "review" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: "review",
      approvedBy: team.ops.member,
      approvedAt: done.approvedAt,
      doneAt: done.doneAt,
    });
    expect((await readHistory(id)).at(-1)).toMatchObject({ action: "updated", field: "status", old_value: "done", new_value: "review" });
    expect(await readNotificationsToTeam(id)).toEqual([
      { to_member: team.admin.member, from_member: team.ops.member, kind: "review", text: "sent for review: Write the case study" },
    ]);
  });

  // Once approved, a member may not change the quantity or the activity type (F31).
  it.each([[{ qty: 2 }], [{ actType: "c_blog" }]])("refuses a member changing %j on approved work", async (payload) => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { status: "done" });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, payload);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({
      error: "Approved work is locked. Ask Priyanka or Amit to change its activity type or quantity.",
    });
  });
});

describe("PATCH /api/items/:id notifications", () => {
  // A new owner and a new helper are told; nobody is told about their own change.
  it("notifies a new owner and new helpers, but not the person making the change", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { owner: team.member.member, helpers: [otherMemberId, team.ops.member] });
    expect(await readNotifications(id)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "assigned", text: "assigned you: Write the case study" },
      { to_member: otherMemberId, from_member: team.ops.member, kind: "assigned", text: "added you as a helper on: Write the case study" },
    ]);
    expect((await requestAs(team.ops.user, "GET", `/api/items/${id}`)).json().helpers).toEqual(
      [otherMemberId, team.ops.member].sort((a, b) => a - b),
    );
  });

  // Only people newly @mentioned in the details are told, and never the writer.
  it("notifies new mentions only", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const first = `Check with @{${team.ops.member}} and @{${team.member.member}}`;
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { desc: first });
    await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { desc: `${first}, then @{${otherMemberId}}` });
    expect(await readNotifications(id)).toEqual([
      { to_member: team.ops.member, from_member: team.member.member, kind: "mention", text: first },
      { to_member: otherMemberId, from_member: team.member.member, kind: "mention", text: `${first}, then @{${otherMemberId}}` },
    ]);
    expect((await readHistory(id)).at(-1)).toMatchObject({ field: "desc" });
  });
});

describe("PATCH /api/items/:id refused and failed writes", () => {
  // A refused change saves nothing: no field, no history line, no notification.
  it("writes no history or notifications for a refused change", async () => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, {
      status: "done",
      owner: otherMemberId,
      desc: `Ask @{${team.ops.member}}`,
    });
    expect(response.statusCode).toBe(403);
    expect(await readHistory(id)).toHaveLength(1);
    expect(await readNotifications(id)).toEqual([]);
    expect((await requestAs(team.member.user, "GET", `/api/items/${id}`)).json()).toMatchObject({ status: "todo", desc: "" });
  });

  // A write that fails part way is rolled back whole: the item, its history and its notifications.
  it("saves nothing when a write fails part way", async () => {
    const id = await createItemAs(team.ops.user, { ...taskBody, owner: team.ops.member });
    const response = await buildApp({ db: failNotificationInserts(db), devAuth: true, storage: testStorage }).inject({
      method: "PATCH",
      url: `/api/items/${id}`,
      payload: { owner: team.member.member, title: "Changed" },
      headers: { "x-dev-user-id": String(team.ops.user) },
    });
    expect(response.statusCode).toBe(500);
    expect(await readHistory(id)).toHaveLength(1);
    expect(await readNotifications(id)).toEqual([]);
    expect((await requestAs(team.ops.user, "GET", `/api/items/${id}`)).json()).toMatchObject({
      owner: team.ops.member,
      title: taskBody.title,
    });
  });
});

describe("GET /api/legacy/:type/:legacyId", () => {
  // An imported item is found by its old artifact id; an unknown id answers 404.
  it("finds an item by its old id", async () => {
    const id = await createItemAs(team.member.user);
    await client.query("UPDATE items SET legacy_id = 'it-test-legacy' WHERE id = $1", [id]);
    const found = await requestAs(team.member.user, "GET", "/api/legacy/items/it-test-legacy");
    expect(found.json()).toEqual({ type: "items", id });
    const unknown = await requestAs(team.member.user, "GET", "/api/legacy/goals/gl-nothing");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "No record has this old id." });
  });

  // A type outside items, goals and requests is bad input.
  it("refuses an unknown type with 400", async () => {
    const response = await requestAs(team.member.user, "GET", "/api/legacy/kpis/kpi-1");
    expect(response.statusCode).toBe(400);
  });
});

describe("item routes and account states", () => {
  // Unlinked and removed members are refused on every item route, even with a valid login.
  it.each([
    ["GET", "/api/items", undefined],
    ["GET", "/api/items/1", undefined],
    ["POST", "/api/items", taskBody],
    ["PATCH", "/api/items/1", { title: "Changed" }],
    ["GET", "/api/legacy/items/it-1", undefined],
  ] as const)("refuses unlinked and inactive accounts on %s %s", async (method, url, payload) => {
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@items.test') RETURNING id");
    const inactive = await addPerson("Itemgone", "member", false);
    const asUnlinked = await requestAs(Number(unlinked.rows[0].id), method, url, payload);
    expect(asUnlinked.statusCode).toBe(403);
    expect(asUnlinked.json()).toEqual({ error: "No team member is linked to this email." });
    const asInactive = await requestAs(inactive.user, method, url, payload);
    expect(asInactive.statusCode).toBe(403);
    expect(asInactive.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});
