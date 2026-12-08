import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createTestStorage } from "./test-storage";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const { storage: testStorage } = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// A valid create body: an Ad hoc one-off task with an activity type.
const taskBody = { kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "c_case" };

// A valid create body for a project.
const projectBody = { kind: "project", title: "Launch the site", goalId: "_adhoc", actType: "c_case" };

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

// Adds a login and a team member with the same email and returns both ids.
async function addPerson(name: string, role: string, active = true) {
  const email = `${name.toLowerCase()}@parts.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the given database (the test database by default).
function requestAs(
  userId: number,
  method: "GET" | "POST" | "PATCH" | "PUT",
  url: string,
  payload?: object,
  database = db,
) {
  return buildApp({ db: database, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the given login and returns it as the API answered.
async function createItemAs(userId: number, body: object) {
  const response = await requestAs(userId, "POST", "/api/items", body);
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Creates the member's own task with the given sub-task texts; returns the item id and the new sub-tasks.
async function createTaskWithSubtasks(texts: string[]) {
  const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
  const response = await requestAs(team.member.user, "POST", `/api/items/${item.id}/subtasks`, { texts });
  expect(response.statusCode).toBe(201);
  return { id: item.id as number, subtasks: response.json() as { id: number; text: string }[] };
}

// Creates the member's own project with one milestone; returns the project id and the milestone id.
async function createProjectWithMilestone(milestone: object = { name: "Go-live", date: "2026-12-20" }) {
  const item = await createItemAs(team.member.user, { ...projectBody, owner: team.member.member });
  const response = await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, milestone);
  expect(response.statusCode).toBe(201);
  return { id: item.id as number, milestoneId: response.json()[0].id as number };
}

// Reads the item as the API returns it.
async function readItem(id: number) {
  return (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json();
}

// The notifications about an item sent to this test's team, ignoring the other admins and ops in the local database,
// sorted by recipient.
async function readNotificationsToTeam(itemId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMember.member];
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'items' AND ref_id = $1 ORDER BY id",
    [itemId],
  );
  return result.rows.filter((row) => teamIds.includes(row.to_member)).sort((first, second) => first.to_member - second.to_member);
}

// Counts the history lines written about an item.
async function countHistory(itemId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM record_history WHERE record_type = 'items' AND record_id = $1", [
    itemId,
  ]);
  return result.rows[0].total;
}

// Today's date in India, the team's calendar.
function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// Opens the test transaction and adds the default permissions, the list values and template used here, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study'), ('contentTypes', 'blog', 'Blog'),
       ('channels', 'li', 'LinkedIn'), ('workTypes', 'content', 'Content writing')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO project_templates (code, name, kind, work_type, sort_order) VALUES ('parts_test', 'Parts test', 'project', 'content', 99)`,
  );
  await client.query(
    `INSERT INTO project_template_milestones (template_code, position, name, days_after_start)
     VALUES ('parts_test', 0, 'Brief', 0), ('parts_test', 1, 'Draft', 5), ('parts_test', 2, 'Live', 12)`,
  );
  team.admin = await addPerson("Partsadmin", "admin");
  team.ops = await addPerson("Partsops", "ops");
  team.member = await addPerson("Partsmember", "member");
  otherMember = await addPerson("Partsother", "member");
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

