import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like goals.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test and the records commented on; filled with their new ids in beforeEach.
const team = {
  admin: { user: 0, member: 0 },
  owner: { user: 0, member: 0 },
  member: { user: 0, member: 0 },
  other: { user: 0, member: 0 },
};
let inactiveMemberId = 0;
const records = { item: 0, goal: 0, request: 0 };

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
  const email = `${name.toLowerCase()}@comments.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, $3, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Runs one SQL statement on the test transaction and returns the first column of the first row as a number.
async function insertReturningId(sql: string, values: unknown[]): Promise<number> {
  const result = await client.query(sql, values);
  return Number(result.rows[0].id);
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Posts a comment as the given login and returns it as the API answered.
async function postCommentAs(userId: number, type: string, id: number, text: string) {
  const response = await requestAs(userId, "POST", "/api/comments", { ref: { type, id }, text });
  expect(response.statusCode).toBe(201);
  return response.json();
}

// Reads the notifications written about a record, oldest first.
async function readNotifications(type: string, id: number) {
  const result = await client.query(
    "SELECT to_member, from_member, kind, text FROM notifications WHERE ref_type = $1 AND ref_id = $2 ORDER BY id",
    [type, id],
  );
  return result.rows;
}

// Opens the test transaction and adds the default app settings, the team, and one item, goal and request.
// The item and goal are owned by `owner`; the request is assigned to `owner`.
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
  team.admin = await addPerson("Commentadmin", "admin");
  team.owner = await addPerson("Commentowner", "member");
  team.member = await addPerson("Commentmember", "member");
  team.other = await addPerson("Commentother", "member");
  inactiveMemberId = await insertReturningId(
    "INSERT INTO team_members (name, role, active) VALUES ('Commentgone', 'member', false) RETURNING id",
    [],
  );
  records.item = await insertReturningId(
    "INSERT INTO items (kind, title, owner_id, sort_order) VALUES ('task', 'Comment item', $1, 0) RETURNING id",
    [team.owner.member],
  );
  records.goal = await insertReturningId(
    "INSERT INTO goals (title, owner_id, sort_order) VALUES ('Comment goal', $1, 0) RETURNING id",
    [team.owner.member],
  );
  records.request = await insertReturningId(
    "INSERT INTO requests (title, assignee_id, sort_order) VALUES ('Comment request', $1, 0) RETURNING id",
    [team.owner.member],
  );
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

describe("POST /api/comments", () => {
  // A comment is saved with the trimmed text, kind comment and no light, and the owner is told (legacy addComment).
  it("adds a comment to an item and tells its owner", async () => {
    const comment = await postCommentAs(team.member.user, "items", records.item, "  Looks good  ");
    expect(comment).toMatchObject({
      ref: { type: "items", id: records.item },
      by: team.member.member,
      text: "Looks good",
      mentions: [],
      kind: "comment",
      h: null,
    });
    expect(await readNotifications("items", records.item)).toEqual([
      { to_member: team.owner.member, from_member: team.member.member, kind: "comment", text: "Looks good" },
    ]);
  });

  // Goals tell their owner and requests their assignee, with the record type in the notification.
  it("adds comments to a goal and a request and tells the owner and the assignee", async () => {
    await postCommentAs(team.member.user, "goals", records.goal, "Goal note");
    await postCommentAs(team.member.user, "requests", records.request, "Request note");
    expect(await readNotifications("goals", records.goal)).toEqual([
      { to_member: team.owner.member, from_member: team.member.member, kind: "comment", text: "Goal note" },
    ]);
    expect(await readNotifications("requests", records.request)).toEqual([
      { to_member: team.owner.member, from_member: team.member.member, kind: "comment", text: "Request note" },
    ]);
  });

  // Mentions keep active members only, each once; the mentioned get "mention" and the owner, being mentioned, gets no
  // "comment". The inactive member and the author are never told.
  it("stores and notifies the mentioned active members, and does not tell a mentioned owner twice", async () => {
    const text = `@{${team.other.member}} and @{${team.owner.member}} and @{${team.other.member}} @{${inactiveMemberId}} @{${team.member.member}}`;
    const comment = await postCommentAs(team.member.user, "items", records.item, text);
    expect(comment.mentions).toEqual([team.other.member, team.owner.member, team.member.member]);
    const told = await readNotifications("items", records.item);
    expect(told.map((row) => [row.to_member, row.kind])).toEqual(
      expect.arrayContaining([
        [team.other.member, "mention"],
        [team.owner.member, "mention"],
      ]),
    );
    expect(told).toHaveLength(2);
  });

  // A request's assignee who is @named gets only the mention, not also a comment notification.
  it("tells a mentioned request assignee once, with a mention", async () => {
    await postCommentAs(team.member.user, "requests", records.request, `Over to you @{${team.owner.member}}`);
    const told = await readNotifications("requests", records.request);
    expect(told.map((row) => [row.to_member, row.kind])).toEqual([[team.owner.member, "mention"]]);
  });

  // The owner commenting on their own record is not told about it.
  it("does not tell the author about their own comment", async () => {
    await postCommentAs(team.owner.user, "items", records.item, "My own note");
    expect(await readNotifications("items", records.item)).toEqual([]);
  });

  // An owner who was removed from the team is not told.
  it("does not tell an inactive owner", async () => {
    await client.query("UPDATE items SET owner_id = $1 WHERE id = $2", [inactiveMemberId, records.item]);
    await postCommentAs(team.member.user, "items", records.item, "Anyone there?");
    expect(await readNotifications("items", records.item)).toEqual([]);
  });

  // The notification text is the comment cut to 600 characters.
  it("cuts the notification text to 600 characters", async () => {
    await postCommentAs(team.member.user, "items", records.item, "a".repeat(700));
    const [notification] = await readNotifications("items", records.item);
    expect(notification.text).toHaveLength(600);
  });

  // A deleted or unknown record answers the record's own "not found" and nothing is written.
  it("answers 404 for a deleted or unknown record", async () => {
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [records.goal]);
    const answers = [];
    for (const ref of [
      { type: "goals", id: records.goal },
      { type: "items", id: 2147483647 },
      { type: "requests", id: 2147483647 },
    ]) {
      const response = await requestAs(team.member.user, "POST", "/api/comments", { ref, text: "Hi" });
      answers.push([response.statusCode, response.json()]);
    }
    expect(answers).toEqual([
      [404, { error: "Goal not found." }],
      [404, { error: "Item not found." }],
      [404, { error: "Request not found." }],
    ]);
    const saved = await client.query("SELECT 1 FROM comments WHERE record_type = 'goals' AND record_id = $1", [records.goal]);
    expect(saved.rows).toEqual([]);
  });

  // Empty text, a bad record type, a huge id or an unknown field answer 400.
  it("refuses bad input with 400", async () => {
    const ref = { type: "items", id: records.item };
    const empty = await requestAs(team.member.user, "POST", "/api/comments", { ref, text: "   " });
    expect(empty.statusCode).toBe(400);
    expect(empty.json()).toEqual({ error: "text: Write a comment first." });
    const tooLong = await requestAs(team.member.user, "POST", "/api/comments", { ref, text: "a".repeat(20001) });
    expect(tooLong.statusCode).toBe(400);
    for (const payload of [
      { ref: { type: "updates", id: records.item }, text: "Hi" },
      { ref: { type: "items", id: 2147483648 }, text: "Hi" },
      { ref: { type: "items", id: records.item }, text: "Hi", kind: "ai" },
    ]) {
      expect((await requestAs(team.member.user, "POST", "/api/comments", payload)).statusCode).toBe(400);
    }
  });

  // commentCount on the item counts the new comment and drops again after a delete.
  it("keeps the item's commentCount right after a post and a delete", async () => {
    const comment = await postCommentAs(team.member.user, "items", records.item, "Counted");
    expect((await requestAs(team.member.user, "GET", `/api/items/${records.item}`)).json().commentCount).toBe(1);
    await requestAs(team.member.user, "DELETE", `/api/comments/${comment.id}`);
    expect((await requestAs(team.member.user, "GET", `/api/items/${records.item}`)).json().commentCount).toBe(0);
  });
});

describe("comment route access", () => {
  // The three comment routes, each with a body that would otherwise be accepted.
  const routes = [
    ["GET", () => `/api/comments?type=items&id=${records.item}`, undefined],
    ["POST", () => "/api/comments", () => ({ ref: { type: "items", id: records.item }, text: "Hi" })],
    ["DELETE", () => "/api/comments/1", undefined],
  ] as const;

  // Nobody signed in gets 401.
  it.each(routes)("refuses a signed-out caller on %s with 401", async (method, url, payload) => {
    const response = await buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url: url(), payload: payload?.() });
    expect(response.statusCode).toBe(401);
  });

  // A login no team member is linked to gets 403, reads included, and nothing is saved.
  it.each(routes)("refuses an unlinked account on %s with 403", async (method, url, payload) => {
    const unlinked = await insertReturningId("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@comments.test') RETURNING id", []);
    const response = await requestAs(unlinked, method, url(), payload?.());
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
    const saved = await client.query("SELECT 1 FROM comments WHERE record_type = 'items' AND record_id = $1", [records.item]);
    expect(saved.rows).toEqual([]);
  });
});

describe("GET /api/comments", () => {
  // Every kind is listed, newest first, and only the asked record's comments.
  it("lists the record's comments newest first, check-in notes included", async () => {
    await client.query(
      `INSERT INTO comments (record_type, record_id, "by", text, kind, health, at)
       VALUES ('items', $1, $2, 'Check-in note', 'checkin', 'risk', now() - interval '1 hour')`,
      [records.item, team.owner.member],
    );
    const newer = await postCommentAs(team.member.user, "items", records.item, "Newer");
    await postCommentAs(team.member.user, "goals", records.goal, "Another record");
    const response = await requestAs(team.other.user, "GET", `/api/comments?type=items&id=${records.item}`);
    expect(response.statusCode).toBe(200);
    const listed = response.json();
    expect(listed.map((comment: { text: string }) => comment.text)).toEqual(["Newer", "Check-in note"]);
    expect(listed[0]).toEqual(newer);
    expect(listed[1]).toMatchObject({ kind: "checkin", h: "risk", by: team.owner.member });
  });

  // Both type and id are required and checked.
  it("refuses a missing or bad type or id with 400", async () => {
    for (const url of [
      "/api/comments",
      "/api/comments?type=items",
      `/api/comments?id=${records.item}`,
      "/api/comments?type=items&id=99999999999",
      "/api/comments?type=items&id=1e3",
      "/api/comments?type=items&id=0x10",
      "/api/comments?type=items&id=%205",
      "/api/comments?type=updates&id=1",
    ]) {
      expect((await requestAs(team.member.user, "GET", url)).statusCode).toBe(400);
    }
  });

  // A deleted record's comments cannot be read.
  it("answers 404 for a deleted request", async () => {
    await client.query("UPDATE requests SET deleted_at = now() WHERE id = $1", [records.request]);
    const response = await requestAs(team.member.user, "GET", `/api/comments?type=requests&id=${records.request}`);
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Request not found." });
  });
});

describe("DELETE /api/comments/:id", () => {
  // The author deletes their comment for good.
  it("lets the author delete their comment", async () => {
    const comment = await postCommentAs(team.member.user, "items", records.item, "Mine");
    const response = await requestAs(team.member.user, "DELETE", `/api/comments/${comment.id}`);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true });
    const left = await client.query("SELECT 1 FROM comments WHERE id = $1", [comment.id]);
    expect(left.rows).toEqual([]);
  });

  // An admin deletes anyone's comment, check-in notes too (Q24).
  it("lets an admin delete anyone's comment, a check-in note included", async () => {
    const checkin = await insertReturningId(
      `INSERT INTO comments (record_type, record_id, "by", text, kind, at) VALUES ('items', $1, $2, 'Note', 'checkin', now()) RETURNING id`,
      [records.item, team.owner.member],
    );
    expect((await requestAs(team.admin.user, "DELETE", `/api/comments/${checkin}`)).statusCode).toBe(200);
  });

  // Another member is refused and the comment stays.
  it("refuses another member with 403", async () => {
    const comment = await postCommentAs(team.member.user, "goals", records.goal, "Not yours");
    const response = await requestAs(team.other.user, "DELETE", `/api/comments/${comment.id}`);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only the author or an admin can delete this comment." });
    const left = await client.query("SELECT 1 FROM comments WHERE id = $1", [comment.id]);
    expect(left.rows).toHaveLength(1);
  });

  // An unknown comment, or one on a deleted record, answers 404.
  it("answers 404 for an unknown comment or one on a deleted record", async () => {
    const unknown = await requestAs(team.admin.user, "DELETE", "/api/comments/999999999");
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Comment not found." });
    const comment = await postCommentAs(team.member.user, "items", records.item, "On a deleted item");
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [records.item]);
    expect((await requestAs(team.member.user, "DELETE", `/api/comments/${comment.id}`)).statusCode).toBe(404);
  });

  // An id that is not a positive whole number PostgreSQL can store answers 400.
  it("refuses a bad id with 400", async () => {
    for (const id of ["abc", "0", "99999999999"]) {
      const response = await requestAs(team.admin.user, "DELETE", `/api/comments/${id}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The comment id must be a whole number." });
    }
  });
});
