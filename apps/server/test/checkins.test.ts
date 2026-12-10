import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { indiaTodaySql, previousWorkDaySql } from "../src/items";
import { purgeTrash } from "../src/trash-purge";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like items.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
// "Today" is the India day of the test transaction; earlier days are written straight into checkin_entries.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; check-ins store no files.
const storage = createTestStorage();

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// India today and the work day before it, as "YYYY-MM-DD"; filled in beforeEach.
let today = "";
let yesterday = "";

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
  const email = `${name.toLowerCase()}@checkins.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the admin, owned by the given member, and returns its id.
async function createItem(owner: number, extra: object = {}): Promise<number> {
  const response = await requestAs(team.admin.user, "POST", "/api/items", { ...taskBody, owner, ...extra });
  expect(response.statusCode).toBe(201);
  return response.json().id;
}

// Creates a task owned by the member and returns its id.
async function createOwnTask(extra: object = {}): Promise<number> {
  return createItem(team.member.member, extra);
}

// Sends POST /api/checkins with the given entries as the given login.
function checkIn(userId: number, entries: object[]) {
  return requestAs(userId, "POST", "/api/checkins", { entries });
}

// Writes one check-in entry straight into the table, for a past day.
async function insertEntry(itemId: number, date: string, health: string, options: { member?: number; note?: string; blocker?: string; at?: string } = {}) {
  await client.query(
    `INSERT INTO checkin_entries (date, member_id, item_id, health, note, blocker, item_kind, "by", at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, 'task', $2, $7, $7)`,
    [date, options.member ?? team.member.member, itemId, health, options.note ?? "", options.blocker ?? "", options.at ?? `${date}T06:00:00Z`],
  );
}

// Reads the item as the API returns it.
async function readItem(id: number) {
  return (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json();
}

// Reads rows of the test database.
async function selectRows(sql: string, values: unknown[] = []) {
  return (await client.query(sql, values)).rows;
}

// Sets the check-in work days, as Settings would.
async function setWorkDays(days: number[]) {
  await client.query("UPDATE app_settings SET value = jsonb_set(value, '{days}', $1::jsonb) WHERE key = 'checkin'", [
    JSON.stringify(days),
  ]);
}

// Opens the test transaction and adds the default settings, the list value used here, and the team.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  db = wrapForTransactions(client);
  for (const key of ["perms", "checkin"] as const) {
    await client.query(
      "INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value",
      [key, JSON.stringify(defaultAppSettings[key])],
    );
  }
  await client.query(
    "INSERT INTO list_values (list, code, name) VALUES ('activityTypes', 'c_case', 'Case study') ON CONFLICT (list, code) DO NOTHING",
  );
  team.admin = await addPerson("Checkadmin", "admin");
  team.ops = await addPerson("Checkops", "ops");
  team.member = await addPerson("Checkmember", "member");
  otherMember = await addPerson("Checkother", "member");
  const days = await client.query(`SELECT ${indiaTodaySql}::text AS today, ${previousWorkDaySql(indiaTodaySql)}::text AS yesterday`);
  today = days.rows[0].today;
  yesterday = days.rows[0].yesterday;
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

describe("POST /api/checkins", () => {
  it("saves today's On track check-in of the owner, with the day row, the item's light and a history line", async () => {
    const id = await createOwnTask();
    const response = await checkIn(team.member.user, [{ itemId: id, h: "on" }]);
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.saved).toEqual([id]);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      id,
      health: "on",
      updatedBy: team.member.member,
      streak: 1,
      lastCheck: { date: today, h: "on", note: "", blocker: "", by: team.member.member },
    });
    expect(await selectRows(`SELECT date::text, member_id, "by" FROM daily_checkins WHERE member_id = $1`, [team.member.member])).toEqual([
      { date: today, member_id: team.member.member, by: team.member.member },
    ]);
    expect(await selectRows("SELECT count(*)::int AS total FROM comments WHERE record_id = $1", [id])).toEqual([{ total: 0 }]);
    const item = await readItem(id);
    expect(item.history[0]).toMatchObject({ action: "checkin", by: team.member.member, t: "Check-in: On track" });
  });

  it("writes a check-in comment and tells the people @mentioned, but sends the owner no comment notification", async () => {
    const id = await createOwnTask();
    const note = `Waiting on @{${otherMember.member}} for the copy`;
    const response = await checkIn(team.ops.user, [{ itemId: id, h: "risk", note: `  ${note}  ` }]);
    expect(response.statusCode).toBe(200);
    expect(response.json().items[0].lastCheck).toMatchObject({ h: "risk", note, blocker: "", by: team.ops.member });
    expect(
      await selectRows(`SELECT "by", text, mentions, kind, health FROM comments WHERE record_type = 'items' AND record_id = $1`, [id]),
    ).toEqual([{ by: team.ops.member, text: note, mentions: [otherMember.member], kind: "checkin", health: "risk" }]);
    expect(await selectRows("SELECT to_member, from_member, kind, text FROM notifications WHERE ref_id = $1 ORDER BY id", [id])).toEqual([
      { to_member: team.member.member, from_member: team.admin.member, kind: "assigned", text: "assigned you: Write the case study" },
      { to_member: otherMember.member, from_member: team.ops.member, kind: "mention", text: note },
    ]);
    expect((await readItem(id)).history[0].t).toBe("Check-in: At risk · Waiting on @Checkother for the copy");
    expect(await selectRows(`SELECT member_id, "by" FROM daily_checkins WHERE date = $1::date AND member_id = $2`, [today, team.ops.member])).toEqual([
      { member_id: team.ops.member, by: team.ops.member },
    ]);
  });

  it("keeps a Blocked blocker on its own comment line, and uses the note when no blocker is sent", async () => {
    const withBlocker = await createOwnTask();
    const withoutBlocker = await createOwnTask();
    const response = await checkIn(team.member.user, [
      { itemId: withBlocker, h: "blocked", note: "No logo yet", blocker: `Need @{${otherMember.member}} to send it` },
      { itemId: withoutBlocker, h: "blocked", note: "Legal review", blocker: "   " },
    ]);
    expect(response.statusCode).toBe(200);
    const comments = await selectRows("SELECT record_id, text, mentions FROM comments WHERE record_id = ANY($1::int[]) ORDER BY record_id", [
      [withBlocker, withoutBlocker],
    ]);
    expect(comments).toEqual([
      { record_id: withBlocker, text: `No logo yet\nBlocker: Need @{${otherMember.member}} to send it`, mentions: [otherMember.member] },
      { record_id: withoutBlocker, text: "Legal review", mentions: [] },
    ]);
    expect((await readItem(withBlocker)).history[0].t).toBe("Check-in: Blocked · No logo yet · Blocker: Need @Checkother to send it");
    expect((await readItem(withoutBlocker)).lastCheck).toMatchObject({ h: "blocked", note: "Legal review", blocker: "Legal review" });
    expect((await readItem(withoutBlocker)).history[0].t).toBe("Check-in: Blocked · Legal review");
    expect(await selectRows("SELECT text FROM notifications WHERE ref_id = $1 AND kind = 'mention'", [withBlocker])).toEqual([
      { text: "No logo yet" },
    ]);
  });

  it("stores no blocker for a light other than Blocked", async () => {
    const id = await createOwnTask();
    expect((await checkIn(team.member.user, [{ itemId: id, h: "late", note: "Ran over", blocker: "Ignored" }])).statusCode).toBe(200);
    expect(await selectRows("SELECT health, note, blocker FROM checkin_entries WHERE item_id = $1", [id])).toEqual([
      { health: "late", note: "Ran over", blocker: "" },
    ]);
  });

  it("replaces the caller's entry on a second check-in the same day", async () => {
    const id = await createOwnTask();
    await checkIn(team.member.user, [{ itemId: id, h: "on" }]);
    const second = await checkIn(team.member.user, [{ itemId: id, h: "risk", note: "Slipping" }]);
    expect(second.statusCode).toBe(200);
    expect(await selectRows("SELECT member_id, health, note FROM checkin_entries WHERE item_id = $1", [id])).toEqual([
      { member_id: team.member.member, health: "risk", note: "Slipping" },
    ]);
    expect(await selectRows("SELECT count(*)::int AS total FROM daily_checkins WHERE member_id = $1", [team.member.member])).toEqual([
      { total: 1 },
    ]);
    expect(second.json().items[0]).toMatchObject({ health: "risk", streak: 1, lastCheck: { h: "risk", note: "Slipping" } });
  });

  it("accepts a task that starts later", async () => {
    const id = await createOwnTask({ start: "2099-01-01" });
    expect((await checkIn(team.member.user, [{ itemId: id, h: "on" }])).statusCode).toBe(200);
  });

  it("refuses a helper, with the owner rule's message", async () => {
    const id = await createItem(otherMember.member);
    await requestAs(team.admin.user, "PATCH", `/api/items/${id}`, { helpers: [team.member.member] });
    const response = await checkIn(team.member.user, [{ itemId: id, h: "on" }]);
    expect(response.statusCode).toBe(403);
    expect(response.json().error).toBe("You can change your own work only. This belongs to Checkother. Ask Priyanka or Amit.");
  });

  it("refuses a routine with the artifact's message", async () => {
    const id = await createOwnTask({ kind: "routine" });
    const response = await checkIn(team.member.user, [{ itemId: id, h: "on" }]);
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("Routines are ticked in the Work plan checklist, not checked in.");
  });

  it("refuses archived, done, dropped, deleted and unknown items", async () => {
    const archived = await createOwnTask();
    const done = await createOwnTask();
    const dropped = await createOwnTask();
    const deleted = await createOwnTask();
    await client.query("UPDATE items SET archived = true WHERE id = $1", [archived]);
    await client.query("UPDATE items SET status = 'done' WHERE id = $1", [done]);
    await client.query("UPDATE items SET status = 'dropped' WHERE id = $1", [dropped]);
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [deleted]);
    for (const itemId of [archived, done, dropped, deleted, 2147483647]) {
      const response = await checkIn(team.member.user, [{ itemId, h: "on" }]);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe("Only open projects and tasks can be checked in.");
    }
  });

  it("requires a note unless the light is On track, naming the light", async () => {
    const id = await createOwnTask();
    const cases = [
      [{ itemId: id, h: "risk" }, "Add a comment for At risk."],
      [{ itemId: id, h: "late", note: "   " }, "Add a comment for Late."],
      [{ itemId: id, h: "blocked", blocker: "" }, "Add a comment for Blocked."],
    ] as const;
    for (const [entry, message] of cases) {
      const response = await checkIn(team.member.user, [entry]);
      expect(response.statusCode).toBe(400);
      expect(response.json().error).toBe(message);
    }
  });

  it("refuses bad bodies: no entries, more than 200, a repeated item, a huge id, a long note or an unknown field", async () => {
    const id = await createOwnTask();
    const tooMany = Array.from({ length: 201 }, (_, index) => ({ itemId: index + 1, h: "on" }));
    const bodies = [
      { entries: [] },
      { entries: tooMany },
      { entries: [{ itemId: id, h: "on" }, { itemId: id, h: "risk", note: "x" }] },
      { entries: [{ itemId: 2147483648, h: "on" }] },
      { entries: [{ itemId: id, h: "risk", note: "x".repeat(20001) }] },
      { entries: [{ itemId: id, h: "green" }] },
      { entries: [{ itemId: id, h: "on", date: "2026-01-01" }] },
      { entries: [{ itemId: id, h: "on" }], date: "2026-01-01" },
    ];
    for (const body of bodies) {
      const response = await requestAs(team.member.user, "POST", "/api/checkins", body);
      expect(response.statusCode).toBe(400);
    }
    expect((await requestAs(team.member.user, "POST", "/api/checkins", bodies[2])).json().error).toBe("entries: Send each item once.");
    expect((await requestAs(team.member.user, "POST", "/api/checkins", bodies[1])).json().error).toBe(
      "entries: Check in at most 200 items at a time.",
    );
    expect(await selectRows("SELECT count(*)::int AS total FROM checkin_entries WHERE item_id = $1", [id])).toEqual([{ total: 0 }]);
  });

  it("saves nothing when one entry is refused, and answers the first refusal", async () => {
    const own = await createOwnTask();
    const routine = await createOwnTask({ kind: "routine" });
    const others = await createItem(otherMember.member);
    const response = await checkIn(team.member.user, [
      { itemId: own, h: "risk", note: `Ping @{${otherMember.member}}` },
      { itemId: others, h: "on" },
      { itemId: routine, h: "on" },
    ]);
    expect(response.statusCode).toBe(403);
    expect(await selectRows("SELECT count(*)::int AS total FROM checkin_entries WHERE item_id = $1", [own])).toEqual([{ total: 0 }]);
    expect(await selectRows("SELECT count(*)::int AS total FROM daily_checkins WHERE member_id = $1", [team.member.member])).toEqual([
      { total: 0 },
    ]);
    expect(await selectRows("SELECT count(*)::int AS total FROM comments WHERE record_id = $1", [own])).toEqual([{ total: 0 }]);
    expect(await selectRows("SELECT count(*)::int AS total FROM notifications WHERE ref_id = $1 AND kind = 'mention'", [own])).toEqual([
      { total: 0 },
    ]);
    const item = await readItem(own);
    expect(item.health).toBeNull();
    expect(item.history.map((line: { action: string }) => line.action)).toEqual(["created"]);
  });
});

describe("lastCheck and streak", () => {
  it("counts the work days in a row back from the latest entry, skipping the weekend", async () => {
    const id = await createOwnTask();
    await insertEntry(id, "2026-11-04", "on");
    await insertEntry(id, "2026-11-05", "on");
    await insertEntry(id, "2026-11-06", "risk", { note: "Late copy" });
    await insertEntry(id, "2026-11-09", "on", { note: "Back on track" });
    expect((await readItem(id)).streak).toBe(4);
    expect((await readItem(id)).lastCheck).toEqual({
      date: "2026-11-09", h: "on", note: "Back on track", blocker: "", by: team.member.member, at: "2026-11-09T06:00:00.000Z",
    });
  });

  it("stops at a missing work day, counts a Saturday entry as 1 and continues from the Friday before it", async () => {
    const gap = await createOwnTask();
    await insertEntry(gap, "2026-11-04", "on");
    await insertEntry(gap, "2026-11-06", "on");
    const saturday = await createOwnTask();
    await insertEntry(saturday, "2026-11-05", "on");
    await insertEntry(saturday, "2026-11-06", "on");
    await insertEntry(saturday, "2026-11-07", "late", { note: "Weekend push" });
    const none = await createOwnTask();
    const items = (await requestAs(team.member.user, "GET", "/api/items")).json() as { id: number; streak: number; lastCheck: unknown }[];
    // Finds one listed item by id.
    const find = (id: number) => items.find((item) => item.id === id)!;
    expect(find(gap).streak).toBe(1);
    expect(find(saturday).streak).toBe(3);
    expect(find(none)).toMatchObject({ streak: 0, lastCheck: null });
  });

  it("follows the work days in the check-in settings", async () => {
    const id = await createOwnTask();
    await insertEntry(id, "2026-11-06", "on");
    await insertEntry(id, "2026-11-09", "on");
    await setWorkDays([1, 2, 3, 4, 5, 6]);
    expect((await readItem(id)).streak).toBe(1);
    await insertEntry(id, "2026-11-07", "on");
    expect((await readItem(id)).streak).toBe(3);
  });

  it("takes the latest entry of the latest day, whoever wrote it, and is in a PATCH answer", async () => {
    const id = await createOwnTask();
    await insertEntry(id, "2026-11-06", "risk", { note: "Late", at: "2026-11-06T12:00:00Z" });
    await insertEntry(id, "2026-11-06", "on", { member: team.ops.member, at: "2026-11-06T05:00:00Z" });
    const response = await requestAs(team.member.user, "PATCH", `/api/items/${id}`, { title: "Renamed" });
    expect(response.json().lastCheck).toMatchObject({ date: "2026-11-06", h: "risk", by: team.member.member });
    expect(response.json().streak).toBe(1);
  });
});

describe("POST /api/checkins/same-as-yesterday", () => {
  it("copies yesterday's light for the caller's open items, with the note and blocker rules and no mentions", async () => {
    const risk = await createOwnTask();
    await insertEntry(risk, yesterday, "on", { member: team.ops.member, at: `${yesterday}T03:00:00Z` });
    await insertEntry(risk, yesterday, "risk", { note: `Waiting on @{${otherMember.member}}`, at: `${yesterday}T09:00:00Z` });
    const onTrack = await createOwnTask();
    await insertEntry(onTrack, yesterday, "on", { note: "Drafted it" });
    const blocked = await createOwnTask();
    await insertEntry(blocked, yesterday, "blocked", { note: "No access" });
    const response = await requestAs(team.member.user, "POST", "/api/checkins/same-as-yesterday", {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ saved: [risk, onTrack, blocked] });
    expect(
      await selectRows(
        `SELECT item_id, member_id, health, note, blocker FROM checkin_entries WHERE date = $1::date AND item_id = ANY($2::int[]) ORDER BY item_id`,
        [today, [risk, onTrack, blocked]],
      ),
    ).toEqual([
      { item_id: risk, member_id: team.member.member, health: "risk", note: `Waiting on @{${otherMember.member}}`, blocker: "" },
      { item_id: onTrack, member_id: team.member.member, health: "on", note: "", blocker: "" },
      { item_id: blocked, member_id: team.member.member, health: "blocked", note: "No access", blocker: "No access" },
    ]);
    expect(await selectRows("SELECT count(*)::int AS total FROM notifications WHERE ref_id = $1 AND kind = 'mention'", [risk])).toEqual([
      { total: 0 },
    ]);
    expect(await selectRows("SELECT kind, health FROM comments WHERE record_id = $1", [risk])).toEqual([{ kind: "checkin", health: "risk" }]);
    const item = await readItem(blocked);
    expect(item).toMatchObject({ health: "blocked", lastCheck: { date: today, h: "blocked" } });
    expect(item.streak).toBe(2);
    expect(item.history[0].t).toBe("Check-in: Blocked · No access");
    expect((await requestAs(team.member.user, "POST", "/api/checkins/same-as-yesterday", {})).json()).toEqual({ saved: [] });
  });

  it("skips items checked in today, with no entry yesterday, not the caller's, closed, starting later, or with no note", async () => {
    const checkedInToday = await createOwnTask();
    await insertEntry(checkedInToday, yesterday, "on");
    await checkIn(team.ops.user, [{ itemId: checkedInToday, h: "on" }]);
    const olderOnly = await createOwnTask();
    await client.query(
      `INSERT INTO checkin_entries (date, member_id, item_id, health, item_kind, "by", at, updated_at)
       VALUES (${previousWorkDaySql("$2::date")}, $1, $3, 'on', 'task', $1, now(), now())`,
      [team.member.member, yesterday, olderOnly],
    );
    const helped = await createItem(otherMember.member);
    await requestAs(team.admin.user, "PATCH", `/api/items/${helped}`, { helpers: [team.member.member] });
    await insertEntry(helped, yesterday, "on");
    const notMine = await createItem(otherMember.member);
    await insertEntry(notMine, yesterday, "on");
    const done = await createOwnTask();
    await insertEntry(done, yesterday, "on");
    await client.query("UPDATE items SET status = 'done' WHERE id = $1", [done]);
    const later = await createOwnTask({ start: "2099-01-01" });
    await insertEntry(later, yesterday, "on");
    const noNote = await createOwnTask();
    await insertEntry(noNote, yesterday, "risk");
    const deleted = await createOwnTask();
    await insertEntry(deleted, yesterday, "on");
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [deleted]);
    const response = await requestAs(team.member.user, "POST", "/api/checkins/same-as-yesterday", {});
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ saved: [] });
    expect(await selectRows("SELECT count(*)::int AS total FROM daily_checkins WHERE member_id = $1", [team.member.member])).toEqual([
      { total: 0 },
    ]);
  });

  it("refuses a body with fields", async () => {
    expect((await requestAs(team.member.user, "POST", "/api/checkins/same-as-yesterday", { date: today })).statusCode).toBe(400);
  });
});

describe("GET /api/checkins", () => {
  it("returns every member's check-ins in the range, leaving out entries of deleted items", async () => {
    const kept = await createOwnTask();
    const removed = await createOwnTask();
    await checkIn(team.member.user, [
      { itemId: kept, h: "risk", note: "Slow" },
      { itemId: removed, h: "on" },
    ]);
    const others = await createItem(otherMember.member);
    await checkIn(team.ops.user, [{ itemId: others, h: "on" }]);
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [removed]);
    const response = await requestAs(otherMember.user, "GET", `/api/checkins?from=${today}&to=${today}`);
    expect(response.statusCode).toBe(200);
    const mine = response.json().filter((checkin: { member: number }) => [team.member.member, team.ops.member].includes(checkin.member));
    expect(mine).toEqual([
      {
        date: today, member: Math.min(team.ops.member, team.member.member), by: Math.min(team.ops.member, team.member.member),
        at: expect.any(String), entries: expect.any(Array),
      },
      {
        date: today, member: Math.max(team.ops.member, team.member.member), by: Math.max(team.ops.member, team.member.member),
        at: expect.any(String), entries: expect.any(Array),
      },
    ]);
    const memberCheckin = mine.find((checkin: { member: number }) => checkin.member === team.member.member);
    expect(memberCheckin.entries).toEqual([{ itemId: kept, h: "risk", note: "Slow", blocker: "", kind: "task", at: expect.any(String) }]);
  });

  it("refuses a missing, invalid, reversed or too long range", async () => {
    const urls = [
      "/api/checkins",
      "/api/checkins?from=2026-11-01",
      "/api/checkins?from=2026-11-31&to=2026-12-01",
      "/api/checkins?from=2026-12-02&to=2026-12-01",
      "/api/checkins?from=2026-10-01&to=2026-12-03",
    ];
    for (const url of urls) {
      expect((await requestAs(team.member.user, "GET", url)).statusCode).toBe(400);
    }
    expect((await requestAs(team.member.user, "GET", "/api/checkins?from=2026-10-01&to=2026-12-03")).json().error).toBe(
      "from and to must be at most 62 days apart.",
    );
    expect((await requestAs(team.member.user, "GET", "/api/checkins?from=2026-10-01&to=2026-12-02")).statusCode).toBe(200);
  });
});

describe("trash purge", () => {
  it("deletes the purged item's check-in entries and keeps the day rows", async () => {
    const id = await createOwnTask();
    await checkIn(team.member.user, [{ itemId: id, h: "on" }]);
    await client.query("UPDATE items SET deleted_at = now() - interval '31 days' WHERE id = $1", [id]);
    const purged = await purgeTrash(db, storage, { error: () => {} });
    expect(purged.items).toContain(id);
    expect(await selectRows("SELECT count(*)::int AS total FROM checkin_entries WHERE item_id = $1", [id])).toEqual([{ total: 0 }]);
    expect(await selectRows("SELECT count(*)::int AS total FROM daily_checkins WHERE member_id = $1", [team.member.member])).toEqual([
      { total: 1 },
    ]);
  });
});