describe("POST /api/items/:id/subtasks", () => {
  // New sub-tasks go to the end, show on the item, and write the artifact's history line.
  it("adds sub-tasks at the end with one history line", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    expect(subtasks).toMatchObject([{ text: "Draft", done: false, doneAt: null, owner: null, due: null, order: 1 }]);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/subtasks`, { texts: [" Edit ", "Publish"] });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject([{ text: "Edit", order: 2 }, { text: "Publish", order: 3 }]);
    const item = await readItem(id);
    expect(item.subtasks.map((subtask: { text: string }) => subtask.text)).toEqual(["Draft", "Edit", "Publish"]);
    expect(item.updatedBy).toBe(team.member.member);
    expect(item.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["2 sub-tasks added", "Sub-task added: Draft"]);
  });

  // Bad bodies are refused.
  it.each([
    [{}, "texts: Invalid input: expected array, received undefined"],
    [{ texts: [] }, "texts: Write the sub-task first."],
    [{ texts: ["  "] }, "texts.0: Write the sub-task first."],
    [{ texts: ["x".repeat(201)] }, "texts.0: Keep it under 200 characters."],
    [{ texts: ["x"], done: true }, 'Unrecognized key: "done"'],
  ])("refuses %j with 400", async (payload, error) => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.member.user, "POST", `/api/items/${item.id}/subtasks`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // The owner rule applies: a member cannot add sub-tasks to someone else's work.
  it("refuses a member on someone else's work with 403, an unknown item with 404 and a malformed id with 400", async () => {
    const item = await createItemAs(team.ops.user, { ...taskBody, owner: otherMember.member });
    const forbidden = await requestAs(team.member.user, "POST", `/api/items/${item.id}/subtasks`, { texts: ["x"] });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ error: "You can change your own work only. This belongs to Partsother. Ask Priyanka or Amit." });
    expect((await requestAs(team.member.user, "POST", "/api/items/999999999/subtasks", { texts: ["x"] })).statusCode).toBe(404);
    expect((await requestAs(team.member.user, "POST", "/api/items/abc/subtasks", { texts: ["x"] })).statusCode).toBe(400);
    expect(await countHistory(item.id)).toBe(1);
  });
});

describe("PATCH /api/items/:id/subtasks/:subtaskId", () => {
  // Ticking records when it was done, reopening clears it; each writes the artifact's line.
  it("ticks and reopens a sub-task", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    const done = await requestAs(team.member.user, "PATCH", url, { done: true });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ id: subtasks[0].id, done: true });
    expect(done.json().doneAt).not.toBeNull();
    const reopened = await requestAs(team.member.user, "PATCH", url, { done: false });
    expect(reopened.json()).toMatchObject({ done: false, doneAt: null });
    const lines = (await readItem(id)).history.slice(0, 2).map((line: { t: string }) => line.t);
    expect(lines).toEqual(["Sub-task reopened: Draft", "Sub-task done: Draft"]);
  });

  // A new owner is told, as the artifact's subown does; text and due date changes write their own lines.
  it("sets the owner, text and due date and tells the new owner", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    const response = await requestAs(team.member.user, "PATCH", url, { owner: otherMember.member, text: "First draft", due: "2026-12-18" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ owner: otherMember.member, text: "First draft", due: "2026-12-18" });
    expect(await readNotificationsToTeam(id)).toEqual([
      {
        to_member: otherMember.member,
        from_member: team.member.member,
        kind: "assigned",
        text: "assigned you a sub-task: First draft (Write the case study)",
      },
    ]);
    const lines = (await readItem(id)).history.slice(0, 3).map((line: { t: string }) => line.t);
    expect(lines).toEqual(expect.arrayContaining(["Sub-task owner: Partsother", "Sub-task: Draft → First draft", "Sub-task First draft due: — → 2026-12-18"]));
  });

  // Removal only marks the sub-task deleted; it leaves the item's list and can be restored.
  it("removes and restores a sub-task without deleting the row", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft", "Edit"]);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    expect((await requestAs(team.member.user, "PATCH", url, { deleted: true })).statusCode).toBe(200);
    expect((await readItem(id)).subtasks.map((subtask: { text: string }) => subtask.text)).toEqual(["Edit"]);
    const rows = await client.query("SELECT deleted FROM subtasks WHERE id = $1", [subtasks[0].id]);
    expect(rows.rows).toEqual([{ deleted: true }]);
    await requestAs(team.member.user, "PATCH", url, { deleted: false });
    const item = await readItem(id);
    expect(item.subtasks.map((subtask: { text: string }) => subtask.text)).toEqual(["Draft", "Edit"]);
    expect(item.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["Sub-task restored", "Sub-task removed: Draft"]);
  });

  // Sending the stored value is not a change and writes nothing.
  it("writes nothing for an unchanged value", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const before = await countHistory(id);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}/subtasks/${subtasks[0].id}`, { done: false, text: "Draft" });
    expect(response.statusCode).toBe(200);
    expect(await countHistory(id)).toBe(before);
  });

  // Bad bodies, unknown owners, unknown sub-tasks and other people's work are refused.
  it("refuses bad input with 400, an unknown sub-task with 404 and someone else's work with 403", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    expect((await requestAs(team.member.user, "PATCH", url, { done: "yes" })).json()).toEqual({
      error: "done: Invalid input: expected boolean, received string",
    });
    const unknownOwner = await requestAs(team.member.user, "PATCH", url, { owner: 999999999 });
    expect(unknownOwner.statusCode).toBe(400);
    expect(unknownOwner.json()).toEqual({ error: "owner: No active team member has this id." });
    expect((await requestAs(team.member.user, "PATCH", `/api/items/${id}/subtasks/abc`, { done: true })).statusCode).toBe(400);
    const other = await createTaskWithSubtasks(["Elsewhere"]);
    const wrongItem = await requestAs(team.member.user, "PATCH", `/api/items/${id}/subtasks/${other.subtasks[0].id}`, { done: true });
    expect(wrongItem.statusCode).toBe(404);
    expect(wrongItem.json()).toEqual({ error: "Sub-task not found." });
    expect((await requestAs(otherMember.user, "PATCH", url, { done: true })).statusCode).toBe(403);
  });

  // The change, its history and the notification are saved together or not at all.
  it("saves nothing when a write fails part way", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const before = await countHistory(id);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    await expect(requestAs(team.member.user, "PATCH", url, { owner: otherMember.member }, failNotificationInserts(db))).resolves.toMatchObject({
      statusCode: 500,
    });
    expect((await readItem(id)).subtasks[0].owner).toBeNull();
    expect(await countHistory(id)).toBe(before);
  });
});

