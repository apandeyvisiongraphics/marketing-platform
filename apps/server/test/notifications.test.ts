import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { cleanUpNotifications } from "../src/notifications";
import { createTestStorage } from "./test-storage";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const testStorage = createTestStorage();

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like comments.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The team of every test; filled with their new ids in beforeEach.
const team = {
  me: { user: 0, member: 0 },
  other: { user: 0, member: 0 },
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
async function addPerson(name: string) {
  const email = `${name.toLowerCase()}@notifications.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, user_id) VALUES ($1, $2, 'member', $3) RETURNING id",
    [name, email, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// The parts of a test notification that differ between tests; the rest has a default.
type TestNotification = { to: number; from?: number | null; kind?: string; read?: boolean; ageDays?: number; text?: string };

// Writes one notification straight into the table, `ageDays` days old, and returns its id.
async function addNotification(notification: TestNotification): Promise<number> {
  const result = await client.query(
    `INSERT INTO notifications (to_member, from_member, kind, ref_type, ref_id, text, read, at)
     VALUES ($1, $2, $3, 'items', 7, $4, $5, now() - $6::int * interval '1 day') RETURNING id`,
    [
      notification.to,
      notification.from ?? null,
      notification.kind ?? "mention",
      notification.text ?? "Hello",
      notification.read ?? false,
      notification.ageDays ?? 0,
    ],
  );
  return Number(result.rows[0].id);
}

// Tells which of the given notification ids are still in the table.
async function findRemainingIds(ids: number[]): Promise<number[]> {
  const result = await client.query("SELECT id FROM notifications WHERE id = ANY($1::int[]) ORDER BY id", [ids]);
  return result.rows.map((row) => Number(row.id));
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Lists my notifications with the given query and returns their ids in the order the API answered.
async function listMyNotificationIds(query: string): Promise<number[]> {
  const response = await requestAs(team.me.user, "GET", `/api/notifications${query}`);
  expect(response.statusCode).toBe(200);
  return response.json().map((notification: { id: number }) => notification.id);
}

// Opens the test transaction and adds the default app settings, which signing in reads (an empty database has
// none), and the two members.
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
  team.me = await addPerson("Inboxme");
  team.other = await addPerson("Inboxother");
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

describe("GET /api/notifications", () => {
  // Only the caller's notifications come back, newest first, with every field of the contract; a server job's has
  // no sender.
  it("lists only my notifications, newest first", async () => {
    const older = await addNotification({ to: team.me.member, from: team.other.member, ageDays: 2, text: "Older" });
    const newer = await addNotification({ to: team.me.member, from: null, kind: "review", read: true, text: "Newer" });
    await addNotification({ to: team.other.member, from: team.me.member });
    const response = await requestAs(team.me.user, "GET", "/api/notifications");
    expect(response.statusCode).toBe(200);
    const notifications = response.json();
    expect(notifications.map((notification: { id: number }) => notification.id)).toEqual([newer, older]);
    expect(notifications[1]).toEqual({
      id: older,
      to: team.me.member,
      from: team.other.member,
      kind: "mention",
      ref: { type: "items", id: 7 },
      text: "Older",
      read: false,
      at: expect.any(String),
    });
    expect(notifications[0]).toMatchObject({ from: null, kind: "review", read: true });
  });

  // unread=true keeps the unread ones and kind keeps one kind; both together keep both rules.
  it("filters by unread and by kind", async () => {
    const unreadMention = await addNotification({ to: team.me.member, kind: "mention" });
    const readMention = await addNotification({ to: team.me.member, kind: "mention", read: true });
    const unreadComment = await addNotification({ to: team.me.member, kind: "comment" });
    expect(await listMyNotificationIds("?unread=true")).toEqual([unreadComment, unreadMention]);
    expect(await listMyNotificationIds("?kind=mention")).toEqual([readMention, unreadMention]);
    expect(await listMyNotificationIds("?unread=true&kind=mention")).toEqual([unreadMention]);
  });

  // A kind that is not one of the five, an unread other than "true" or an unknown key answers 400.
  it("refuses a bad query with 400", async () => {
    const badKind = await requestAs(team.me.user, "GET", "/api/notifications?kind=spam");
    expect(badKind.statusCode).toBe(400);
    expect(badKind.json().error).toMatch(/^kind: /);
    for (const url of ["/api/notifications?unread=yes", "/api/notifications?colour=red"]) {
      expect((await requestAs(team.me.user, "GET", url)).statusCode).toBe(400);
    }
  });
});

describe("POST /api/notifications/:id/read", () => {
  // The recipient marks their notification read and gets it back.
  it("marks my notification read", async () => {
    const id = await addNotification({ to: team.me.member });
    const response = await requestAs(team.me.user, "POST", `/api/notifications/${id}/read`, {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id, to: team.me.member, read: true });
    const saved = await client.query("SELECT read FROM notifications WHERE id = $1", [id]);
    expect(saved.rows[0].read).toBe(true);
  });

  // Another member's notification answers the same 404 as an unknown one and stays unread.
  it("answers 404 for another member's or an unknown notification", async () => {
    const theirs = await addNotification({ to: team.other.member });
    for (const id of [theirs, 999999999]) {
      const response = await requestAs(team.me.user, "POST", `/api/notifications/${id}/read`, {});
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "Notification not found." });
    }
    const saved = await client.query("SELECT read FROM notifications WHERE id = $1", [theirs]);
    expect(saved.rows[0].read).toBe(false);
  });

  // An id that is not a positive whole number PostgreSQL can store answers 400.
  it("refuses a bad id with 400", async () => {
    for (const id of ["abc", "0", "99999999999"]) {
      const response = await requestAs(team.me.user, "POST", `/api/notifications/${id}/read`, {});
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({ error: "The notification id must be a whole number." });
    }
  });

  // A body with fields answers 400 and nothing is marked.
  it("refuses a body with fields", async () => {
    const id = await addNotification({ to: team.me.member });
    const response = await requestAs(team.me.user, "POST", `/api/notifications/${id}/read`, { read: false });
    expect(response.statusCode).toBe(400);
    const saved = await client.query("SELECT read FROM notifications WHERE id = $1", [id]);
    expect(saved.rows[0].read).toBe(false);
  });
});

describe("POST /api/notifications/read-all", () => {
  // Marks all my unread ones read, counting them, and deletes only my read ones older than 30 days: my newer read
  // ones and other members' old read ones stay, and other members' unread ones stay unread.
  it("marks mine read and deletes only my old read notifications", async () => {
    const myUnread = await addNotification({ to: team.me.member });
    const myOtherUnread = await addNotification({ to: team.me.member, kind: "comment" });
    const myOldRead = await addNotification({ to: team.me.member, read: true, ageDays: 31 });
    const myNewerRead = await addNotification({ to: team.me.member, read: true, ageDays: 29 });
    const theirOldRead = await addNotification({ to: team.other.member, read: true, ageDays: 31 });
    const theirUnread = await addNotification({ to: team.other.member });
    const response = await requestAs(team.me.user, "POST", "/api/notifications/read-all", {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ marked: 2 });
    const all = [myUnread, myOtherUnread, myOldRead, myNewerRead, theirOldRead, theirUnread];
    expect(await findRemainingIds(all)).toEqual(all.filter((id) => id !== myOldRead));
    const unread = await client.query("SELECT id FROM notifications WHERE id = ANY($1::int[]) AND NOT read", [all]);
    expect(unread.rows.map((row) => Number(row.id))).toEqual([theirUnread]);
  });

  // With nothing unread it marks none.
  it("answers marked 0 when nothing is unread", async () => {
    const response = await requestAs(team.me.user, "POST", "/api/notifications/read-all", {});
    expect(response.json()).toEqual({ marked: 0 });
  });

  // A body with fields answers 400.
  it("refuses a body with fields", async () => {
    const response = await requestAs(team.me.user, "POST", "/api/notifications/read-all", { everyone: true });
    expect(response.statusCode).toBe(400);
  });
});

describe("notification cleanup job", () => {
  // Deletes every member's read notifications older than 30 days and keeps unread old ones and newer read ones;
  // a second run deletes nothing more. Old read rows already in the local database are cleared first (rolled back
  // at the end), so the counts are only this test's.
  it("deletes old read notifications only, and is safe to run twice", async () => {
    await client.query("DELETE FROM notifications WHERE read AND at < now() - interval '30 days'");
    const myOldRead = await addNotification({ to: team.me.member, read: true, ageDays: 31 });
    const theirOldRead = await addNotification({ to: team.other.member, read: true, ageDays: 40 });
    const oldUnread = await addNotification({ to: team.me.member, ageDays: 31 });
    const newerRead = await addNotification({ to: team.other.member, read: true, ageDays: 29 });
    const all = [myOldRead, theirOldRead, oldUnread, newerRead];
    expect(await cleanUpNotifications(db)).toBe(2);
    expect(await findRemainingIds(all)).toEqual([oldUnread, newerRead]);
    expect(await cleanUpNotifications(db)).toBe(0);
    expect(await findRemainingIds(all)).toEqual([oldUnread, newerRead]);
  });
});

describe("notification routes sign-in", () => {
  // Each notification route with its method and body.
  const routes = [
    ["GET", "/api/notifications", undefined],
    ["POST", "/api/notifications/1/read", {}],
    ["POST", "/api/notifications/read-all", {}],
  ] as const;

  // Nobody signed in gets 401.
  it.each(routes)("refuses a signed-out caller on %s %s with 401", async (method, url, payload) => {
    const response = await buildApp({ db, devAuth: true, storage: testStorage }).inject({ method, url, payload });
    expect(response.statusCode).toBe(401);
  });

  // A login no team member is linked to gets 403, and nothing is marked.
  it.each(routes)("refuses an unlinked account on %s %s with 403", async (method, url, payload) => {
    const unread = await addNotification({ to: team.me.member });
    const unlinked = await client.query("INSERT INTO users (name, email) VALUES ('Nobody', 'nobody@notifications.test') RETURNING id");
    const response = await requestAs(Number(unlinked.rows[0].id), method, url, payload);
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
    const saved = await client.query("SELECT read FROM notifications WHERE id = $1", [unread]);
    expect(saved.rows[0].read).toBe(false);
  });
});
