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

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// The refusal of an undo when someone wrote in between (spec Q44).
const changedSinceUndo = { error: "This was changed by someone else after your change, so it cannot be undone." };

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
  const email = `${name.toLowerCase()}@undo.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates the member's own task, with a content type, and returns its id.
async function createOwnTask(): Promise<number> {
  const response = await requestAs(team.member.user, "POST", "/api/items", {
    kind: "task", title: "Write the case study", goalId: "_adhoc", actType: "u_case", owner: team.member.member,
    contentType: "undoblog",
  });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Changes an item as the given login and expects it to be saved.
async function patchAs(userId: number, id: number, changes: object) {
  const response = await requestAs(userId, "PATCH", `/api/items/${id}`, changes);
  expect(response.statusCode).toBe(200);
  return response.json();
}

// Reads the item as the API returns it.
async function readItem(id: number) {
  return (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json();
}

// Inside the test transaction now() never moves, so every write gets the same updated_at. This moves the
// last change one second back, as if the next write came later, and returns the updatedAt the API now shows
// for it: what the web app keeps from the answer to the change it may undo.
async function moveLastChangeBack(id: number): Promise<string> {
  await client.query("UPDATE items SET updated_at = updated_at - interval '1 second' WHERE id = $1", [id]);
  return (await readItem(id)).updatedAt;
}

// Turns one permission of a role on or off, as an admin would in Team & permissions.
async function setPermission(permission: string, role: "ops" | "member", allowed: boolean) {
  await client.query(`UPDATE app_settings SET value = jsonb_set(value, ARRAY[$1, $2], $3::jsonb) WHERE key = 'perms'`, [
    permission,
    role,
    allowed ? "1" : "0",
  ]);
}

// Counts the notifications written about an item.
async function countNotifications(id: number): Promise<number> {
  const result = await client.query("SELECT count(*)::int AS total FROM notifications WHERE ref_type = 'items' AND ref_id = $1", [id]);
  return result.rows[0].total;
}

// Has the member submit their task for review and ops approve it; returns the approved item.
async function createApprovedTask() {
  const id = await createOwnTask();
  expect((await requestAs(team.member.user, "POST", `/api/items/${id}/submit-review`, {})).statusCode).toBe(200);
  const approved = await requestAs(team.ops.user, "POST", `/api/items/${id}/approve`, {});
  expect(approved.statusCode).toBe(200);
  return approved.json();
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
    `INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'u_case', 'Case study'), ('contentTypes', 'undoblog', 'Blog')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Undoadmin", "admin");
  team.ops = await addPerson("Undoops", "ops");
  team.member = await addPerson("Undomember", "member");
  otherMember = await addPerson("Undoother", "member");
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

// The undoable item changes of the drawer and the ⋯ menu (brief decision 15): who makes the change,
// the change, the undo that writes the old value back, and the history line of the undo.
const undoCases = [
  { name: "Status", by: "member", change: { status: "doing" }, undo: { status: "todo" }, line: "Status undone" },
  { name: "Content stage", by: "member", change: { cstage: "inprogress" }, undo: { cstage: null }, line: "Content stage undone" },
  { name: "Archive", by: "ops", change: { archived: true }, undo: { archived: false }, line: "Archive undone" },
  { name: "Restore from archive", by: "ops", change: { archived: false }, undo: { archived: true }, line: "Archive undone" },
] as const;

// One valid value for each item field an undo may not send (decision of 2026-12-08: only status,
// content stage and archive).
const fieldsAnUndoMayNotSend = {
  title: "Renamed", owner: 1, helpers: [], priority: "high", type: "undotype", brand: "undobrand", goalId: "_adhoc",
  initId: "undoinit", cadence: "weekly", when: "Monday", active: true, start: "2026-12-01", due: "2026-12-31",
  estHours: 2, desc: "Notes", deliverables: "One post", contentType: "undoblog", channel: "undochannel",
  publishDate: "2026-12-20", publishedUrl: "https://example.com/post", publishedOn: "2026-12-20", actType: "u_case",
  qty: 2, blockNote: "Waiting on legal", blockWho: 1, blockDept: "Legal", blockEta: "2026-12-15", dependsOn: [],
  kind: "project", demo: false,
};

