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

// The file storage of the app under test, in a new empty temporary folder the purge test can look into.
const storageFolder = mkdtempSync(join(tmpdir(), "marketing-backups-files-"));
const testStorage = createLocalFileStorage(storageFolder);

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like comments.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test; filled with their new ids in beforeEach. `unlinked` is a login with no team member.
const team = {
  admin: { user: 0, member: 0 },
  ops: { user: 0, member: 0 },
  member: { user: 0, member: 0 },
};
let unlinkedUserId = 0;
let inactiveMemberId = 0;

// The records of every test: live ones, deleted ones and DEMO ones; filled in beforeEach.
const records = {
  item: 0,
  goal: 0,
  request: 0,
  deletedItem: 0,
  deletedGoal: 0,
  deletedRequest: 0,
  demoItem: 0,
  demoGoal: 0,
  demoRequest: 0,
};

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
  const email = `${name.toLowerCase()}@backups.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Runs one SQL statement on the test transaction and returns the id of the first row.
async function insertReturningId(sql: string, values: unknown[]): Promise<number> {
  const result = await client.query(sql, values);
  return Number(result.rows[0].id);
}

// Adds an item with the given title, owned by the given member; deleted or DEMO when asked.
function addItem(title: string, ownerId: number, flags: { deleted?: boolean; demo?: boolean } = {}) {
  return insertReturningId(
    `INSERT INTO items (kind, title, owner_id, sort_order, demo, deleted_at, deleted_by)
     VALUES ('task', $1, $2, 0, $3, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN $2::int END) RETURNING id`,
    [title, ownerId, flags.demo ?? false, flags.deleted ?? false],
  );
}

// Adds a goal with the given title, owned by the given member; deleted or DEMO when asked.
function addGoal(title: string, ownerId: number, flags: { deleted?: boolean; demo?: boolean } = {}) {
  return insertReturningId(
    `INSERT INTO goals (title, owner_id, sort_order, demo, deleted_at, deleted_by)
     VALUES ($1, $2, 0, $3, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN $2::int END) RETURNING id`,
    [title, ownerId, flags.demo ?? false, flags.deleted ?? false],
  );
}

// Adds a request with the given title, assigned to the given member; deleted or DEMO when asked.
function addRequest(title: string, assigneeId: number, flags: { deleted?: boolean; demo?: boolean } = {}) {
  return insertReturningId(
    `INSERT INTO requests (title, assignee_id, sort_order, demo, deleted_at, deleted_by)
     VALUES ($1, $2, 0, $3, CASE WHEN $4 THEN now() END, CASE WHEN $4 THEN $2::int END) RETURNING id`,
    [title, assigneeId, flags.demo ?? false, flags.deleted ?? false],
  );
}

// Sends one request as the given login (none for 0) to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST", url: string, payload?: object) {
  const headers = userId === 0 ? {} : { "x-dev-user-id": String(userId) };
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers });
}

// Reads the export as the given login and returns its JSON.
async function readExportAs(userId: number) {
  const response = await requestAs(userId, "GET", "/api/export.json");
  expect(response.statusCode).toBe(200);
  return response.json();
}

// The ids of a list of records.
function idsOf(list: { id: number }[]): number[] {
  return list.map((record) => record.id);
}

// Opens the test transaction and adds the default app settings, a brand, the team, and the records.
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
    `INSERT INTO list_values (list, code, name) VALUES ('brands', 'backupbrand', 'Backup Brand')
     ON CONFLICT (list, code) DO UPDATE SET name = EXCLUDED.name`,
  );
  team.admin = await addPerson("Backupadmin", "admin");
  team.ops = await addPerson("Backupops", "ops");
  team.member = await addPerson("Backupmember", "member");
  unlinkedUserId = await insertReturningId(
    "INSERT INTO users (name, email) VALUES ('Backupnobody', 'backupnobody@backups.test') RETURNING id",
    [],
  );
  inactiveMemberId = await insertReturningId(
    "INSERT INTO team_members (name, role, active) VALUES ('Backupgone', 'member', false) RETURNING id",
    [],
  );
  records.item = await addItem("Backup item", team.member.member);
  records.goal = await addGoal("Backup goal", team.member.member);
  records.request = await addRequest("Backup request", team.member.member);
  records.deletedItem = await addItem("Deleted backup item", team.member.member, { deleted: true });
  records.deletedGoal = await addGoal("Deleted backup goal", team.member.member, { deleted: true });
  records.deletedRequest = await addRequest("Deleted backup request", team.member.member, { deleted: true });
  records.demoItem = await addItem("Demo backup item", team.member.member, { demo: true });
  records.demoGoal = await addGoal("Demo backup goal", team.member.member, { demo: true });
  records.demoRequest = await addRequest("Demo backup request", team.member.member, { demo: true });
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

describe("GET /api/export.json", () => {
  // The file has decision 10's keys in order, downloads as marketing-desk-<India day>.json and is never cached.
  it("sends the export as a JSON download with the app, schema and settings", async () => {
    const response = await requestAs(team.member.user, "GET", "/api/export.json");
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/json; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="marketing-desk-\d{4}-\d{2}-\d{2}\.json"/);
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    expect(response.headers["content-disposition"]).toContain(`marketing-desk-${today}.json`);
    const data = response.json();
    expect(Object.keys(data)).toEqual([
      "app", "schemaVersion", "exportedAt", "exportedBy", "timezone", "settings", "dictionary", "collections",
    ]);
    expect(data).toMatchObject({ app: "Marketing Desk", schemaVersion: 1, exportedBy: team.member.member, timezone: "Asia/Kolkata" });
    expect(Object.keys(data.collections)).toEqual([
      "members", "goals", "items", "requests", "comments", "notifs", "checkins", "updates", "kpis", "trash",
    ]);
    expect(data.settings.checkin).toEqual(defaultAppSettings.checkin);
    expect(data.settings.brands).toContainEqual({ id: "backupbrand", name: "Backup Brand", hidden: false });
    expect(Object.keys(data.dictionary)).toEqual(["settings", ...Object.keys(data.collections)]);
    expect(data.dictionary.items.fields.goalId).toContain("_adhoc");
  });

  // Members removed from the team are in the export; deleted items, goals and requests are not, nor their comments,
  // but the deleted item is in the trash list.
  it("lists inactive members, leaves out deleted records and their comments, and lists the trash", async () => {
    await client.query(
      `INSERT INTO comments (record_type, record_id, "by", text, mentions, kind, at)
       VALUES ('items', $1, $3, 'Live comment', '{}', 'comment', now()), ('items', $2, $3, 'Gone comment', '{}', 'comment', now())`,
      [records.item, records.deletedItem, team.member.member],
    );
    const { collections } = await readExportAs(team.member.user);
    expect(idsOf(collections.members)).toEqual(expect.arrayContaining([team.admin.member, inactiveMemberId]));
    expect(idsOf(collections.items)).toContain(records.item);
    expect(idsOf(collections.items)).not.toContain(records.deletedItem);
    expect(idsOf(collections.goals)).toContain(records.goal);
    expect(idsOf(collections.goals)).not.toContain(records.deletedGoal);
    expect(idsOf(collections.requests)).toContain(records.request);
    expect(idsOf(collections.requests)).not.toContain(records.deletedRequest);
    const commentTexts = collections.comments.map((comment: { text: string }) => comment.text);
    expect(commentTexts).toContain("Live comment");
    expect(commentTexts).not.toContain("Gone comment");
    expect(collections.trash).toContainEqual(expect.objectContaining({ type: "items", id: records.deletedItem }));
  });

  // Other people's inboxes are private: only the caller's own notifications are exported.
  it("exports only the caller's own notifications", async () => {
    await client.query(
      `INSERT INTO notifications (to_member, from_member, kind, ref_type, ref_id, text, at)
       VALUES ($1, $2, 'mention', 'items', $3, 'For the member', now()), ($2, $1, 'mention', 'items', $3, 'For the admin', now())`,
      [team.member.member, team.admin.member, records.item],
    );
    const { collections } = await readExportAs(team.member.user);
    expect(collections.notifs.map((notification: { text: string }) => notification.text)).toEqual(["For the member"]);
    expect(collections.notifs.every((notification: { to: number }) => notification.to === team.member.member)).toBe(true);
  });

  // Nobody signed in answers 401; a login with no team member answers 403.
  it("refuses callers who are not linked team members", async () => {
    expect((await requestAs(0, "GET", "/api/export.json")).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "GET", "/api/export.json")).statusCode).toBe(403);
  });
});

describe("GET /api/export/:collection.csv", () => {
  // Each CSV starts with the artifact's columns (SPEC:555), downloads under its collection's name, and is never cached.
  it.each([
    ["items", "id,kind,title,status,health,priority,owner,helpers,cadence,start,due,workType,brand,goal,contentType,publishDate,progressPct,subtasks,milestones,requestId,archived,createdAt,details"],
    ["goals", "id,title,quarter,status,owner,brand,progressPct,metric,target,current,linkedWork"],
    ["requests", "id,title,type,stage,brand,requester,account,neededBy,priority,assignee,convertedTo,source,createdAt"],
    ["checkins", "date,member,item,status,note"],
  ])("sends %s.csv with its columns", async (collection, header) => {
    const response = await requestAs(team.member.user, "GET", `/api/export/${collection}.csv`);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/csv; charset=utf-8");
    expect(response.headers["content-disposition"]).toMatch(new RegExp(`^attachment; filename="${collection}\\.csv"`));
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toBe("private, no-store");
    expect(response.body.split("\r\n")[0]).toBe(header);
  });

  // An item row shows names for the owner, brand and goal; deleted items are left out.
  it("writes an item row with names, as the artifact does", async () => {
    await client.query("UPDATE items SET brand = 'backupbrand', goal_id = $2 WHERE id = $1", [records.item, records.goal]);
    const body = (await requestAs(team.member.user, "GET", "/api/export/items.csv")).body;
    const row = body.split("\r\n").find((line) => line.startsWith(`${records.item},`));
    expect(row).toMatch(new RegExp(`^${records.item},task,Backup item,todo,,medium,Backupmember,,,,,,Backup Brand,Backup goal,`));
    expect(body).not.toContain("Deleted backup item");
  });

  // A cell with a comma, quote or line break is quoted with its quotes doubled (RFC 4180).
  it("quotes a cell with a comma, a quote and a line break", async () => {
    await client.query("UPDATE requests SET title = $2, account = 'Acme' WHERE id = $1", [records.request, 'Launch, "big"\nday']);
    const body = (await requestAs(team.member.user, "GET", "/api/export/requests.csv")).body;
    expect(body).toContain(`${records.request},"Launch, ""big""\nday",`);
  });

  // A cell that a spreadsheet would run as a formula gets a leading ' (decision 2026-12-10).
  it("prefixes a formula cell with an apostrophe", async () => {
    await client.query("UPDATE goals SET title = '=HYPERLINK(1)' WHERE id = $1", [records.goal]);
    await client.query(`INSERT INTO daily_checkins (date, member_id, "by", at) VALUES ('2026-12-01', $1, $1, now())`, [
      team.member.member,
    ]);
    await client.query(
      `INSERT INTO checkin_entries (date, member_id, item_id, health, note, item_kind, "by", at, updated_at)
       VALUES ('2026-12-01', $1, $2, 'risk', $3, 'task', $1, now(), now())`,
      [team.member.member, records.item, `@{${team.admin.member}} +1 late`],
    );
    const goals = (await requestAs(team.member.user, "GET", "/api/export/goals.csv")).body;
    expect(goals).toContain(`${records.goal},'=HYPERLINK(1),`);
    const checkins = (await requestAs(team.member.user, "GET", "/api/export/checkins.csv")).body;
    expect(checkins).toContain("2026-12-01,Backupmember,Backup item,risk,'@Backupadmin +1 late\r\n");
  });

  // Text starting with a tab or a carriage return is prefixed too; a negative number stays a number.
  it("prefixes tab and carriage return starts, and leaves negative numbers alone", async () => {
    await client.query("UPDATE requests SET title = $2 WHERE id = $1", [records.request, "\tTabbed"]);
    await client.query("UPDATE requests SET title = $2 WHERE id = $1", [records.demoRequest, "\r=1+1"]);
    await client.query("UPDATE goals SET metric_name = 'Leads', metric_target = -5, metric_current = -2 WHERE id = $1", [records.goal]);
    const requests = (await requestAs(team.member.user, "GET", "/api/export/requests.csv")).body;
    expect(requests).toContain(`${records.request},'\tTabbed,`);
    expect(requests).toContain(`${records.demoRequest},"'\r=1+1",`);
    const goals = (await requestAs(team.member.user, "GET", "/api/export/goals.csv")).body;
    expect(goals).toContain(",Leads,-5,-2,");
  });

  // kpis.csv waits for KPIs in slice 9; any other name is no export.
  it("answers 404 for kpis.csv and unknown exports", async () => {
    const kpis = await requestAs(team.member.user, "GET", "/api/export/kpis.csv");
    expect(kpis.statusCode).toBe(404);
    expect(kpis.json()).toEqual({ error: "kpis.csv comes with KPIs in slice 9." });
    for (const name of ["members.csv", "items.json", "items"]) {
      const unknown = await requestAs(team.member.user, "GET", `/api/export/${name}`);
      expect(unknown.statusCode).toBe(404);
      expect(unknown.json()).toEqual({ error: "No such export." });
    }
  });

  // Nobody signed in answers 401; a login with no team member answers 403.
  it("refuses callers who are not linked team members", async () => {
    expect((await requestAs(0, "GET", "/api/export/items.csv")).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "GET", "/api/export/items.csv")).statusCode).toBe(403);
  });
});

