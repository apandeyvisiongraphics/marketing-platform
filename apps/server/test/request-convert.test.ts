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

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMemberId = 0;

// A full request as the "+ New request" modal sends it, assigned to the member in beforeEach.
const requestBody = {
  title: "Trade show social posts",
  reqType: "social",
  brand: "vg",
  requester: "Ravi (sales)",
  account: "Acme Corp",
  neededBy: "2026-12-30",
  priority: "high",
  purpose: "Get visits to our stand",
  details: "Three posts in the week before",
};

// The fields the "Convert to work" modal always sends for a one-off task.
const taskConvertBody = { kind: "task", goalId: "_adhoc", actType: "c_post" };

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
// as if the database broke at the last step of a convert.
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
async function addPerson(name: string, role: string) {
  const email = `${name.toLowerCase()}@convert.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the given database (the test database by default).
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object, database = db) {
  return buildApp({ db: database, devAuth: true, storage: testStorage }).inject({
    method,
    url,
    payload,
    headers: { "x-dev-user-id": String(userId) },
  });
}

// Adds a request as the admin, assigned to the member unless the body says otherwise, and returns its id.
async function createRequest(body: object = {}): Promise<number> {
  const response = await requestAs(team.admin.user, "POST", "/api/requests", { ...requestBody, assignee: team.member.member, ...body });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Converts a request as the given login with the given body.
function convertAs(userId: number, requestId: number | string, body: object, database = db) {
  return requestAs(userId, "POST", `/api/requests/${requestId}/convert`, body, database);
}

// Adds a goal straight to the database and returns its id.
async function addGoal(title: string): Promise<number> {
  const result = await client.query("INSERT INTO goals (title, sort_order) VALUES ($1, 0) RETURNING id", [title]);
  return Number(result.rows[0].id);
}

// Takes one permission away from members, as an admin would in Team & permissions.
async function denyMembers(permission: string) {
  await client.query(`UPDATE app_settings SET value = jsonb_set(value, ARRAY[$1, 'member'], '0') WHERE key = 'perms'`, [permission]);
}

// Counts the items made from a request.
async function countItemsOfRequest(requestId: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM items WHERE request_id = $1", [requestId]);
  return result.rows[0].total;
}

// Reads the history rows written about a request, oldest first.
async function readRequestHistory(requestId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'requests' AND record_id = $1 ORDER BY id`,
    [requestId],
  );
  return result.rows;
}

// The notifications about an item sent to this test's team, ignoring the other people in the local database.
async function readItemNotificationsToTeam(itemId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMemberId];
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'items' AND ref_id = $1 ORDER BY id",
    [itemId],
  );
  return result.rows.filter((row) => teamIds.includes(row.to_member));
}

// Opens the test transaction and adds the default permissions, the list values and template used here and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  await client.query(
    "INSERT INTO app_settings (key, value) VALUES ('perms', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
    [JSON.stringify(defaultAppSettings.perms)],
  );
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('requestTypes', 'video', 'New video'),
       ('requestTypes', 'social', 'Social media post'), ('brands', 'vg', 'Vision Graphics'), ('activityTypes', 'c_post', 'Post'),
       ('contentTypes', 'social_post', 'Social post'), ('workTypes', 'video', 'Video production'),
       ('workTypes', 'social', 'Social media'), ('workTypes', 'content', 'Content writing')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  await client.query(
    `INSERT INTO project_templates (code, name, kind, work_type, sort_order) VALUES ('convert_test', 'Convert test', 'project', 'content', 99)`,
  );
  await client.query(
    `INSERT INTO project_template_milestones (template_code, position, name, days_after_start)
     VALUES ('convert_test', 0, 'Script', 0), ('convert_test', 1, 'Shoot', 5), ('convert_test', 2, 'Live', 12)`,
  );
  team.admin = await addPerson("Convertadmin", "admin");
  team.ops = await addPerson("Convertops", "ops");
  team.member = await addPerson("Convertmember", "member");
  otherMemberId = (await addPerson("Convertother", "member")).member;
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