describe("PUT /api/items/:id/subtasks/order", () => {
  // The new order is saved and returned, with the artifact's history line.
  it("re-orders the sub-tasks", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft", "Edit", "Publish"]);
    const ids = [subtasks[2].id, subtasks[0].id, subtasks[1].id];
    const response = await requestAs(team.member.user, "PUT", `/api/items/${id}/subtasks/order`, { ids });
    expect(response.statusCode).toBe(200);
    expect(response.json().map((subtask: { text: string }) => subtask.text)).toEqual(["Publish", "Draft", "Edit"]);
    expect((await readItem(id)).history[0].t).toBe("Sub-tasks re-ordered");
  });

  // The list must name every sub-task once, or someone changed them meanwhile.
  it("refuses a list that does not match with 409, bad input with 400 and someone else's work with 403", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft", "Edit"]);
    const url = `/api/items/${id}/subtasks/order`;
    for (const ids of [[subtasks[0].id], [subtasks[0].id, subtasks[0].id], [subtasks[0].id, subtasks[1].id, 999999999]]) {
      const response = await requestAs(team.member.user, "PUT", url, { ids });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: "The sub-tasks have changed. Refresh and try again." });
    }
    expect((await requestAs(team.member.user, "PUT", url, { ids: "1,2" })).statusCode).toBe(400);
    expect((await requestAs(otherMember.user, "PUT", url, { ids: [subtasks[1].id, subtasks[0].id] })).statusCode).toBe(403);
  });
});

describe("POST /api/items with a template", () => {
  // A project from a template gets its milestones dated from the start, the template's work type, and a due date
  // at the last milestone; the template is kept on the item.
  it("adds the template's milestones dated from the start", async () => {
    const item = await createItemAs(team.member.user, { ...projectBody, templateId: "parts_test", start: "2026-12-01" });
    expect(item).toMatchObject({ template: "parts_test", type: "content", due: "2026-12-13", start: "2026-12-01" });
    expect(item.milestones).toMatchObject([
      { name: "Brief", date: "2026-12-01", off: 0, done: false, order: 0 },
      { name: "Draft", date: "2026-12-06", off: 5, order: 1 },
      { name: "Live", date: "2026-12-13", off: 12, order: 2 },
    ]);
  });

  // Without a start the milestones are undated and there is no due date; a given due date and work type are kept.
  it("leaves milestones undated without a start and keeps a given due date", async () => {
    const undated = await createItemAs(team.member.user, { ...projectBody, templateId: "parts_test" });
    expect(undated).toMatchObject({ due: null, template: "parts_test" });
    expect(undated.milestones.map((milestone: { date: string | null }) => milestone.date)).toEqual([null, null, null]);
    const given = await createItemAs(team.member.user, { ...projectBody, templateId: "parts_test", start: "2026-12-01", due: "2027-01-31" });
    expect(given.due).toBe("2027-01-31");
  });

  // An unknown template is refused.
  it("refuses an unknown template with 400", async () => {
    const response = await requestAs(team.member.user, "POST", "/api/items", { ...projectBody, templateId: "nope" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "templateId: No project template has this code." });
  });
});