describe("trash of goals and requests", () => {
  // GET /api/trash lists deleted goals and requests next to items, with who deleted them.
  it("lists deleted items, goals and requests", async () => {
    const trash = (await requestAs(team.member.user, "GET", "/api/trash")).json();
    expect(trash).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ type: "items", id: records.deletedItem, title: "Deleted backup item", by: team.member.member }),
        expect.objectContaining({ type: "goals", id: records.deletedGoal, title: "Deleted backup goal", by: team.member.member }),
        expect.objectContaining({ type: "requests", id: records.deletedRequest, title: "Deleted backup request", by: team.member.member }),
      ]),
    );
  });

  // Ops has `goals`: the goal is back, marked changed by ops, with "Restored from trash" in its history.
  it("restores a goal with the goals permission", async () => {
    const since = new Date(Date.now() - 60 * 1000).toISOString();
    const response = await requestAs(team.ops.user, "POST", `/api/trash/goals/${records.deletedGoal}/restore`, {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const goals = (await requestAs(team.member.user, "GET", "/api/goals")).json();
    expect(goals).toContainEqual(expect.objectContaining({ id: records.deletedGoal, updatedBy: team.ops.member }));
    const history = (await requestAs(team.member.user, "GET", `/api/history?type=goals&since=${since}`)).json();
    expect(history).toContainEqual(
      expect.objectContaining({ ref: { type: "goals", id: records.deletedGoal }, t: "Restored from trash", by: team.ops.member }),
    );
  });

  // A member without `goals` gets the goals refusal, and the goal stays in the trash.
  it("refuses to restore a goal without the goals permission", async () => {
    const response = await requestAs(team.member.user, "POST", `/api/trash/goals/${records.deletedGoal}/restore`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your role can view goals but not change them. Ask Priyanka or Amit." });
    const row = await client.query("SELECT deleted_at FROM goals WHERE id = $1", [records.deletedGoal]);
    expect(row.rows[0].deleted_at).not.toBeNull();
  });

  // A member with `pipeline` restores a request; its history says so.
  it("restores a request with the pipeline permission", async () => {
    const response = await requestAs(team.member.user, "POST", `/api/trash/requests/${records.deletedRequest}/restore`, {});
    expect(response.statusCode).toBe(200);
    const request = (await requestAs(team.member.user, "GET", `/api/requests/${records.deletedRequest}`)).json();
    expect(request.history[0]).toMatchObject({ t: "Restored from trash", by: team.member.member });
  });

  // Without `pipeline` the request delete refusal answers, and the request stays in the trash.
  it("refuses to restore a request without the pipeline permission", async () => {
    await client.query("UPDATE app_settings SET value = jsonb_set(value, '{pipeline,member}', '0') WHERE key = 'perms'");
    const response = await requestAs(team.member.user, "POST", `/api/trash/requests/${records.deletedRequest}/restore`, {});
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your role cannot delete requests. Ask Priyanka or Amit." });
    expect((await requestAs(team.member.user, "GET", `/api/requests/${records.deletedRequest}`)).statusCode).toBe(404);
  });

  // The permission is checked first: a caller who may not restore a type gets 403 even for an id not in the trash.
  it("answers 403 before 404 for a caller without the permission", async () => {
    for (const url of ["/api/trash/goals/999999999/restore", "/api/trash/items/999999999/restore", `/api/trash/goals/${records.goal}/restore`]) {
      const response = await requestAs(team.member.user, "POST", url, {});
      expect(response.statusCode, url).toBe(403);
    }
  });

  // A live goal, an unknown request and a goal deleted more than 30 days ago are not in the trash.
  it("answers 404 for what is not in the trash", async () => {
    await client.query("UPDATE goals SET deleted_at = now() - interval '31 days' WHERE id = $1", [records.deletedGoal]);
    for (const url of [`/api/trash/goals/${records.goal}/restore`, "/api/trash/requests/999999999/restore", `/api/trash/goals/${records.deletedGoal}/restore`]) {
      const response = await requestAs(team.admin.user, "POST", url, {});
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "This is not in the trash." });
    }
  });
});