describe("POST /api/requests/:id/convert", () => {
  // A one-off task: title, brand and priority from the request, the work type mapped from the request type, the
  // description built from it, linked back to it; the request moves to In work with the goal and the new assignee.
  it("converts a request into a one-off task linked to it", async () => {
    const requestId = await createRequest({ assignee: otherMemberId });
    await requestAs(team.admin.user, "PATCH", `/api/requests/${requestId}`, { brief: "Bold colours" });
    const body = { ...taskConvertBody, owner: team.member.member, due: "2026-12-28", contentType: "social_post", qty: 3 };
    const response = await convertAs(team.ops.user, requestId, body);
    expect(response.statusCode).toBe(200);
    const { item, request } = response.json();
    expect(item).toMatchObject({
      kind: "task",
      title: "Trade show social posts",
      brand: "vg",
      priority: "high",
      type: "social",
      owner: team.member.member,
      goalId: "_adhoc",
      due: "2026-12-28",
      contentType: "social_post",
      actType: "c_post",
      qty: 3,
      status: "todo",
      source: "pipeline",
      requestId,
      desc: "Get visits to our stand\n\nThree posts in the week before\n\nBrief:\nBold colours\n\nRequested by Ravi (sales) for Acme Corp",
    });
    expect(item.history).toEqual([expect.objectContaining({ action: "created", by: team.ops.member })]);
    expect(request).toMatchObject({ id: requestId, stage: "converted", convertedTo: item.id, goalId: "_adhoc", assignee: team.member.member });
    expect(request.updatedBy).toBe(team.ops.member);
    expect((await readRequestHistory(requestId)).at(-1)).toEqual({
      by: team.ops.member,
      action: "converted",
      field: "convertedTo",
      old_value: null,
      new_value: item.id,
    });
    const detail = (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
    expect(detail.history[0]).toMatchObject({ action: "converted", t: "Converted to work" });
    expect(await readItemNotificationsToTeam(item.id)).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "assigned", text: "assigned you (from a pipeline request): Trade show social posts" },
    ]);
  });

  // A project from a template gets the template's milestones dated from the start and, with no due date sent, the
  // due date of its last milestone; the work type still comes from the request type, not the template.
  it("converts a request into a project with the template's milestones", async () => {
    const requestId = await createRequest({ reqType: "video" });
    const body = { kind: "project", goalId: "_adhoc", actType: "c_post", templateId: "convert_test", start: "2026-12-10" };
    const response = await convertAs(team.ops.user, requestId, body);
    expect(response.statusCode).toBe(200);
    const { item } = response.json();
    expect(item).toMatchObject({ kind: "project", type: "video", start: "2026-12-10", due: "2026-12-22", template: "convert_test" });
    expect(item.milestones.map((milestone: { name: string; date: string }) => [milestone.name, milestone.date])).toEqual([
      ["Script", "2026-12-10"],
      ["Shoot", "2026-12-15"],
      ["Live", "2026-12-22"],
    ]);
  });

  // Only the parts that are set make the description; a request with no type gives no work type. Without an owner the
  // work has none, the request keeps its assignee, and no one is told.
  it("builds the description from the set parts and keeps the assignee without an owner", async () => {
    const requestId = await createRequest({ reqType: null, account: null, purpose: "", details: "" });
    const response = await convertAs(team.ops.user, requestId, taskConvertBody);
    expect(response.statusCode).toBe(200);
    const { item, request } = response.json();
    expect(item).toMatchObject({ desc: "Requested by Ravi (sales)", type: null, owner: null });
    expect(request.assignee).toBe(team.member.member);
    expect(await readItemNotificationsToTeam(item.id)).toEqual([]);
  });

  // The request's links and files that are not removed are copied to the work as new rows; a copied file shares the
  // stored file, and the request keeps its own rows.
  it("copies the request's links and files to the work", async () => {
    const requestId = await createRequest();
    await client.query(
      `INSERT INTO attachments (record_type, record_id, kind, url, label, name, storage_key, size_bytes, content_type, deleted, created_by)
       VALUES ('requests', $1, 'link', 'https://example.com/brief', 'Brief', NULL, NULL, NULL, NULL, false, $2),
         ('requests', $1, 'file', NULL, NULL, 'logo.png', 'convert-test-key', 12, 'image/png', false, $2),
         ('requests', $1, 'link', 'https://example.com/old', 'Old', NULL, NULL, NULL, NULL, true, $2)`,
      [requestId, team.admin.member],
    );
    const response = await convertAs(team.member.user, requestId, taskConvertBody);
    expect(response.statusCode).toBe(200);
    const { item, request } = response.json();
    expect(item.attachments.map((attachment: { kind: string; label: string; name: string }) => [attachment.kind, attachment.label, attachment.name])).toEqual([
      ["link", "Brief", null],
      ["file", null, "logo.png"],
    ]);
    expect(item.attachmentCount).toBe(2);
    expect(request.attachmentCount).toBe(2);
    const keys = await client.query("SELECT record_type FROM attachments WHERE storage_key = 'convert-test-key' ORDER BY id");
    expect(keys.rows.map((row) => row.record_type)).toEqual(["requests", "items"]);
  });

  // A member with `pipeline` may convert for themselves; the caller is not told about their own work.
  it("lets a member convert a request for themselves", async () => {
    const requestId = await createRequest();
    const response = await convertAs(team.member.user, requestId, { ...taskConvertBody, owner: team.member.member });
    expect(response.statusCode).toBe(200);
    expect(await readItemNotificationsToTeam(response.json().item.id)).toEqual([]);
  });

  // A request already in work is refused, and no second item is made.
  it("answers 409 when the request is already in work", async () => {
    const requestId = await createRequest();
    expect((await convertAs(team.ops.user, requestId, taskConvertBody)).statusCode).toBe(200);
    const again = await convertAs(team.ops.user, requestId, taskConvertBody);
    expect(again.statusCode).toBe(409);
    expect(again.json()).toEqual({ error: "This request is already in work." });
    expect(await countItemsOfRequest(requestId)).toBe(1);
  });

  // Without `pipeline` the convert is refused with the artifact's toast and nothing is made.
  it("refuses a caller without pipeline with 403", async () => {
    await denyMembers("pipeline");
    const requestId = await createRequest();
    const response = await convertAs(team.member.user, requestId, { ...taskConvertBody, owner: team.member.member });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your role cannot change pipeline requests. Ask Priyanka or Amit." });
    expect(await countItemsOfRequest(requestId)).toBe(0);
  });

  // An owner other than the caller needs `reassign`, with the item message; nothing is made.
  it("refuses an owner other than the caller without reassign with 403", async () => {
    const requestId = await createRequest();
    const response = await convertAs(team.member.user, requestId, { ...taskConvertBody, owner: otherMemberId });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can assign or reassign work." });
    expect(await countItemsOfRequest(requestId)).toBe(0);
  });

  // The activity type and the goal are required with the messages of POST /api/items; unknown fields and codes are refused.
  it("answers 400 for a missing activity type or goal, an unknown field and an unknown code", async () => {
    const requestId = await createRequest();
    const noActType = await convertAs(team.ops.user, requestId, { kind: "task", goalId: "_adhoc" });
    expect(noActType.statusCode).toBe(400);
    expect(noActType.json()).toEqual({ error: "actType: Pick an activity type. It is what the Output dashboard counts." });
    const noGoal = await convertAs(team.ops.user, requestId, { kind: "task", actType: "c_post" });
    expect(noGoal.json()).toEqual({ error: "goalId: Pick a goal, or Ad hoc / business as usual." });
    const routine = await convertAs(team.ops.user, requestId, { ...taskConvertBody, kind: "routine" });
    expect(routine.statusCode).toBe(400);
    const unknownField = await convertAs(team.ops.user, requestId, { ...taskConvertBody, title: "Other title" });
    expect(unknownField.statusCode).toBe(400);
    const unknownCode = await convertAs(team.ops.user, requestId, { ...taskConvertBody, actType: "nope" });
    expect(unknownCode.json()).toEqual({ error: "actType: This code is not in the activityTypes list." });
    const templateOnTask = await convertAs(team.ops.user, requestId, { ...taskConvertBody, templateId: "convert_test" });
    expect(templateOnTask.json()).toEqual({ error: "templateId: Only projects use a template." });
    expect(await countItemsOfRequest(requestId)).toBe(0);
  });

  // A real goal goes to both the work and the request (slice 6 brief, decision 4).
  it("converts a request with a goal", async () => {
    const goalId = await addGoal("Grow trade show leads");
    const requestId = await createRequest();
    const response = await convertAs(team.ops.user, requestId, { ...taskConvertBody, goalId });
    expect(response.statusCode).toBe(200);
    expect(response.json().item.goalId).toBe(goalId);
    expect(response.json().request.goalId).toBe(goalId);
    const stored = await client.query("SELECT is_ad_hoc, goal_id FROM requests WHERE id = $1", [requestId]);
    expect(stored.rows[0]).toEqual({ is_ad_hoc: false, goal_id: goalId });
  });

  // An unknown or deleted goal is refused and nothing is made.
  it("answers 400 for an unknown or deleted goal", async () => {
    const deletedGoal = await addGoal("Old goal");
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [deletedGoal]);
    const requestId = await createRequest();
    for (const goalId of [deletedGoal, 2147483000]) {
      const response = await convertAs(team.ops.user, requestId, { ...taskConvertBody, goalId });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "goalId: No goal has this id." });
    }
    expect(await countItemsOfRequest(requestId)).toBe(0);
  });

  // A title longer than a card allows is refused with a message instead of a database error.
  it("answers 400 when the request title is too long for a card", async () => {
    const requestId = await createRequest({ title: "t".repeat(250) });
    const response = await convertAs(team.ops.user, requestId, taskConvertBody);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "title: A card title has at most 200 characters. Shorten the request title first." });
    expect(await countItemsOfRequest(requestId)).toBe(0);
  });

  // A description built longer than a card allows (20,000 characters) is refused with a message and nothing is made.
  it("answers 400 when the built description is too long for a card", async () => {
    const requestId = await createRequest({ purpose: "p".repeat(15000), details: "d".repeat(15000) });
    const response = await convertAs(team.ops.user, requestId, taskConvertBody);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: "desc: Purpose, details and brief together are too long for one card (20,000 characters). Shorten them first.",
    });
    expect(await countItemsOfRequest(requestId)).toBe(0);
    expect((await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json().stage).toBe("new");
  });

  // Unknown and deleted requests answer 404; ids that are not positive 32-bit whole numbers answer 400.
  it("answers 404 for an unknown or deleted request and 400 for a bad id", async () => {
    const unknown = await convertAs(team.ops.user, 999999999, taskConvertBody);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Request not found." });
    const requestId = await createRequest();
    await requestAs(team.admin.user, "DELETE", `/api/requests/${requestId}`);
    expect((await convertAs(team.ops.user, requestId, taskConvertBody)).statusCode).toBe(404);
    for (const badId of ["abc", "0", "99999999999"]) {
      const response = await convertAs(team.ops.user, badId, taskConvertBody);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The request id must be a whole number." });
    }
  });

  // A convert that fails at the last step saves nothing: no item, no copied rows, the request unchanged, no history.
  it("saves nothing when the convert fails part way", async () => {
    const requestId = await createRequest();
    await client.query(
      `INSERT INTO attachments (record_type, record_id, kind, url, created_by) VALUES ('requests', $1, 'link', 'https://example.com', $2)`,
      [requestId, team.admin.member],
    );
    const historyBefore = await readRequestHistory(requestId);
    const body = { ...taskConvertBody, owner: team.member.member };
    const response = await convertAs(team.ops.user, requestId, body, failNotificationInserts(db));
    expect(response.statusCode).toBe(500);
    expect(await countItemsOfRequest(requestId)).toBe(0);
    const copied = await client.query("SELECT count(*)::int AS total FROM attachments WHERE record_type = 'items' AND url = 'https://example.com'");
    expect(copied.rows[0].total).toBe(0);
    const request = (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
    expect(request).toMatchObject({ stage: "new", convertedTo: null, goalId: null, assignee: team.member.member });
    expect(await readRequestHistory(requestId)).toEqual(historyBefore);
  });
});

