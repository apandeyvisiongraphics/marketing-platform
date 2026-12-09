import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMemberId = 0;

// A valid create body: the fields the "+ New request" modal always sends.
const requestBody = { title: "Product video for the trade show", priority: "high" };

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
  const email = `${name.toLowerCase()}@requests.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    [name, email, role, active, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Adds a request as the given login and returns it as the API answered.
async function createRequestAs(userId: number, body: object = requestBody) {
  const response = await requestAs(userId, "POST", "/api/requests", body);
  expect(response.statusCode).toBe(201);
  return response.json();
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

// The notifications about a request sent to this test's team, ignoring the other admins in the local database,
// sorted by recipient then kind.
async function readNotificationsToTeam(requestId: number) {
  const teamIds = [team.admin.member, team.ops.member, team.member.member, otherMemberId];
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = 'requests' AND ref_id = $1 ORDER BY id",
    [requestId],
  );
  return result.rows
    .filter((row) => teamIds.includes(row.to_member))
    .sort((first, second) => first.to_member - second.to_member || first.kind.localeCompare(second.kind));
}

// Reads the history rows written about a request, oldest first.
async function readHistory(requestId: number) {
  const result = await client.query(
    `SELECT "by", action, field, old_value, new_value FROM record_history
     WHERE record_type = 'requests' AND record_id = $1 ORDER BY id`,
    [requestId],
  );
  return result.rows;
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
    `INSERT INTO list_values (list, code, name) VALUES ('requestTypes', 'video', 'Video'), ('brands', 'vg', 'Vision Graphics'),
       ('salespeople', 'sp_ravi', 'Ravi')
     ON CONFLICT (list, code) DO NOTHING`,
  );
  team.admin = await addPerson("Requestadmin", "admin");
  team.ops = await addPerson("Requestops", "ops");
  team.member = await addPerson("Requestmember", "member");
  otherMemberId = (await addPerson("Requestother", "member")).member;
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

describe("POST /api/requests", () => {
  // A member adds a request: stage new, entered by hand, numbered by the server, with every sent field saved.
  it("adds a request with the server's defaults", async () => {
    const created = await createRequestAs(team.member.user, {
      ...requestBody,
      reqType: "video",
      brand: "vg",
      requester: " Ravi (sales) ",
      account: "Coca-Cola",
      neededBy: "2026-12-31",
      assignee: team.ops.member,
      goalId: "_adhoc",
      purpose: "Show the new press",
      details: "60 seconds",
    });
    expect(created).toMatchObject({
      title: "Product video for the trade show",
      reqType: "video",
      stage: "new",
      brand: "vg",
      priority: "high",
      salesperson: null,
      requester: "Ravi (sales)",
      account: "Coca-Cola",
      neededBy: "2026-12-31",
      assignee: team.ops.member,
      goalId: "_adhoc",
      purpose: "Show the new press",
      details: "60 seconds",
      brief: null,
      convertedTo: null,
      source: "manual",
      externalRef: null,
      deliverableUrl: null,
      completedAt: null,
      completedOn: null,
      demo: false,
      attachmentCount: 0,
      commentCount: 0,
      createdBy: team.member.member,
      updatedBy: team.member.member,
    });
    expect(Number.isInteger(created.num)).toBe(true);
  });

  // Two requests get different numbers from the sequence; the optional fields default to empty or null.
  it("numbers each request from the sequence", async () => {
    const first = await createRequestAs(team.member.user);
    const second = await createRequestAs(team.member.user, { title: "Landing page", priority: "low" });
    expect(second.num).toBeGreaterThan(first.num);
    expect(second).toMatchObject({ goalId: null, purpose: "", details: "", assignee: null, reqType: null });
  });

  // Admins and the assignee are told about a new request, and people @named in the details get a mention;
  // the person who added it is never told.
  it("notifies the admins, the assignee and the people mentioned", async () => {
    const details = `Ask @{${otherMemberId}} for the logo`;
    const created = await createRequestAs(team.ops.user, { ...requestBody, assignee: team.member.member, details });
    expect(await readNotificationsToTeam(created.id)).toEqual([
      { to_member: team.admin.member, from_member: team.ops.member, kind: "request", text: `new request: ${requestBody.title}` },
      { to_member: team.member.member, from_member: team.ops.member, kind: "request", text: `new request: ${requestBody.title}` },
      { to_member: otherMemberId, from_member: team.ops.member, kind: "mention", text: details },
    ]);
  });

  // A "created" history line is written, shown as the artifact's "Request added".
  it("writes the created history line", async () => {
    const created = await createRequestAs(team.member.user);
    expect(await readHistory(created.id)).toEqual([
      { by: team.member.member, action: "created", field: null, old_value: null, new_value: null },
    ]);
    const detail = (await requestAs(team.member.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history.map((line: { t: string }) => line.t)).toEqual(["Request added"]);
  });

  // Bad input answers 400 in the "<field>: <message>" style and adds nothing.
  it.each([
    [{ ...requestBody, title: "  " }, "title: Say what is needed first."],
    [{ ...requestBody, title: "x".repeat(301) }, "title: Keep it under 300 characters."],
    [{ title: "No priority" }, "priority: Invalid option: expected one of \"urgent\"|\"high\"|\"medium\"|\"low\""],
    [{ ...requestBody, requester: "x".repeat(201) }, "requester: Keep it under 200 characters."],
    [{ ...requestBody, details: "x".repeat(20001) }, "details: Keep it under 20000 characters."],
    [{ ...requestBody, goalId: "none" }, "goalId: Pick a goal, or Ad hoc / business as usual."],
    [{ ...requestBody, goalId: 2147483000 }, "goalId: No goal has this id."],
    [{ ...requestBody, stage: "done" }, 'Unrecognized key: "stage"'],
    [{ ...requestBody, assignee: 99999999999 }, "assignee: Too big: expected number to be <=2147483647"],
    [{ ...requestBody, reqType: "nothing" }, "reqType: This code is not in the requestTypes list."],
    [{ ...requestBody, brand: "nothing" }, "brand: This code is not in the brands list."],
    [{ ...requestBody, assignee: 2147483000 }, "assignee: No active team member has this id."],
  ])("refuses bad input %#", async (body, error) => {
    const before = await client.query("SELECT count(*)::int AS total FROM requests");
    const response = await requestAs(team.member.user, "POST", "/api/requests", body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    const after = await client.query("SELECT count(*)::int AS total FROM requests");
    expect(after.rows[0].total).toBe(before.rows[0].total);
  });

  // A member without `pipeline` may still add requests (everyone may add, SPEC:597).
  it("lets a member without pipeline add a request", async () => {
    await denyMembers("pipeline");
    await createRequestAs(team.member.user);
  });
});

describe("GET /api/requests and GET /api/requests/:id", () => {
  // The list holds every stage, in creation order; the detail adds the links, files and history.
  it("lists requests and reads one with its history", async () => {
    const first = await createRequestAs(team.member.user);
    const second = await createRequestAs(team.member.user, { title: "Brochure", priority: "low" });
    await requestAs(team.ops.user, "PATCH", `/api/requests/${second.id}`, { stage: "declined" });
    const list = (await requestAs(team.member.user, "GET", "/api/requests")).json();
    const ids = list.map((request: { id: number }) => request.id);
    expect(ids.indexOf(first.id)).toBeLessThan(ids.indexOf(second.id));
    expect(list.find((request: { id: number }) => request.id === second.id).stage).toBe("declined");
    const detail = await requestAs(team.member.user, "GET", `/api/requests/${second.id}`);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ id: second.id, attachments: [] });
    expect(detail.json().history.map((line: { t: string }) => line.t)).toEqual(["Stage: New → Declined", "Request added"]);
  });

  // A malformed id answers 400, an unknown one 404, with the request messages.
  it("answers 400 for a bad id and 404 for an unknown one", async () => {
    for (const url of ["/api/requests/abc", "/api/requests/0", "/api/requests/99999999999"]) {
      const response = await requestAs(team.member.user, "GET", url);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The request id must be a whole number." });
    }
    const unknown = await requestAs(team.member.user, "GET", "/api/requests/999999999");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Request not found." });
  });
});

describe("PATCH /api/requests/:id", () => {
  // Only the sent fields change; the others keep their values. Each change writes one history line.
  it("changes only the sent fields and writes history", async () => {
    const created = await createRequestAs(team.member.user, { ...requestBody, account: "Coca-Cola", reqType: "video" });
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, {
      title: "Trade show video",
      salesperson: "sp_ravi",
      reqType: "video",
      deliverableUrl: "https://drive.example.com/video",
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      title: "Trade show video",
      salesperson: "sp_ravi",
      account: "Coca-Cola",
      reqType: "video",
      priority: "high",
      deliverableUrl: "https://drive.example.com/video",
      updatedBy: team.member.member,
    });
    const history = await readHistory(created.id);
    expect(history.slice(1)).toEqual([
      { by: team.member.member, action: "updated", field: "title", old_value: requestBody.title, new_value: "Trade show video" },
      { by: team.member.member, action: "updated", field: "salesperson", old_value: null, new_value: "sp_ravi" },
      {
        by: team.member.member,
        action: "updated",
        field: "deliverableUrl",
        old_value: null,
        new_value: "https://drive.example.com/video",
      },
    ]);
    const detail = (await requestAs(team.member.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history.slice(0, 3).map((line: { t: string }) => line.t)).toEqual([
      "Deliverable link: — → https://drive.example.com/video",
      "Salesperson: — → Ravi",
      `Title: ${requestBody.title} → Trade show video`,
    ]);
  });

  // Moving to Delivered sets completedAt once; a later move keeps it.
  it("sets completedAt when the stage moves to Delivered", async () => {
    const created = await createRequestAs(team.member.user);
    const delivered = (await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { stage: "done" })).json();
    expect(delivered.completedAt).not.toBeNull();
    await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { stage: "review" });
    const again = (await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { stage: "done" })).json();
    expect(again.completedAt).toBe(delivered.completedAt);
  });

  // A date in completedOn sets completedAt when empty; clearing completedOn clears it.
  it("sets and clears completedAt with completedOn", async () => {
    const created = await createRequestAs(team.member.user);
    const completed = (await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { completedOn: "2026-12-01" })).json();
    expect(completed).toMatchObject({ completedOn: "2026-12-01" });
    expect(completed.completedAt).not.toBeNull();
    const cleared = (await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { completedOn: null })).json();
    expect(cleared).toMatchObject({ completedOn: null, completedAt: null });
    const detail = (await requestAs(team.ops.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history.slice(0, 2).map((line: { t: string }) => line.t)).toEqual(["Completed on: cleared", "Completed on: 2026-12-01"]);
  });

  // A move to Delivered sets only completedAt; clearing Completed on (completedOn: null) still clears it and writes history.
  it("clears completedAt set by Delivered when completedOn is cleared", async () => {
    const created = await createRequestAs(team.member.user);
    const delivered = (await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { stage: "done" })).json();
    expect(delivered).toMatchObject({ completedOn: null });
    expect(delivered.completedAt).not.toBeNull();
    const cleared = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { completedOn: null });
    expect(cleared.statusCode).toBe(200);
    expect(cleared.json()).toMatchObject({ completedOn: null, completedAt: null });
    expect((await readHistory(created.id)).at(-1)).toEqual({
      by: team.ops.member,
      action: "updated",
      field: "completedOn",
      old_value: null,
      new_value: null,
    });
    const detail = (await requestAs(team.ops.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history[0].t).toBe("Completed on: cleared");
  });

  // Resending a list code that is unchanged is accepted even when the code has since left its list.
  it("accepts an unchanged code that is no longer in its list", async () => {
    await client.query("INSERT INTO list_values (list, code, name) VALUES ('requestTypes', 'old_type', 'Old type') ON CONFLICT DO NOTHING");
    const created = await createRequestAs(team.member.user, { ...requestBody, reqType: "old_type" });
    await client.query("DELETE FROM list_values WHERE list = 'requestTypes' AND code = 'old_type'");
    const response = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { reqType: "old_type", title: "Renamed" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ reqType: "old_type", title: "Renamed" });
  });

  // completedAt is the server's: sending it is bad input.
  it("refuses completedAt in the body", async () => {
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { completedAt: "2026-12-01T00:00:00Z" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'Unrecognized key: "completedAt"; Send at least one field to change.' });
  });

  // An assignee change by someone with `reassign` tells the new assignee and writes history.
  it("tells a new assignee", async () => {
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { assignee: team.member.member });
    expect(response.json().assignee).toBe(team.member.member);
    const assigned = (await readNotificationsToTeam(created.id)).filter((row) => row.kind === "assigned");
    expect(assigned).toEqual([
      { to_member: team.member.member, from_member: team.ops.member, kind: "assigned", text: `assigned you the request: ${requestBody.title}` },
    ]);
    const detail = (await requestAs(team.ops.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history[0].t).toBe("Assigned to: Not assigned → Requestmember");
  });

  // People newly @named in the details are told; people already named are not told again.
  it("tells people newly mentioned in the details", async () => {
    const created = await createRequestAs(team.member.user, { ...requestBody, details: `For @{${team.ops.member}}` });
    const details = `For @{${team.ops.member}} and @{${otherMemberId}}`;
    await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { details });
    const mentions = (await readNotificationsToTeam(created.id)).filter((row) => row.kind === "mention");
    expect(mentions.map((row) => row.to_member)).toEqual([team.ops.member, otherMemberId]);
    expect(mentions[1].text).toBe(details);
  });

  // The goal can be Ad hoc or no goal, saved through is_ad_hoc.
  it("sets and clears the Ad hoc goal", async () => {
    const created = await createRequestAs(team.member.user);
    expect((await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { goalId: "_adhoc" })).json().goalId).toBe("_adhoc");
    expect((await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { goalId: null })).json().goalId).toBeNull();
  });

  // A request is added with a real goal and moved to another one (slice 6 brief, decision 4): goal_id and is_ad_hoc
  // change together, and history names both goals by their titles.
  it("adds a request with a goal and changes the goal", async () => {
    const firstGoal = await addGoal("Grow trade show leads");
    const secondGoal = await addGoal("Launch the new press");
    const created = await createRequestAs(team.member.user, { ...requestBody, goalId: firstGoal });
    expect(created.goalId).toBe(firstGoal);
    await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { goalId: "_adhoc" });
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { goalId: secondGoal });
    expect(response.json().goalId).toBe(secondGoal);
    const stored = await client.query("SELECT is_ad_hoc, goal_id FROM requests WHERE id = $1", [created.id]);
    expect(stored.rows[0]).toEqual({ is_ad_hoc: false, goal_id: secondGoal });
    const detail = (await requestAs(team.member.user, "GET", `/api/requests/${created.id}`)).json();
    expect(detail.history[0].t).toBe("Goal: Ad hoc / business as usual → Launch the new press");
  });

  // A deleted goal is refused like an unknown one, and nothing is written.
  it("refuses a deleted goal", async () => {
    const goalId = await addGoal("Old goal");
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [goalId]);
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { goalId });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "goalId: No goal has this id." });
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // A value equal to the stored one is not a change: nothing is written and no permission beyond `pipeline` is needed.
  it("writes nothing for an unchanged value", async () => {
    const created = await createRequestAs(team.member.user, { ...requestBody, assignee: team.ops.member });
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { assignee: team.ops.member, priority: "high" });
    expect(response.statusCode).toBe(200);
    expect(response.json().updatedAt).toBe(created.updatedAt);
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // A member without `pipeline` (turned off in app_settings.perms) cannot change a request.
  it("refuses a member without pipeline", async () => {
    const created = await createRequestAs(team.member.user);
    await denyMembers("pipeline");
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { stage: "review" });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your role cannot change pipeline requests. Ask Priyanka or Amit." });
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // An assignee change without `reassign` is refused first, even for someone without `pipeline`.
  it("refuses an assignee change without reassign", async () => {
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { assignee: team.member.member });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can assign requests." });
    await denyMembers("pipeline");
    const withoutPipeline = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { assignee: null, title: "x" });
    expect(withoutPipeline.json()).toEqual({ error: "Your role cannot change pipeline requests. Ask Priyanka or Amit." });
    const assignWithoutPipeline = await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { assignee: otherMemberId });
    expect(assignWithoutPipeline.json()).toEqual({ error: "Only Priyanka or Amit can assign requests." });
  });

  // The DEMO label is admin only, as on items.
  it("lets only an admin change the DEMO label", async () => {
    const created = await createRequestAs(team.member.user);
    const asOps = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, { demo: true });
    expect(asOps.statusCode).toBe(403);
    expect(asOps.json()).toEqual({ error: "Only Amit can change DEMO labels." });
    const asAdmin = await requestAs(team.admin.user, "PATCH", `/api/requests/${created.id}`, { demo: true });
    expect(asAdmin.json().demo).toBe(true);
  });

  // Bad input answers 400 and changes nothing.
  it.each([
    [{}, "Send at least one field to change."],
    [{ deliverableUrl: "javascript:alert(1)" }, "deliverableUrl: Enter a link that starts with http:// or https://."],
    [{ stage: "finished" }, 'stage: Invalid option: expected one of "new"|"review"|"accepted"|"hold"|"converted"|"done"|"declined"'],
    [{ brief: "x".repeat(20001) }, "brief: Keep it under 20000 characters."],
    [{ salesperson: "nobody" }, "salesperson: This code is not in the salespeople list."],
    [{ convertedTo: 3 }, 'Unrecognized key: "convertedTo"; Send at least one field to change.'],
  ])("refuses bad input %#", async (body, error) => {
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.ops.user, "PATCH", `/api/requests/${created.id}`, body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error });
    expect(await readHistory(created.id)).toHaveLength(1);
  });

  // A malformed id answers 400 and an unknown one 404.
  it("answers 400 for a bad id and 404 for an unknown one", async () => {
    const badId = await requestAs(team.ops.user, "PATCH", "/api/requests/99999999999", { title: "x" });
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({ error: "The request id must be a whole number." });
    const unknown = await requestAs(team.ops.user, "PATCH", "/api/requests/999999999", { title: "x" });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Request not found." });
  });
});

describe("DELETE /api/requests/:id", () => {
  // A delete hides the request from the list and the detail, refuses later changes, and writes "Moved to trash".
  it("soft deletes a request", async () => {
    const created = await createRequestAs(team.member.user);
    const response = await requestAs(team.member.user, "DELETE", `/api/requests/${created.id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const list = (await requestAs(team.member.user, "GET", "/api/requests")).json();
    expect(list.some((request: { id: number }) => request.id === created.id)).toBe(false);
    const detail = await requestAs(team.member.user, "GET", `/api/requests/${created.id}`);
    expect(detail.statusCode).toBe(404);
    expect(detail.json()).toEqual({ error: "Request not found." });
    expect((await requestAs(team.member.user, "PATCH", `/api/requests/${created.id}`, { title: "x" })).statusCode).toBe(404);
    expect((await requestAs(team.member.user, "DELETE", `/api/requests/${created.id}`)).statusCode).toBe(404);
    const row = await client.query("SELECT deleted_by, deleted_at IS NOT NULL AS deleted FROM requests WHERE id = $1", [created.id]);
    expect(row.rows[0]).toEqual({ deleted_by: team.member.member, deleted: true });
    expect((await readHistory(created.id)).at(-1)).toMatchObject({ action: "deleted", by: team.member.member });
  });

  // A member without `pipeline` cannot delete; a malformed id answers 400.
  it("refuses a member without pipeline and a bad id", async () => {
    const created = await createRequestAs(team.member.user);
    await denyMembers("pipeline");
    const response = await requestAs(team.member.user, "DELETE", `/api/requests/${created.id}`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your role cannot delete requests. Ask Priyanka or Amit." });
    const badId = await requestAs(team.ops.user, "DELETE", "/api/requests/abc");
    expect(badId.statusCode).toBe(400);
    expect(badId.json()).toEqual({ error: "The request id must be a whole number." });
  });
});