describe("PATCH /api/items/:id with expectedUpdatedAt (undo)", () => {
  // Each undo writes the old value back with its "<Label> undone" line when nothing changed in between.
  it.each(undoCases)("undoes a $name change", async ({ by, change, undo, line }) => {
    const id = await createOwnTask();
    if (by === "ops" && "archived" in change && change.archived === false) await patchAs(team.ops.user, id, { archived: true });
    const before = await readItem(id);
    await patchAs(team[by].user, id, change);
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const undone = await patchAs(team[by].user, id, { ...undo, expectedUpdatedAt });
    expect(undone).toMatchObject(undo);
    expect(undone.status).toBe(before.status);
    expect(undone.updatedAt).not.toBe(expectedUpdatedAt);
    expect(undone.history[0]).toMatchObject({ t: line, action: "undone", by: team[by].member });
  });

  // When another person wrote in between, the undo changes nothing and answers 409 with the spec's message.
  it.each(undoCases)("refuses a $name undo with 409 after someone else's change", async ({ by, change, undo }) => {
    const id = await createOwnTask();
    if (by === "ops" && "archived" in change && change.archived === false) await patchAs(team.ops.user, id, { archived: true });
    await patchAs(team[by].user, id, change);
    const expectedUpdatedAt = await moveLastChangeBack(id);
    await patchAs(team.admin.user, id, { title: "Renamed by the admin" });
    const afterOtherChange = await readItem(id);
    const refused = await requestAs(team[by].user, "PATCH", `/api/items/${id}`, { ...undo, expectedUpdatedAt });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual(changedSinceUndo);
    expect(await readItem(id)).toEqual(afterOtherChange);
  });

  // The API sends updatedAt in milliseconds while PostgreSQL keeps microseconds: the undo compares at milliseconds,
  // so the value the API sent matches, and one a millisecond off does not.
  it("compares updatedAt at the millisecond the API sent", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "doing" });
    await client.query("UPDATE items SET updated_at = '2026-12-08T10:00:00.123789Z' WHERE id = $1", [id]);
    const sent = (await readItem(id)).updatedAt;
    expect(sent).toBe("2026-12-08T10:00:00.123Z");
    const offByOne = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, {
      status: "todo",
      expectedUpdatedAt: "2026-12-08T10:00:00.124Z",
    });
    expect(offByOne.statusCode).toBe(409);
    expect((await patchAs(team.member.user, id, { status: "todo", expectedUpdatedAt: sent })).status).toBe("todo");
  });

  // The same moment written with an India offset is the same time.
  it("accepts expectedUpdatedAt with an offset", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "doing" });
    await client.query("UPDATE items SET updated_at = '2026-12-08T10:00:00.500Z' WHERE id = $1", [id]);
    const undone = await patchAs(team.member.user, id, { status: "todo", expectedUpdatedAt: "2026-12-08T15:30:00.500+05:30" });
    expect(undone.status).toBe("todo");
  });

  // An undo is still a normal PATCH: someone else's work is refused by the owner rule.
  it("refuses someone else's work with 403", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "doing" });
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const refused = await requestAs(otherMember.user, "PATCH", `/api/items/${id}`, { status: "todo", expectedUpdatedAt });
    expect(refused.statusCode).toBe(403);
    expect((await readItem(id)).status).toBe("doing");
  });

  // A malformed or missing-offset expectedUpdatedAt is refused before anything is read or written.
  it.each(["yesterday", "2026-12-08T10:00:00", 1765188000000])("refuses expectedUpdatedAt %s with 400", async (value) => {
    const id = await createOwnTask();
    const refused = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "doing", expectedUpdatedAt: value });
    expect(refused.statusCode).toBe(400);
    expect(refused.json().error).toMatch(/^expectedUpdatedAt: /);
    expect((await readItem(id)).status).toBe("todo");
  });

  // Every field an undo may not carry is refused with 400, even next to an allowed one, and nothing is written.
  it.each(Object.entries(fieldsAnUndoMayNotSend))("refuses %s with expectedUpdatedAt with 400", async (field, value) => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "doing" });
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const before = await readItem(id);
    const refused = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { status: "todo", [field]: value, expectedUpdatedAt });
    expect(refused.statusCode).toBe(400);
    expect(refused.json()).toEqual({ error: "An undo can only change the status, content stage or archive." });
    expect(await readItem(id)).toEqual(before);
  });

  // An undo back into Review notifies no one: not the reviewers, as a normal move to Review would.
  it("sends no reviewer notification for an undo into review", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "review" });
    await patchAs(team.member.user, id, { status: "doing" });
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const notificationsBefore = await countNotifications(id);
    const undone = await patchAs(team.member.user, id, { status: "review", expectedUpdatedAt });
    expect(undone.status).toBe("review");
    expect(undone.history[0]).toMatchObject({ t: "Status undone", action: "undone" });
    expect(await countNotifications(id)).toBe(notificationsBefore);
  });
});