describe("work made from a request becoming Done", () => {
  // Converts a new request into the member's own task as the ops person; returns the request and item ids.
  async function createConvertedWork() {
    const requestId = await createRequest();
    const response = await convertAs(team.ops.user, requestId, { ...taskConvertBody, owner: team.member.member });
    return { requestId, itemId: response.json().item.id as number };
  }

  // Reads a request as the API returns it.
  async function readRequest(requestId: number) {
    return (await requestAs(team.admin.user, "GET", `/api/requests/${requestId}`)).json();
  }

  // An approver's status move to Done (legacy moveField then afterDone) delivers the request, by the caller.
  it("moves the request to Delivered when PATCH sets the status to done", async () => {
    const { requestId, itemId } = await createConvertedWork();
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${itemId}`, { status: "done" });
    expect(response.statusCode).toBe(200);
    const today = (await client.query("SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date::text AS day")).rows[0].day;
    expect(await readRequest(requestId)).toMatchObject({ stage: "done", completedOn: today, updatedBy: team.ops.member });
    expect((await readRequestHistory(requestId)).at(-1)).toEqual({
      by: team.ops.member,
      action: "delivered",
      field: "stage",
      old_value: "converted",
      new_value: "done",
    });
  });

  // A member's close is sent to review instead, so the request stays In work.
  it("leaves the request In work when a member's close goes to review", async () => {
    const { requestId, itemId } = await createConvertedWork();
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${itemId}`, { status: "done" });
    expect(response.json().status).toBe("review");
    expect((await readRequest(requestId)).stage).toBe("converted");
  });

  // Bulk "Mark done" delivers the request of each item made from one, in the bulk edit's transaction.
  it("moves the request to Delivered when a bulk edit sets the status to done", async () => {
    const first = await createConvertedWork();
    const second = await createConvertedWork();
    const response = await requestAs(team.ops.user, "POST", "/api/items/bulk", { ids: [first.itemId, second.itemId], changes: { status: "done" } });
    expect(response.statusCode).toBe(200);
    for (const { requestId } of [first, second]) {
      expect(await readRequest(requestId)).toMatchObject({ stage: "done", updatedBy: team.ops.member });
      expect((await readRequestHistory(requestId)).at(-1)).toMatchObject({ by: team.ops.member, action: "delivered" });
    }
  });
});
