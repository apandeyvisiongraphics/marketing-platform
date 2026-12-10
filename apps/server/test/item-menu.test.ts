import { existsSync, mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createLocalFileStorage } from "../src/file-storage";
import { purgeTrash } from "../src/trash-purge";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test, in a new empty temporary folder the tests can look into.
const storageFolder = mkdtempSync(join(tmpdir(), "marketing-menu-files-"));
const storage = createLocalFileStorage(storageFolder);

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
async function addPerson(name: string, role: string, active = true) {
  const email = `${name.toLowerCase()}@menu.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the given login and returns its id.
async function createItemAs(userId: number, body: object): Promise<number> {
  const response = await requestAs(userId, "POST", "/api/items", body);
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Creates the member's own task and returns its id.
async function createOwnTask(title = taskBody.title): Promise<number> {
  return createItemAs(team.member.user, { ...taskBody, title, owner: team.member.member });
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

// Moves an item to the trash as ops.
async function deleteAsOps(id: number) {
  expect((await requestAs(team.ops.user, "DELETE", `/api/items/${id}`)).statusCode).toBe(200);
}

// Sets when an item was deleted to the given number of days ago.
async function setDeletedDaysAgo(id: number, days: number) {
  await client.query("UPDATE items SET deleted_at = now() - $2::float8 * interval '1 day' WHERE id = $1", [id, days]);
}

// Gives members one permission from the matrix, as an admin would in Team & permissions.
async function allowMembers(permission: string) {
  await client.query(`UPDATE app_settings SET value = jsonb_set(value, ARRAY[$1, 'member'], '1') WHERE key = 'perms'`, [permission]);
}

// Stores a file for an item the way the upload does, and returns the new attachment id and its storage key.
async function storeFile(itemId: number, name: string, content: string) {
  const storageKey = `menu-${itemId}-${name}`;
  await storage.save(storageKey, Buffer.from(content));
  const result = await client.query(
    `INSERT INTO attachments (record_type, record_id, kind, name, storage_key, size_bytes, content_type, created_by)
     VALUES ('items', $1, 'file', $2, $3, $4, 'text/plain', $5) RETURNING id`,
    [itemId, name, storageKey, Buffer.byteLength(content), team.member.member],
  );
  return { id: Number(result.rows[0].id), storageKey };
}

// Lists the given fields of each entry, in order, so a test can compare parts of a list in one line.
function listFields(entries: Record<string, unknown>[], fields: string[]): unknown[][] {
  return entries.map((entry) => fields.map((field) => entry[field]));
}

// Counts the rows of a table that belong to the given items, in the column that names the item.
async function countRows(table: string, column: string, itemIds: number[]): Promise<number> {
  const result = await client.query(`SELECT count(*)::int AS total FROM ${table} WHERE ${column} = ANY($1::int[])`, [itemIds]);
  return result.rows[0].total;
}

// Writes one notification to the member about an item, as a change would.
async function notifyMember(itemId: number) {
  await client.query(
    `INSERT INTO notifications (to_member, from_member, kind, ref_type, ref_id, text, at)
     VALUES ($1, $2, 'assigned', 'items', $3, 'x', now())`,
    [team.member.member, team.admin.member, itemId],
  );
}

// A logger that keeps what the purge reports, so a test can check which files it could not remove.
function createRecordingLog() {
  const errors: object[] = [];
  return { errors, error: (details: object) => errors.push(details) };
}

// Opens the test transaction and adds the default settings, the list values used here, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  for (const key of ["perms", "reminders", "jobs"] as const) {
    await client.query(
      "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [key, JSON.stringify(defaultAppSettings[key])],
    );
  }
  await client.query(
    `INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study'), ('contentTypes', 'menublog', 'Blog')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Menuadmin", "admin");
  team.ops = await addPerson("Menuops", "ops");
  team.member = await addPerson("Menumember", "member");
  otherMember = await addPerson("Menuother", "member");
});

// Throws away everything the test wrote.
afterEach(async () => {
  await client.query("ROLLBACK");
  client.release();
});

// Closes the connections and removes the temporary file folder when all tests are done.
afterAll(async () => {
  await pool.end();
  await rm(storageFolder, { recursive: true, force: true });
});