describe("trash purge of goals and requests", () => {
  // A goal and a request deleted more than 30 days ago go with their comments, history, KPI links and links. Records
  // that stay lose the link to them, with a history line by no one. A recent deletion stays; a second run purges nothing.
  it("purges old deleted goals and requests and clears the links to them", async () => {
    await client.query("UPDATE goals SET deleted_at = now() - interval '31 days' WHERE id = $1", [records.deletedGoal]);
    await client.query("UPDATE goals SET deleted_at = now() - interval '29 days', deleted_by = $2 WHERE id = $1", [
      records.demoGoal,
      team.member.member,
    ]);
    await client.query("UPDATE requests SET deleted_at = now() - interval '31 days', goal_id = $2 WHERE id = $1", [
      records.deletedRequest,
      records.deletedGoal,
    ]);
    await client.query("UPDATE items SET goal_id = $2, request_id = $3 WHERE id = $1", [records.item, records.deletedGoal, records.deletedRequest]);
    await client.query("UPDATE requests SET goal_id = $2 WHERE id = $1", [records.request, records.deletedGoal]);
    const kpi = await insertReturningId("INSERT INTO kpis (name) VALUES ('Backup KPI') RETURNING id", []);
    await client.query("INSERT INTO goal_kpis (goal_id, kpi_id) VALUES ($1, $2)", [records.deletedGoal, kpi]);
    await client.query(
      `INSERT INTO comments (record_type, record_id, "by", text, mentions, kind, at)
       VALUES ('goals', $1, $3, 'Old goal note', '{}', 'comment', now()), ('requests', $2, $3, 'Old request note', '{}', 'comment', now())`,
      [records.deletedGoal, records.deletedRequest, team.member.member],
    );
    await client.query(
      "INSERT INTO attachments (record_type, record_id, kind, url, created_by) VALUES ('requests', $1, 'link', 'https://example.com', $2)",
      [records.deletedRequest, team.member.member],
    );
    const storageKey = `backups-request-${records.deletedRequest}-brief.txt`;
    await testStorage.save(storageKey, Buffer.from("the brief"));
    await client.query(
      `INSERT INTO attachments (record_type, record_id, kind, name, storage_key, size_bytes, content_type, created_by)
       VALUES ('requests', $1, 'file', 'brief.txt', $2, 9, 'text/plain', $3)`,
      [records.deletedRequest, storageKey, team.member.member],
    );
    for (const [type, id] of [["goals", records.deletedGoal], ["requests", records.deletedRequest]] as const) {
      await client.query(
        `INSERT INTO record_history (record_type, record_id, at, "by", action) VALUES ($1, $2, now(), $3, 'created')`,
        [type, id, team.member.member],
      );
    }
    const purged = await purgeTrash(db, testStorage, { error: () => {} });
    expect(purged.goals).toContain(records.deletedGoal);
    expect(purged.requests).toContain(records.deletedRequest);
    expect(purged.goals).not.toContain(records.goal);
    for (const [sql, id] of [
      ["SELECT count(*)::int AS total FROM goals WHERE id = $1", records.deletedGoal],
      ["SELECT count(*)::int AS total FROM requests WHERE id = $1", records.deletedRequest],
      ["SELECT count(*)::int AS total FROM goal_kpis WHERE goal_id = $1", records.deletedGoal],
      ["SELECT count(*)::int AS total FROM comments WHERE record_type = 'goals' AND record_id = $1", records.deletedGoal],
      ["SELECT count(*)::int AS total FROM comments WHERE record_type = 'requests' AND record_id = $1", records.deletedRequest],
      ["SELECT count(*)::int AS total FROM attachments WHERE record_type = 'requests' AND record_id = $1", records.deletedRequest],
      ["SELECT count(*)::int AS total FROM record_history WHERE record_type = 'goals' AND record_id = $1", records.deletedGoal],
      ["SELECT count(*)::int AS total FROM record_history WHERE record_type = 'requests' AND record_id = $1", records.deletedRequest],
    ] as const) {
      const rows = await client.query(sql, [id]);
      expect(rows.rows[0].total, sql).toBe(0);
    }
    expect(existsSync(join(storageFolder, storageKey))).toBe(false);
    const item = (await requestAs(team.member.user, "GET", `/api/items/${records.item}`)).json();
    expect(item).toMatchObject({ goalId: null, requestId: null });
    expect(item.history.slice(0, 2).map((line: { t: string; by: number | null }) => [line.t, line.by])).toEqual(
      expect.arrayContaining([
        [`Goal: Goal ${records.deletedGoal} → No goal`, null],
        [`Pipeline request: ${records.deletedRequest} → —`, null],
      ]),
    );
    const request = (await requestAs(team.member.user, "GET", `/api/requests/${records.request}`)).json();
    expect(request.goalId).toBeNull();
    expect(request.history[0]).toMatchObject({ t: `Goal: Goal ${records.deletedGoal} → No goal`, by: null });
    expect(purged.goals).not.toContain(records.demoGoal);
    const trash = (await requestAs(team.member.user, "GET", "/api/trash")).json();
    expect(trash).toContainEqual(expect.objectContaining({ type: "goals", id: records.demoGoal }));
    expect(await purgeTrash(db, testStorage, { error: () => {} })).toEqual({ items: [], goals: [], requests: [] });
  });

  // A request converted into an item that is purged loses the link, with a history line by no one.
  it("clears the convertedTo of a request whose item is purged", async () => {
    await client.query("UPDATE items SET deleted_at = now() - interval '31 days' WHERE id = $1", [records.deletedItem]);
    await client.query("UPDATE requests SET converted_item_id = $2, stage = 'converted' WHERE id = $1", [records.request, records.deletedItem]);
    const purged = await purgeTrash(db, testStorage, { error: () => {} });
    expect(purged.items).toContain(records.deletedItem);
    const request = (await requestAs(team.member.user, "GET", `/api/requests/${records.request}`)).json();
    expect(request.convertedTo).toBeNull();
    expect(request.history[0]).toMatchObject({ t: `Converted to: ${records.deletedItem} → —`, by: null });
  });
});