describe("PATCH /api/items/:id approval undo", () => {
  // An approver's doing -> done, undone back to doing: the approval and done times are cleared, and the
  // line stays "Status undone", as only done -> review is an approval undo by name.
  it("clears the approval when an undo leaves done for another status", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "doing" });
    const done = await patchAs(team.ops.user, id, { status: "done" });
    expect(done).toMatchObject({ status: "done", approvedBy: team.ops.member });
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const undone = await patchAs(team.ops.user, id, { status: "doing", expectedUpdatedAt });
    expect(undone).toMatchObject({ status: "doing", approvedAt: null, approvedBy: null, doneAt: null });
    expect(undone.history[0]).toMatchObject({ t: "Status undone", action: "undone", field: "status" });
  });

  // The approver closes reviewed work from the drawer's Status (review -> done), then undoes it:
  // that is an approval undo, the same as undoing the Approve button.
  it("counts a drawer status undo of review -> done as an approval undo", async () => {
    const id = await createOwnTask();
    await patchAs(team.member.user, id, { status: "review" });
    const done = await patchAs(team.ops.user, id, { status: "done" });
    expect(done).toMatchObject({ status: "done", approvedBy: team.ops.member });
    const expectedUpdatedAt = await moveLastChangeBack(id);
    const undone = await patchAs(team.ops.user, id, { status: "review", expectedUpdatedAt });
    expect(undone).toMatchObject({ status: "review", approvedAt: null, approvedBy: null, doneAt: null });
    expect(undone.history[0]).toMatchObject({ t: "Approval undone", action: "approval_undone", field: "status" });
  });

  // An undo into Done is a new approval: the approver who clicks Undo is recorded; a member is refused,
  // not sent to review as a member's normal close would be.
  it("records an undo into done as an approval by the caller and refuses it without approve", async () => {
    const approved = await createApprovedTask();
    await patchAs(team.admin.user, approved.id, { status: "review" });
    const expectedUpdatedAt = await moveLastChangeBack(approved.id);
    const byMember = await requestAs(team.member.user, "PATCH", `/api/items/${approved.id}`, { status: "done", expectedUpdatedAt });
    expect(byMember.statusCode).toBe(403);
    expect((await readItem(approved.id)).status).toBe("review");
    const redone = await patchAs(team.admin.user, approved.id, { status: "done", expectedUpdatedAt });
    expect(redone).toMatchObject({ status: "done", approvedBy: team.admin.member });
    expect(redone.doneAt).not.toBeNull();
  });

  // The approver takes the approval back: Review again, the approval and done times cleared,
  // "Approval undone" in history, and, as the artifact's undo, no notification.
  it("puts approved work back in review and clears the approval", async () => {
    const approved = await createApprovedTask();
    expect(approved).toMatchObject({ status: "done", approvedBy: team.ops.member });
    expect(approved.approvedAt).not.toBeNull();
    expect(approved.doneAt).not.toBeNull();
    const expectedUpdatedAt = await moveLastChangeBack(approved.id);
    const notificationsBefore = await countNotifications(approved.id);
    const undone = await patchAs(team.ops.user, approved.id, { status: "review", expectedUpdatedAt });
    expect(undone).toMatchObject({ status: "review", approvedAt: null, approvedBy: null, doneAt: null });
    expect(undone.reviewAt).toBe(approved.reviewAt);
    expect(undone.reviewBy).toBe(team.member.member);
    expect(undone.history[0]).toMatchObject({ t: "Approval undone", action: "approval_undone", field: "status" });
    expect(await countNotifications(approved.id)).toBe(notificationsBefore);
  });

  // A member, even the owner, and ops without `approve` get the existing refusal; nothing changes.
  it("refuses a caller without approve with 403", async () => {
    const approved = await createApprovedTask();
    const expectedUpdatedAt = await moveLastChangeBack(approved.id);
    const byMember = await requestAs(team.member.user, "PATCH", `/api/items/${approved.id}`, { status: "review", expectedUpdatedAt });
    expect(byMember.statusCode).toBe(403);
    expect(byMember.json()).toEqual({
      error: "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.",
    });
    await setPermission("approve", "ops", false);
    const byOps = await requestAs(team.ops.user, "PATCH", `/api/items/${approved.id}`, { status: "review", expectedUpdatedAt });
    expect(byOps.statusCode).toBe(403);
    expect(await readItem(approved.id)).toMatchObject({ status: "done", approvedBy: team.ops.member });
  });

  // When someone wrote after the approval, the approval undo changes nothing and answers 409.
  it("refuses with 409 after someone else's change", async () => {
    const approved = await createApprovedTask();
    const expectedUpdatedAt = await moveLastChangeBack(approved.id);
    await patchAs(team.admin.user, approved.id, { desc: "Notes added later" });
    const afterOtherChange = await readItem(approved.id);
    const refused = await requestAs(team.ops.user, "PATCH", `/api/items/${approved.id}`, { status: "review", expectedUpdatedAt });
    expect(refused.statusCode).toBe(409);
    expect(refused.json()).toEqual(changedSinceUndo);
    expect(await readItem(approved.id)).toEqual(afterOtherChange);
  });
});