// Builds a project owned by the member with everything Duplicate copies or resets: helpers, details, a content type,
// a link and a file, live and removed sub-tasks and milestones, an item it waits on, and approval, review, date,
// escalation, published and blocker values. Returns its id, the id of the item it waits on and the file.
async function createFullProject() {
  const waitedOn = await createOwnTask("Get the logo");
  const id = await createItemAs(team.admin.user, {
    kind: "project", title: "Launch the site", goalId: "_adhoc", actType: "c_case", owner: team.member.member,
    contentType: "menublog", start: "2027-01-01", due: "2027-01-10",
  });
  await patchAs(team.admin.user, id, { helpers: [team.ops.member], desc: "The brief", dependsOn: [waitedOn], blockNote: "Logo" });
  const subtasks = (await requestAs(team.member.user, "POST", `/api/items/${id}/subtasks`, { texts: ["Draft", "Review", "Old"] })).json();
  await requestAs(team.member.user, "PATCH", `/api/items/${id}/subtasks/${subtasks[0].id}`, { done: true });
  await requestAs(team.member.user, "PATCH", `/api/items/${id}/subtasks/${subtasks[2].id}`, { deleted: true });
  const goLive = (await requestAs(team.member.user, "POST", `/api/items/${id}/milestones`, { name: "Go-live", date: "2027-01-09" })).json();
  await requestAs(team.member.user, "PATCH", `/api/items/${id}/milestones/${goLive[0].id}`, { done: true });
  const dropped = (await requestAs(team.member.user, "POST", `/api/items/${id}/milestones`, { name: "Dropped" })).json();
  await requestAs(team.member.user, "PATCH", `/api/items/${id}/milestones/${dropped[0].id}`, { deleted: true });
  await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "https://example.com/brief", label: "Brief" });
  const removedLink = (await requestAs(team.member.user, "POST", `/api/items/${id}/links`, { url: "https://example.com/old" })).json();
  await requestAs(team.member.user, "PATCH", `/api/attachments/${removedLink.id}`, { deleted: true });
  const file = await storeFile(id, "plan.txt", "the plan");
  await client.query(
    `UPDATE items SET status = 'done', health = 'on', approved_at = now(), approved_by = $2, done_at = now(),
       review_ask = 'Check it', review_note = 'Fine', review_at = now(), review_by = $2, due_original = '2027-01-05',
       escalated_at = now(), content_stage = 'published', published_url = 'https://example.com/live',
       published_on = '2027-01-08', blocked = true, blocked_since = now(), archived = true, demo = true
     WHERE id = $1`,
    [id, team.admin.member],
  );
  await client.query(
    `INSERT INTO due_changes (item_id, from_date, to_date, "by", at, reason) VALUES ($1, '2027-01-05', '2027-01-10', $2, now(), 'Late')`,
    [id, team.admin.member],
  );
  await client.query(
    `INSERT INTO date_change_requests (item_id, field, from_date, to_date, reason, "by", at)
     VALUES ($1, 'due', '2027-01-10', '2027-01-20', 'More time', $2, now())`,
    [id, team.member.member],
  );
  return { id, waitedOn, file };
}