describe("POST /api/items/:id/milestones", () => {
  // One named milestone, with or without a date, writes the artifact's line.
  it("adds a named milestone", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const item = await readItem(id);
    expect(item.milestones).toMatchObject([{ id: milestoneId, name: "Go-live", date: "2026-12-20", off: null, done: false }]);
    expect(item.history[0].t).toBe("Milestone added: Go-live (2026-12-20)");
    const undated = await requestAs(team.member.user, "POST", `/api/items/${id}/milestones`, { name: "Review" });
    expect(undated.json()).toMatchObject([{ name: "Review", date: null }]);
    expect((await readItem(id)).history[0].t).toBe("Milestone added: Review");
  });

  // Applying a template adds its milestones next to the existing ones and records the template (spec section 7).
  it("applies a template next to the existing milestones", async () => {
    const item = await createItemAs(team.member.user, { ...projectBody, start: "2026-12-01" });
    await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, { name: "Kick-off" });
    const response = await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, { templateId: "parts_test" });
    expect(response.statusCode).toBe(201);
    expect(response.json().map((milestone: { name: string }) => milestone.name)).toEqual(["Brief", "Draft", "Live"]);
    const after = await readItem(item.id);
    expect(after).toMatchObject({ template: "parts_test", type: "content" });
    expect(after.milestones.map((milestone: { name: string }) => milestone.name)).toEqual(["Brief", "Draft", "Live", "Kick-off"]);
    expect(after.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(
      expect.arrayContaining(["Template applied: Parts test", "Work type: — → Content writing"]),
    );
  });

  // Dating from the start uses each milestone's days after start, or 7 days per place for one without them.
  it("dates the undated milestones from the start", async () => {
    const item = await createItemAs(team.member.user, { ...projectBody, templateId: "parts_test" });
    await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, { name: "Wrap-up" });
    await requestAs(team.member.user, "PATCH", `/api/items/${item.id}`, { start: "2026-12-01" });
    const response = await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, { fromStart: true });
    expect(response.statusCode).toBe(201);
    expect(response.json().map((milestone: { name: string; date: string }) => [milestone.name, milestone.date])).toEqual([
      ["Brief", "2026-12-01"],
      ["Draft", "2026-12-06"],
      ["Live", "2026-12-13"],
      ["Wrap-up", "2026-12-22"],
    ]);
    expect((await readItem(item.id)).history[0].t).toBe("Milestone dates set from the start date");
    const again = await requestAs(team.member.user, "POST", `/api/items/${item.id}/milestones`, { fromStart: true });
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "Every milestone already has a date." });
  });

  // Milestones belong to projects with a start to count from.
  it("refuses a task and a project without a start with 409", async () => {
    const task = await createItemAs(team.member.user, taskBody);
    const onTask = await requestAs(team.member.user, "POST", `/api/items/${task.id}/milestones`, { name: "Go-live" });
    expect(onTask.statusCode).toBe(409);
    expect(onTask.json()).toEqual({ error: "Only projects have milestones." });
    const project = await createItemAs(team.member.user, projectBody);
    const noStart = await requestAs(team.member.user, "POST", `/api/items/${project.id}/milestones`, { fromStart: true });
    expect(noStart.statusCode).toBe(409);
    expect(noStart.json()).toEqual({ error: "Set the project start date first." });
  });

  // Bad bodies are refused: exactly one of the three forms, the artifact's toast for a missing name.
  it.each([
    [{}, "Send a name, a templateId or fromStart: true."],
    [{ name: " " }, "name: Name the milestone."],
    [{ name: "Go-live", templateId: "parts_test" }, "Send a name, a templateId or fromStart: true."],
    [{ templateId: "parts_test", date: "2026-12-01" }, "Send a date only with a name."],
    [{ fromStart: false }, "fromStart: Invalid input: expected true"],
    [{ name: "Go-live", date: "2026-02-30" }, "date: Invalid ISO date"],
    [{ templateId: "nope" }, "templateId: No project template has this code."],
  ])("refuses %j with 400", async (payload, error) => {
    const project = await createItemAs(team.member.user, projectBody);
    const response = await requestAs(team.member.user, "POST", `/api/items/${project.id}/milestones`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // The owner rule applies, and an unknown project is not found.
  it("refuses someone else's project with 403 and an unknown item with 404", async () => {
    const project = await createItemAs(team.member.user, { ...projectBody, owner: team.member.member });
    expect((await requestAs(otherMember.user, "POST", `/api/items/${project.id}/milestones`, { name: "x" })).statusCode).toBe(403);
    expect((await requestAs(team.member.user, "POST", "/api/items/999999999/milestones", { name: "x" })).statusCode).toBe(404);
  });
});

describe("PATCH /api/items/:id/milestones/:milestoneId", () => {
  // Ticking, renaming, removing and restoring write the artifact's lines; removal keeps the row.
  it("ticks, renames, removes and restores a milestone", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const url = `/api/items/${id}/milestones/${milestoneId}`;
    const done = await requestAs(team.member.user, "PATCH", url, { done: true, name: "Launch" });
    expect(done.statusCode).toBe(200);
    expect(done.json()).toMatchObject({ name: "Launch", done: true });
    expect(done.json().doneAt).not.toBeNull();
    await requestAs(team.member.user, "PATCH", url, { deleted: true });
    expect((await readItem(id)).milestones).toEqual([]);
    await requestAs(team.member.user, "PATCH", url, { deleted: false });
    const item = await readItem(id);
    expect(item.milestones).toHaveLength(1);
    expect(item.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["Milestone restored", "Milestone removed: Launch"]);
    expect(item.history.slice(2, 4).map((line: { t: string }) => line.t)).toEqual(
      expect.arrayContaining(["Milestone done: Launch", "Milestone: Go-live → Launch"]),
    );
  });

  // Anyone under the owner rule may date an undated milestone; a set date moves only with `dates` (F19).
  it("lets a member date an undated milestone and refuses moving or clearing a set one with 409", async () => {
    const { id, milestoneId } = await createProjectWithMilestone({ name: "Go-live" });
    const url = `/api/items/${id}/milestones/${milestoneId}`;
    const dated = await requestAs(team.member.user, "PATCH", url, { date: "2026-12-20" });
    expect(dated.json()).toMatchObject({ date: "2026-12-20" });
    expect((await readItem(id)).history[0].t).toBe("Milestone Go-live: — → 2026-12-20");
    for (const date of ["2026-12-27", null]) {
      const response = await requestAs(team.member.user, "PATCH", url, { date });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: "Milestone dates move by request. Open the project and request a new date." });
    }
  });

  // With `dates` a set milestone date moves directly.
  it("lets ops move a set milestone date", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}/milestones/${milestoneId}`, { date: "2026-12-27" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ date: "2026-12-27" });
    expect((await readItem(id)).history[0].t).toBe("Milestone Go-live: 2026-12-20 → 2026-12-27");
  });

  // Bad input, unknown milestones and other people's projects are refused.
  it("refuses bad input with 400, an unknown milestone with 404 and someone else's project with 403", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const url = `/api/items/${id}/milestones/${milestoneId}`;
    expect((await requestAs(team.member.user, "PATCH", url, { name: "" })).json()).toEqual({ error: "name: Name the milestone." });
    expect((await requestAs(team.member.user, "PATCH", url, { off: 3 })).json()).toEqual({ error: 'Unrecognized key: "off"' });
    expect((await requestAs(team.member.user, "PATCH", `/api/items/${id}/milestones/0`, { done: true })).statusCode).toBe(400);
    const unknown = await requestAs(team.member.user, "PATCH", `/api/items/${id}/milestones/999999999`, { done: true });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Milestone not found." });
    expect((await requestAs(otherMember.user, "PATCH", url, { done: true })).statusCode).toBe(403);
  });
});

describe("POST /api/items/:id/date-change for a milestone", () => {
  // With `dates` the milestone moves at once, with a due history line labelled by the milestone, and the owner is told.
  it("moves a milestone date with dates", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const body = { field: "milestone", milestoneId, to: "2026-12-27", reason: "Printer delay" };
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-change`, body);
    expect(response.statusCode).toBe(200);
    const item = response.json().item;
    expect(response.json().applied).toBe(true);
    expect(item.milestones[0].date).toBe("2026-12-27");
    expect(item.dueHist).toMatchObject([{ field: "Milestone date (Go-live)", from: "2026-12-20", to: "2026-12-27", reason: "Printer delay" }]);
    expect(item.history[0].t).toBe("Milestone date (Go-live) moved 2026-12-20 → 2026-12-27: Printer delay");
    expect(await readNotificationsToTeam(id)).toEqual([
      {
        to_member: team.member.member,
        from_member: team.ops.member,
        kind: "assigned",
        text: "moved the milestone date (Go-live) of Launch the site to 2026-12-27: Printer delay",
      },
    ]);
  });

  // Without `dates` a request is stored as "ms:<id>"; an approver's approval moves the milestone.
  it("stores a request and moves the milestone when it is approved", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const body = { field: "milestone", milestoneId, to: "2026-12-27", reason: "Printer delay" };
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, body);
    expect(response.json().applied).toBe(false);
    expect(response.json().item.dueReq).toMatchObject({ field: `ms:${milestoneId}`, label: "Milestone date (Go-live)", from: "2026-12-20" });
    expect(response.json().item.history[0].t).toBe("Milestone date (Go-live) change requested: 2026-12-20 → 2026-12-27: Printer delay");
    expect(response.json().item.milestones[0].date).toBe("2026-12-20");
    const approved = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/approve`, {});
    expect(approved.statusCode).toBe(200);
    expect(approved.json()).toMatchObject({ dueReq: null, milestones: [{ id: milestoneId, date: "2026-12-27" }] });
    expect(approved.json().dueHist).toMatchObject([{ field: "Milestone date (Go-live)", by: team.member.member, approvedBy: team.ops.member }]);
  });

  // An undated milestone has nothing to move; an unknown or other item's milestone is not found.
  it("refuses an undated milestone with 409 and an unknown one with 404", async () => {
    const { id, milestoneId } = await createProjectWithMilestone({ name: "Go-live" });
    const undated = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, {
      field: "milestone",
      milestoneId,
      to: "2026-12-27",
      reason: "x",
    });
    expect(undated.statusCode).toBe(409);
    const other = await createProjectWithMilestone();
    const elsewhere = await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, {
      field: "milestone",
      milestoneId: other.milestoneId,
      to: "2026-12-27",
      reason: "x",
    });
    expect(elsewhere.statusCode).toBe(404);
    expect(elsewhere.json()).toEqual({ error: "Milestone not found." });
  });
});

describe("PATCH /api/items/:id content (F33)", () => {
  // The content fields save with history lines in the artifact's words.
  it("sets the content fields with history", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const changes = { contentType: "blog", channel: "li", publishDate: "2026-12-22", cstage: "inprogress" };
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${item.id}`, changes);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject(changes);
    expect(response.json().history.slice(0, 4).map((line: { t: string }) => line.t)).toEqual(
      expect.arrayContaining([
        "Content type: — → Blog",
        "Channel: — → LinkedIn",
        "Publish date: — → 2026-12-22",
        "Content stage: — → In progress",
      ]),
    );
  });

  // Published needs a published link, for everyone.
  it("refuses Published without a published link with 400", async () => {
    const item = await createItemAs(team.ops.user, { ...taskBody, contentType: "blog" });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${item.id}`, { cstage: "published" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "Add the published link first, then mark it Published." });
  });

  // A member may publish only approved content; marking Published fills "published on" with today.
  it("lets a member publish approved content and fills published on", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog" });
    const url = `/api/items/${item.id}`;
    const early = await requestAs(team.member.user, "PATCH", url, { cstage: "published", publishedUrl: "https://example.com/post" });
    expect(early.statusCode).toBe(403);
    expect(early.json()).toEqual({ error: "Content can be marked Published only after Priyanka or Amit approves it." });
    expect((await requestAs(team.ops.user, "PATCH", url, { cstage: "approved" })).statusCode).toBe(200);
    const published = await requestAs(team.member.user, "PATCH", url, { cstage: "published", publishedUrl: "https://example.com/post" });
    expect(published.statusCode).toBe(200);
    expect(published.json()).toMatchObject({ cstage: "published", publishedUrl: "https://example.com/post", publishedOn: todayInIndia() });
  });

  // A published-on date sent with the change is kept.
  it("keeps a given published on date", async () => {
    const item = await createItemAs(team.ops.user, { ...taskBody, contentType: "blog" });
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${item.id}`, {
      cstage: "published",
      publishedUrl: "https://example.com/post",
      publishedOn: "2026-12-01",
    });
    expect(response.json()).toMatchObject({ cstage: "published", publishedOn: "2026-12-01" });
  });

  // Without `approve` a member cannot approve content or move approved content back; ops can.
  it("refuses a member approving or moving approved content back with 403", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog" });
    const url = `/api/items/${item.id}`;
    const approve = await requestAs(team.member.user, "PATCH", url, { cstage: "approved" });
    expect(approve.statusCode).toBe(403);
    expect(approve.json()).toEqual({
      error: "Only Priyanka or Amit can approve content. Set it to Submitted and it goes to them for review.",
    });
    await requestAs(team.ops.user, "PATCH", url, { cstage: "approved" });
    const back = await requestAs(team.member.user, "PATCH", url, { cstage: "inprogress" });
    expect(back.statusCode).toBe(403);
    expect(back.json()).toEqual({ error: "Approved content can only move to Published. Ask Priyanka or Amit to reopen it." });
    expect((await requestAs(team.ops.user, "PATCH", url, { cstage: "revise" })).statusCode).toBe(200);
  });

  // A set publish date moves only with `dates`; a member sets a first one freely.
  it("refuses a member moving or clearing a set publish date with 409 and lets ops move it", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog", publishDate: "2026-12-22" });
    const url = `/api/items/${item.id}`;
    for (const publishDate of ["2026-12-29", null]) {
      const response = await requestAs(team.member.user, "PATCH", url, { publishDate });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ error: "Publish dates move by request. Open the card and request a new date." });
    }
    const moved = await requestAs(team.ops.user, "PATCH", url, { publishDate: "2026-12-29" });
    expect(moved.json()).toMatchObject({ publishDate: "2026-12-29" });
  });

  // Links run no script and codes come from their lists.
  it.each([
    [{ publishedUrl: "javascript:alert(1)" }, "publishedUrl: Enter a link that starts with http:// or https://."],
    [{ publishedUrl: "" }, "publishedUrl: Enter a link that starts with http:// or https://."],
    [{ channel: "nope" }, "channel: This code is not in the channels list."],
    [{ cstage: "live" }, 'cstage: Invalid option: expected one of "planned"|"inprogress"|"submitted"|"revise"|"approved"|"published"'],
  ])("refuses %j with 400", async (changes, error) => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${item.id}`, changes);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });
});

describe("sub-task and milestone routes and account states", () => {
  // Unlinked and removed members are refused on every new route, even with a valid login.
  it.each([
    ["POST", "/api/items/1/subtasks"],
    ["PATCH", "/api/items/1/subtasks/1"],
    ["PUT", "/api/items/1/subtasks/order"],
    ["POST", "/api/items/1/milestones"],
    ["PATCH", "/api/items/1/milestones/1"],
  ] as const)("refuses unlinked and inactive accounts on %s %s", async (method, url) => {
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@parts.test') RETURNING id");
    const inactive = await addPerson("Partsgone", "admin", false);
    const asUnlinked = await requestAs(Number(unlinked.rows[0].id), method, url, {});
    expect(asUnlinked.statusCode).toBe(403);
    expect(asUnlinked.json()).toEqual({ error: "No team member is linked to this email." });
    const asInactive = await requestAs(inactive.user, method, url, {});
    expect(asInactive.statusCode).toBe(403);
    expect(asInactive.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});

describe("review fixes for slice 2c", () => {
  // Two sub-tasks cannot share an artifact id, so a re-run import cannot copy one twice (spec 4.1, Q22).
  it("refuses two sub-tasks with the same legacy id", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member });
    const insert = "INSERT INTO subtasks (legacy_id, item_id, text, sort_order) VALUES ('parts_legacy', $1, 'Draft', 1)";
    await client.query(insert, [item.id]);
    await expect(client.query(insert, [item.id])).rejects.toThrow(/subtasks_legacy_id_key/);
  });

  // Two milestones cannot share an artifact id either.
  it("refuses two milestones with the same legacy id", async () => {
    const item = await createItemAs(team.member.user, { ...projectBody, owner: team.member.member });
    const insert = "INSERT INTO milestones (legacy_id, item_id, name, sort_order) VALUES ('parts_legacy', $1, 'Go-live', 1)";
    await client.query(insert, [item.id]);
    await expect(client.query(insert, [item.id])).rejects.toThrow(/milestones_legacy_id_key/);
  });

  // A removed milestone's date cannot be moved, requested or approved; its date stays as it was.
  it("answers 404 for the date of a removed milestone", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const body = { field: "milestone", milestoneId, to: "2026-12-27", reason: "Printer delay" };
    expect((await requestAs(team.member.user, "POST", `/api/items/${id}/date-change`, body)).statusCode).toBe(200);
    await requestAs(team.member.user, "PATCH", `/api/items/${id}/milestones/${milestoneId}`, { deleted: true });
    for (const userId of [team.member.user, team.ops.user]) {
      const change = await requestAs(userId, "POST", `/api/items/${id}/date-change`, body);
      expect(change.statusCode).toBe(404);
      expect(change.json()).toEqual({ error: "Milestone not found." });
    }
    const approve = await requestAs(team.ops.user, "POST", `/api/items/${id}/date-request/approve`, {});
    expect(approve.statusCode).toBe(404);
    expect(approve.json()).toEqual({ error: "Milestone not found." });
    const rows = await client.query("SELECT date::text AS date FROM milestones WHERE id = $1", [milestoneId]);
    expect(rows.rows).toEqual([{ date: "2026-12-20" }]);
  });

  // A removed sub-task accepts only a restore; any other change is not found and saves nothing.
  it("answers 404 for changes to a removed sub-task other than restoring it", async () => {
    const { id, subtasks } = await createTaskWithSubtasks(["Draft"]);
    const url = `/api/items/${id}/subtasks/${subtasks[0].id}`;
    await requestAs(team.member.user, "PATCH", url, { deleted: true });
    for (const changes of [{ done: true }, { deleted: true }, { deleted: false, text: "Edit" }]) {
      const response = await requestAs(team.member.user, "PATCH", url, changes);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "Sub-task not found." });
    }
    const restored = await requestAs(team.member.user, "PATCH", url, { deleted: false });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ text: "Draft", done: false });
  });

  // A removed milestone accepts only a restore; any other change is not found and saves nothing.
  it("answers 404 for changes to a removed milestone other than restoring it", async () => {
    const { id, milestoneId } = await createProjectWithMilestone();
    const url = `/api/items/${id}/milestones/${milestoneId}`;
    await requestAs(team.member.user, "PATCH", url, { deleted: true });
    for (const changes of [{ done: true }, { deleted: true }, { deleted: false, name: "Launch" }]) {
      const response = await requestAs(team.ops.user, "PATCH", url, changes);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "Milestone not found." });
    }
    const restored = await requestAs(team.member.user, "PATCH", url, { deleted: false });
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ name: "Go-live", done: false });
  });

  // Published content keeps its link for everyone; a member may still correct the link after approval.
  it("refuses clearing the published link of published content with 400 and lets a member change it", async () => {
    const item = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "blog" });
    const url = `/api/items/${item.id}`;
    await requestAs(team.ops.user, "PATCH", url, { cstage: "published", publishedUrl: "https://example.com/post" });
    for (const userId of [team.member.user, team.ops.user]) {
      const response = await requestAs(userId, "PATCH", url, { publishedUrl: null });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "Published content needs its published link. Change the link instead of clearing it." });
    }
    const corrected = await requestAs(team.member.user, "PATCH", url, { publishedUrl: "https://example.com/final" });
    expect(corrected.statusCode).toBe(200);
    expect(corrected.json()).toMatchObject({ cstage: "published", publishedUrl: "https://example.com/final" });
  });

  // One add takes at most 100 sub-tasks and one reorder at most 500 ids.
  it("refuses more than 100 new sub-tasks or 500 reorder ids with 400", async () => {
    const { id } = await createTaskWithSubtasks(["Draft"]);
    const tooMany = await requestAs(team.member.user, "POST", `/api/items/${id}/subtasks`, { texts: Array(101).fill("Step") });
    expect(tooMany.statusCode).toBe(400);
    expect(tooMany.json()).toEqual({ error: "texts: Add at most 100 sub-tasks at a time." });
    const ids = Array.from({ length: 501 }, (_, position) => position + 1);
    const longOrder = await requestAs(team.member.user, "PUT", `/api/items/${id}/subtasks/order`, { ids });
    expect(longOrder.statusCode).toBe(400);
    expect(longOrder.json()).toEqual({ error: "ids: An item can be reordered with at most 500 sub-tasks." });
  });
});