describe("POST /api/demo/trash-all", () => {
  // Every DEMO item, goal and request goes to the trash with a "deleted" history line; the item can be restored.
  it("moves every DEMO record to the trash, where it can be restored", async () => {
    const before = await client.query(
      `SELECT (SELECT count(*) FROM items WHERE demo AND deleted_at IS NULL)
         + (SELECT count(*) FROM goals WHERE demo AND deleted_at IS NULL)
         + (SELECT count(*) FROM requests WHERE demo AND deleted_at IS NULL) AS total`,
    );
    const response = await requestAs(team.admin.user, "POST", "/api/demo/trash-all", {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ trashed: Number(before.rows[0].total) });
    const trash = (await requestAs(team.member.user, "GET", "/api/trash")).json();
    expect(trash).toContainEqual(expect.objectContaining({ type: "items", id: records.demoItem, by: team.admin.member }));
    const deleted = await client.query(
      `SELECT record_type, record_id FROM record_history
       WHERE action = 'deleted' AND "by" = $1 AND record_id = ANY($2::int[]) ORDER BY record_type`,
      [team.admin.member, [records.demoItem, records.demoGoal, records.demoRequest]],
    );
    expect(deleted.rows).toEqual([
      { record_type: "goals", record_id: records.demoGoal },
      { record_type: "items", record_id: records.demoItem },
      { record_type: "requests", record_id: records.demoRequest },
    ]);
    const { collections } = await readExportAs(team.member.user);
    expect(idsOf(collections.goals)).not.toContain(records.demoGoal);
    expect(idsOf(collections.requests)).not.toContain(records.demoRequest);
    expect(idsOf(collections.items)).toContain(records.item);
    const restored = await requestAs(team.admin.user, "POST", `/api/trash/items/${records.demoItem}/restore`, {});
    expect(restored.statusCode).toBe(200);
    expect((await requestAs(team.member.user, "GET", `/api/items/${records.demoItem}`)).statusCode).toBe(200);
  });

  // A second run finds nothing left to move.
  it("moves nothing the second time", async () => {
    await requestAs(team.admin.user, "POST", "/api/demo/trash-all", {});
    expect((await requestAs(team.admin.user, "POST", "/api/demo/trash-all", {})).json()).toEqual({ trashed: 0 });
  });

  // Only an admin may (Q8): ops and members get the DEMO refusal and nothing moves.
  it("refuses everyone but an admin", async () => {
    for (const person of [team.ops, team.member]) {
      const response = await requestAs(person.user, "POST", "/api/demo/trash-all", {});
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({ error: "Only Amit can change DEMO labels." });
    }
    expect((await requestAs(0, "POST", "/api/demo/trash-all", {})).statusCode).toBe(401);
    expect((await requestAs(unlinkedUserId, "POST", "/api/demo/trash-all", {})).statusCode).toBe(403);
    const demoItem = await client.query("SELECT deleted_at FROM items WHERE id = $1", [records.demoItem]);
    expect(demoItem.rows[0].deleted_at).toBeNull();
  });

  // The body must be empty.
  it("refuses a body with fields", async () => {
    const response = await requestAs(team.admin.user, "POST", "/api/demo/trash-all", { all: true });
    expect(response.statusCode).toBe(400);
  });
});