describe("POST /api/items/:id/duplicate", () => {
  // The copy keeps every field, live part, helper and dependency, and resets what a fresh to-do must not keep.
  it("copies the item as a fresh to-do", async () => {
    const { id, waitedOn, file } = await createFullProject();
    const original = await readItem(id);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/duplicate`, {});
    expect(response.statusCode).toBe(201);
    const copy = response.json();
    expect(copy.id).not.toBe(id);
    expect(copy).toMatchObject({
      kind: "project", title: "Launch the site (copy)", owner: team.member.member, helpers: [team.ops.member],
      desc: "The brief", start: "2027-01-01", due: "2027-01-10", contentType: "menublog", actType: "c_case",
      blockNote: "Logo", dependsOn: [waitedOn], archived: true, demo: true, order: original.order, source: "manual",
      createdBy: team.member.member, updatedBy: team.member.member,
    });
    expect(copy).toMatchObject({
      status: "todo", health: null, approvedAt: null, approvedBy: null, doneAt: null, reviewAsk: "", reviewNote: "",
      reviewAt: null, reviewBy: null, dueReq: null, dueHist: [], dueOrig: null, escalatedAt: null, cstage: "planned",
      publishedUrl: null, publishedOn: null, blocked: false, blockedSince: null,
    });
    expect(listFields(copy.subtasks, ["text", "done", "doneAt"])).toEqual([["Draft", false, null], ["Review", false, null]]);
    expect(listFields(copy.milestones, ["name", "done", "doneAt"])).toEqual([["Go-live", false, null]]);
    expect(listFields(copy.attachments, ["kind", "label", "name"])).toEqual([["link", "Brief", null], ["file", null, "plan.txt"]]);
    expect(listFields(copy.history, ["t", "by"])).toEqual([["Duplicated from Launch the site", team.member.member]]);
    const copiedFile = copy.attachments[1];
    expect(copiedFile.id).not.toBe(file.id);
    expect((await requestAs(otherMember.user, "GET", copiedFile.url)).body).toBe("the plan");
    const after = await readItem(id);
    expect(after).toMatchObject({ status: "done", cstage: "published", subtasks: original.subtasks, milestones: original.milestones });
    expect(after.history).toEqual(original.history);
    expect(await countRows("notifications", "ref_id", [copy.id])).toBe(0);
  });

  // A title of 200 characters is shortened, so the copy's title keeps the 200 character limit (Q57).
  it("shortens a long title so the copy keeps 200 characters", async () => {
    const title = "x".repeat(190) + "0123456789";
    const id = await createOwnTask(title);
    const response = await requestAs(team.member.user, "POST", `/api/items/${id}/duplicate`, {});
    expect(response.statusCode).toBe(201);
    expect(response.json().title).toBe(`${"x".repeat(190)}012 (copy)`);
    expect(response.json().title).toHaveLength(200);
    expect((await readItem(id)).title).toBe(title);
  });

  // A task without a content type keeps no content stage; ops may duplicate someone else's work (editOthers).
  it("leaves the content stage empty without a content type and lets ops duplicate", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.ops.user, "POST", `/api/items/${id}/duplicate`, {});
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ kind: "task", cstage: null, owner: team.member.member, createdBy: team.ops.member });
  });

  // A body with fields and malformed or too large ids are refused with 400, and nothing is copied.
  it.each([
    ["a body with fields", null, { title: "x" }, 'Unrecognized key: "title"'],
    ["a malformed id", "abc", {}, "The item id must be a whole number."],
    ["an id too large for the database", "99999999999", {}, "The item id must be a whole number."],
  ])("refuses %s with 400", async (_, idText, payload, error) => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "POST", `/api/items/${idText ?? id}/duplicate`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(await countRows("items", "created_by", [team.member.member])).toBe(1);
  });

  // The owner rule applies to the original; unknown and deleted items are not found.
  it("refuses someone else's work with 403 and an unknown or deleted item with 404", async () => {
    const id = await createOwnTask();
    const forbidden = await requestAs(otherMember.user, "POST", `/api/items/${id}/duplicate`, {});
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({ error: "You can change your own work only. This belongs to Menumember. Ask Priyanka or Amit." });
    expect((await requestAs(team.member.user, "POST", "/api/items/999999999/duplicate", {})).statusCode).toBe(404);
    await deleteAsOps(id);
    const deleted = await requestAs(team.member.user, "POST", `/api/items/${id}/duplicate`, {});
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json()).toEqual({ error: "Item not found." });
    expect(await countRows("items", "created_by", [team.member.member])).toBe(1);
  });
});

describe("PATCH /api/items/:id kind (Turn into)", () => {
  // A task turns into a project and back; milestones stay stored. Each change writes the artifact's history text.
  it("turns a task into a project and back", async () => {
    const id = await createOwnTask();
    const project = await patchAs(team.member.user, id, { kind: "project" });
    expect(project.kind).toBe("project");
    expect(project.history[0].t).toBe("Changed to Project");
    await requestAs(team.member.user, "POST", `/api/items/${id}/milestones`, { name: "Go-live" });
    const task = await patchAs(team.member.user, id, { kind: "task" });
    expect(task).toMatchObject({ kind: "task", milestones: [{ name: "Go-live" }] });
    expect(task.history[0].t).toBe("Changed to One-off task");
  });

  // Routines never turn into anything, and nothing turns into a routine; an unknown kind is refused too.
  it("refuses routines and unknown kinds with 400", async () => {
    const routine = await createItemAs(team.member.user, { ...taskBody, kind: "routine", owner: team.member.member });
    const task = await createOwnTask();
    const error = "kind: Only a one-off task and a project can be turned into each other.";
    for (const [id, kind] of [[routine, "task"], [routine, "project"], [task, "routine"]] as const) {
      const response = await requestAs(team.admin.user, "PATCH", `/api/items/${id}`, { kind });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error });
    }
    const unknown = await requestAs(team.member.user, "PATCH", `/api/items/${task}`, { kind: "goal" });
    expect(unknown.statusCode).toBe(400);
    expect((await readItem(routine)).kind).toBe("routine");
    expect((await readItem(task)).kind).toBe("task");
  });

  // The owner rule applies.
  it("refuses someone else's work with 403", async () => {
    const id = await createOwnTask();
    expect((await requestAs(otherMember.user, "PATCH", `/api/items/${id}`, { kind: "project" })).statusCode).toBe(403);
    expect((await readItem(id)).kind).toBe("task");
  });
});

describe("PATCH /api/items/:id archived", () => {
  // Ops archives and restores; the list without archived items leaves it out meanwhile.
  it("archives and restores from archive with delete", async () => {
    const id = await createOwnTask();
    const archived = await patchAs(team.ops.user, id, { archived: true });
    expect(archived).toMatchObject({ archived: true, updatedBy: team.ops.member });
    expect(archived.history[0].t).toBe("Archived");
    const live = (await requestAs(team.member.user, "GET", "/api/items?archived=false")).json();
    expect(live.map((item: { id: number }) => item.id)).not.toContain(id);
    const restored = await patchAs(team.ops.user, id, { archived: false });
    expect(restored.archived).toBe(false);
    expect(restored.history[0].t).toBe("Restored from archive");
  });

  // A member may not archive even their own work, unless their role has delete; the owner rule still applies then.
  it("refuses a member without delete and someone else's work with 403", async () => {
    const id = await createOwnTask();
    const refused = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { archived: true });
    expect(refused.statusCode).toBe(403);
    expect(refused.json()).toEqual({ error: "Only Priyanka or Amit can archive work." });
    await allowMembers("delete");
    expect((await requestAs(otherMember.user, "PATCH", `/api/items/${id}`, { archived: true })).statusCode).toBe(403);
    expect((await readItem(id)).archived).toBe(false);
    expect((await patchAs(team.member.user, id, { archived: true })).archived).toBe(true);
  });

  // A value that is not true or false is refused.
  it("refuses a bad value with 400", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.ops.user, "PATCH", `/api/items/${id}`, { archived: "yes" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "archived: Invalid input: expected boolean, received string" });
  });
});

describe("PATCH /api/items/:id menu fields with a content stage", () => {
  // Sending a content stage in the same change does not skip the menu rules: each change is refused and nothing
  // is saved, neither the menu field nor the content stage.
  it.each([
    ["archive", { archived: true }, 403, "Only Priyanka or Amit can archive work."],
    ["mark as DEMO", { demo: true }, 403, "Only Amit can change DEMO labels."],
    ["turn into a routine", { kind: "routine" }, 400, "kind: Only a one-off task and a project can be turned into each other."],
  ])("refuses a member who tries to %s", async (_, menuChange, statusCode, error) => {
    const id = await createItemAs(team.member.user, { ...taskBody, owner: team.member.member, contentType: "menublog" });
    const before = await readItem(id);
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { cstage: "inprogress", ...menuChange });
    expect(response.statusCode).toBe(statusCode);
    expect(response.json()).toEqual({ error });
    expect(await readItem(id)).toEqual(before);
  });
});

describe("PATCH /api/items/:id demo", () => {
  // Only an admin changes the DEMO label, even ops with every permission and the owner are refused.
  it("lets only an admin mark and unmark DEMO", async () => {
    const id = await createOwnTask();
    for (const userId of [team.ops.user, team.member.user]) {
      const refused = await requestAs(userId, "PATCH", `/api/items/${id}`, { demo: true });
      expect(refused.statusCode).toBe(403);
      expect(refused.json()).toEqual({ error: "Only Amit can change DEMO labels." });
    }
    const marked = await patchAs(team.admin.user, id, { demo: true });
    expect(marked.demo).toBe(true);
    expect(marked.history[0].t).toBe("Marked as DEMO / placeholder");
    const unmarked = await patchAs(team.admin.user, id, { demo: false });
    expect(unmarked.demo).toBe(false);
    expect(unmarked.history[0].t).toBe("DEMO label removed");
  });

  // A value that is not true or false is refused.
  it("refuses a bad value with 400", async () => {
    const id = await createOwnTask();
    expect((await requestAs(team.admin.user, "PATCH", `/api/items/${id}`, { demo: 1 })).statusCode).toBe(400);
  });
});

describe("DELETE /api/items/:id", () => {
  // Ops deletes someone else's work (no owner rule); afterwards nothing reads it: list, detail, writes, history feed,
  // the items that wait on it, its file downloads and the old-id lookup.
  it("moves an item to the trash and hides it everywhere", async () => {
    const since = new Date(Date.now() - 60000).toISOString();
    const id = await createOwnTask("Old brochure");
    await client.query("UPDATE items SET legacy_id = 'it-menu-old' WHERE id = $1", [id]);
    const file = await storeFile(id, "brochure.txt", "bytes");
    const waiting = await createOwnTask("Print run");
    await patchAs(team.member.user, waiting, { dependsOn: [id] });
    const response = await requestAs(team.ops.user, "DELETE", `/api/items/${id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const row = await client.query("SELECT deleted_at, deleted_by, updated_by FROM items WHERE id = $1", [id]);
    expect(row.rows[0]).toMatchObject({ deleted_by: team.ops.member, updated_by: team.ops.member });
    expect(row.rows[0].deleted_at).toBeInstanceOf(Date);
    const history = await client.query(
      `SELECT action, "by" FROM record_history WHERE record_type = 'items' AND record_id = $1 ORDER BY id DESC`,
      [id],
    );
    expect(history.rows[0]).toEqual({ action: "deleted", by: team.ops.member });
    const list = (await requestAs(team.member.user, "GET", "/api/items")).json();
    expect(list.map((item: { id: number }) => item.id)).not.toContain(id);
    expect((await requestAs(team.member.user, "GET", `/api/items/${id}`)).statusCode).toBe(404);
    expect((await requestAs(team.admin.user, "PATCH", `/api/items/${id}`, { title: "New" })).statusCode).toBe(404);
    const feed = (await requestAs(team.member.user, "GET", `/api/history?since=${encodeURIComponent(since)}`)).json();
    expect(feed.map((line: { ref: { id: number } }) => line.ref.id)).not.toContain(id);
    expect((await readItem(waiting)).dependsOn).toEqual([]);
    expect((await requestAs(team.member.user, "GET", `/api/files/${file.id}`)).statusCode).toBe(404);
    expect((await requestAs(team.member.user, "GET", "/api/legacy/items/it-menu-old")).statusCode).toBe(404);
  });

  // Deleting needs the delete permission, even for the owner; the item stays.
  it("refuses a member without delete with 403", async () => {
    const id = await createOwnTask();
    const response = await requestAs(team.member.user, "DELETE", `/api/items/${id}`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can delete work." });
    expect((await readItem(id)).id).toBe(id);
  });

  // Malformed and too large ids are refused with 400; unknown and already deleted items with 404.
  it("refuses bad ids with 400 and unknown or deleted items with 404", async () => {
    expect((await requestAs(team.ops.user, "DELETE", "/api/items/abc")).statusCode).toBe(400);
    expect((await requestAs(team.ops.user, "DELETE", "/api/items/99999999999")).statusCode).toBe(400);
    expect((await requestAs(team.ops.user, "DELETE", "/api/items/999999999")).statusCode).toBe(404);
    const id = await createOwnTask();
    await deleteAsOps(id);
    const again = await requestAs(team.ops.user, "DELETE", `/api/items/${id}`);
    expect(again.statusCode).toBe(404);
    expect(again.json()).toEqual({ error: "Item not found." });
  });
});

describe("dependsOn and deleted items", () => {
  // A deleted item is left out of dependsOn; a PATCH replaces only the live ones, so after a restore
  // the item waits on it again. A deleted item cannot be added.
  it("hides deleted items and keeps their rows for a restore", async () => {
    const logo = await createOwnTask("Get the logo");
    const copy = await createOwnTask("Write the copy");
    const launch = await createOwnTask("Launch");
    await patchAs(team.member.user, launch, { dependsOn: [logo, copy] });
    await deleteAsOps(logo);
    expect((await readItem(launch)).dependsOn).toEqual([copy]);
    const added = await requestAs(team.member.user, "PATCH", `/api/items/${launch}`, { dependsOn: [copy, logo] });
    expect(added.statusCode).toBe(400);
    expect((await patchAs(team.member.user, launch, { dependsOn: [] })).dependsOn).toEqual([]);
    expect((await requestAs(team.ops.user, "POST", `/api/trash/items/${logo}/restore`, {})).statusCode).toBe(200);
    expect((await readItem(launch)).dependsOn).toEqual([logo]);
  });
});

describe("GET /api/trash", () => {
  // Any linked member sees what was deleted in the last 30 days, newest first; older deletions are left out.
  it("lists the items deleted in the last 30 days", async () => {
    const older = await createOwnTask("Older");
    const newer = await createOwnTask("Newer");
    const expired = await createOwnTask("Expired");
    for (const id of [older, newer, expired]) await deleteAsOps(id);
    await setDeletedDaysAgo(older, 2);
    await setDeletedDaysAgo(expired, 31);
    const response = await requestAs(team.member.user, "GET", "/api/trash");
    expect(response.statusCode).toBe(200);
    const ours = response.json().filter((entry: { id: number }) => [older, newer, expired].includes(entry.id));
    expect(ours).toEqual([
      { type: "items", id: newer, title: "Newer", at: expect.any(String), by: team.ops.member },
      { type: "items", id: older, title: "Older", at: expect.any(String), by: team.ops.member },
    ]);
  });

  // Someone not signed in, or removed from the team, cannot read the trash.
  it("refuses a caller who is not signed in with 401 and a removed member with 403", async () => {
    const removed = await addPerson("Menugone", "member", false);
    expect((await buildApp({ db, devAuth: true, storage }).inject({ method: "GET", url: "/api/trash" })).statusCode).toBe(401);
    expect((await requestAs(removed.user, "GET", "/api/trash")).statusCode).toBe(403);
  });
});

describe("POST /api/trash/:type/:id/restore", () => {
  // Ops restores a deleted item: it is back with its fields, marked changed by ops, with "Restored from trash".
  it("restores an item from the trash", async () => {
    const id = await createOwnTask("Brochure");
    await patchAs(team.member.user, id, { desc: "Keep me" });
    await deleteAsOps(id);
    const response = await requestAs(team.ops.user, "POST", `/api/trash/items/${id}/restore`, {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const item = await readItem(id);
    expect(item).toMatchObject({ title: "Brochure", desc: "Keep me", updatedBy: team.ops.member });
    expect(item.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["Restored from trash", "Moved to trash"]);
    const row = await client.query("SELECT deleted_at, deleted_by FROM items WHERE id = $1", [id]);
    expect(row.rows[0]).toEqual({ deleted_at: null, deleted_by: null });
    const trash = (await requestAs(team.member.user, "GET", "/api/trash")).json();
    expect(trash.map((entry: { id: number }) => entry.id)).not.toContain(id);
  });

  // Restoring needs the same permission as deleting.
  it("refuses a member without delete with 403", async () => {
    const id = await createOwnTask();
    await deleteAsOps(id);
    const response = await requestAs(team.member.user, "POST", `/api/trash/items/${id}/restore`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can restore deleted work." });
    expect((await requestAs(team.member.user, "GET", `/api/items/${id}`)).statusCode).toBe(404);
  });

  // Only items, goals and requests can be restored; ids must be positive 32-bit numbers; the body must be empty.
  it.each([
    ["another type", "members", "1", {}, "The type must be items, goals or requests and the id a whole number."],
    ["a malformed id", "items", "abc", {}, "The type must be items, goals or requests and the id a whole number."],
    ["an id too large for the database", "items", "99999999999", {}, "The type must be items, goals or requests and the id a whole number."],
    ["a body with fields", "items", "1", { expectedUpdatedAt: "2026-12-08T10:00:00.000Z" }, 'Unrecognized key: "expectedUpdatedAt"'],
  ])("refuses %s with 400", async (_, type, idText, payload, error) => {
    const response = await requestAs(team.ops.user, "POST", `/api/trash/${type}/${idText}/restore`, payload);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
  });

  // An unknown item, an item that is not deleted, and one deleted more than 30 days ago are not in the trash.
  it("refuses what is not in the trash with 404", async () => {
    const live = await createOwnTask("Live");
    const expired = await createOwnTask("Expired");
    await deleteAsOps(expired);
    await setDeletedDaysAgo(expired, 31);
    for (const id of [999999999, live, expired]) {
      const response = await requestAs(team.ops.user, "POST", `/api/trash/items/${id}/restore`, {});
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "This is not in the trash." });
    }
    expect((await readItem(live)).history).toHaveLength(1);
  });
});

describe("trash purge job", () => {
  // An item deleted more than 30 days ago goes with every row that belongs to it and its stored file; a file
  // its live copy shares stays. An item deleted less than 30 days ago stays. A second run purges nothing.
  it("purges old deleted items, their rows and unused files", async () => {
    const { id, waitedOn, file } = await createFullProject();
    const sharedFile = await storeFile(id, "shared.txt", "shared");
    await client.query("UPDATE attachments SET deleted = true WHERE id = $1", [file.id]);
    await client.query(`INSERT INTO comments (record_type, record_id, "by", text, at) VALUES ('items', $1, $2, 'Hi', now())`, [
      id,
      team.member.member,
    ]);
    const copy = (await requestAs(team.member.user, "POST", `/api/items/${id}/duplicate`, {})).json();
    await client.query("DELETE FROM attachments WHERE record_id = $1 AND name = 'plan.txt'", [copy.id]);
    const waiting = await createOwnTask("Waits on the project");
    await client.query("INSERT INTO item_dependencies (item_id, depends_on_id) VALUES ($1, $2)", [waiting, id]);
    const recent = await createOwnTask("Deleted yesterday");
    const recentFile = await storeFile(recent, "recent.txt", "recent");
    await notifyMember(id);
    await deleteAsOps(id);
    await deleteAsOps(recent);
    await setDeletedDaysAgo(id, 31);
    await setDeletedDaysAgo(recent, 29);

    const log = createRecordingLog();
    const purged = (await purgeTrash(db, storage, log)).items;
    expect(purged).toContain(id);
    expect(purged).not.toContain(recent);
    expect(await countRows("items", "id", [id])).toBe(0);
    for (const [table, column] of [["subtasks", "item_id"], ["milestones", "item_id"], ["item_helpers", "item_id"],
      ["item_dependencies", "item_id"], ["item_dependencies", "depends_on_id"], ["due_changes", "item_id"],
      ["date_change_requests", "item_id"]]) {
      expect(await countRows(table, column, [id])).toBe(0);
    }
    for (const table of ["attachments", "comments", "record_history"]) {
      const rows = await client.query(`SELECT count(*)::int AS total FROM ${table} WHERE record_type = 'items' AND record_id = $1`, [id]);
      expect(rows.rows[0].total).toBe(0);
    }
    expect(await countRows("notifications", "ref_id", [id])).toBeGreaterThan(0);
    expect(existsSync(join(storageFolder, file.storageKey))).toBe(false);
    expect(existsSync(join(storageFolder, sharedFile.storageKey))).toBe(true);
    expect(existsSync(join(storageFolder, recentFile.storageKey))).toBe(true);
    expect(listFields((await readItem(copy.id)).attachments, ["name"])).toEqual([[null], ["shared.txt"]]);
    expect((await readItem(waiting)).dependsOn).toEqual([]);
    expect((await readItem(waitedOn)).id).toBe(waitedOn);
    expect((await requestAs(team.ops.user, "GET", `/api/items/${recent}`)).statusCode).toBe(404);
    expect(await countRows("items", "id", [recent])).toBe(1);

    expect(await purgeTrash(db, storage, log)).toEqual({ items: [], goals: [], requests: [] });
    expect(existsSync(join(storageFolder, sharedFile.storageKey))).toBe(true);
    expect(log.errors).toEqual([]);
  });

  // A stored file that cannot be removed is logged with its key, and the other files are still removed.
  it("keeps removing files after one removal fails", async () => {
    const id = await createOwnTask("Old flyers");
    const files = [await storeFile(id, "a.txt", "a"), await storeFile(id, "b.txt", "b"), await storeFile(id, "c.txt", "c")];
    await deleteAsOps(id);
    await setDeletedDaysAgo(id, 31);
    const failing = files[1].storageKey;
    const failure = new Error("disk busy");
    const flakyStorage = {
      ...storage,
      // Refuses to remove one file, and removes the others as the real storage does.
      remove: (key: string) => (key === failing ? Promise.reject(failure) : storage.remove(key)),
    };
    const log = createRecordingLog();

    expect((await purgeTrash(db, flakyStorage, log)).items).toContain(id);
    expect(log.errors).toEqual([{ err: failure, storageKey: failing }]);
    expect(existsSync(join(storageFolder, files[0].storageKey))).toBe(false);
    expect(existsSync(join(storageFolder, files[1].storageKey))).toBe(true);
    expect(existsSync(join(storageFolder, files[2].storageKey))).toBe(false);
    expect(await countRows("items", "id", [id])).toBe(0);
  });
});