describe("GET /api/legacy/requests/:legacyId", () => {
  // An imported request is found by its old artifact id; a deleted or unknown one answers 404.
  it("finds a request by its old id", async () => {
    const created = await createRequestAs(team.member.user);
    await client.query("UPDATE requests SET legacy_id = 'rq-test-legacy' WHERE id = $1", [created.id]);
    const found = await requestAs(team.member.user, "GET", "/api/legacy/requests/rq-test-legacy");
    expect(found.json()).toEqual({ type: "requests", id: created.id });
    await requestAs(team.ops.user, "DELETE", `/api/requests/${created.id}`);
    const deleted = await requestAs(team.member.user, "GET", "/api/legacy/requests/rq-test-legacy");
    expect(deleted.statusCode).toBe(404);
    expect(deleted.json()).toEqual({ error: "No record has this old id." });
  });
});

describe("request routes and account states", () => {
  // Unlinked and removed members are refused on every request route, even with a valid login.
  it.each([
    ["GET", "/api/requests", undefined],
    ["GET", "/api/requests/1", undefined],
    ["POST", "/api/requests", requestBody],
    ["PATCH", "/api/requests/1", { title: "Changed" }],
    ["DELETE", "/api/requests/1", undefined],
    ["GET", "/api/legacy/requests/rq-1", undefined],
  ] as const)("refuses unlinked and inactive accounts on %s %s", async (method, url, payload) => {
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@requests.test') RETURNING id");
    const inactive = await addPerson("Requestgone", "member", false);
    const asUnlinked = await requestAs(Number(unlinked.rows[0].id), method, url, payload);
    expect(asUnlinked.statusCode).toBe(403);
    expect(asUnlinked.json()).toEqual({ error: "No team member is linked to this email." });
    const asInactive = await requestAs(inactive.user, method, url, payload);
    expect(asInactive.statusCode).toBe(403);
    expect(asInactive.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});
