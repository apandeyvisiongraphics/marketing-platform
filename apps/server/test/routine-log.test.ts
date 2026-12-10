import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { indiaTodaySql } from "../src/items";
import { purgeTrash } from "../src/trash-purge";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like checkins.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
// Routines are made a year old by setting created_at, so past periods can be ticked.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; the routine log stores no files.
const storage = createTestStorage();

// The team of every test, by role; filled with their new ids in beforeEach.
const team = { admin: { user: 0, member: 0 }, ops: { user: 0, member: 0 }, member: { user: 0, member: 0 } };
let otherMember = { user: 0, member: 0 };

// India today as "YYYY-MM-DD"; filled in beforeEach.
let today = "";

// A valid create body: an Ad hoc weekly routine with an activity type.
const routineBody = { kind: "routine", title: "Post the weekly report", goalId: "_adhoc", actType: "c_case", cadence: "weekly" };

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
  const email = `${name.toLowerCase()}@routine-log.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Creates an item as the admin, owned by the member, made a year ago, and returns its id.
async function createOldItem(extra: object = {}): Promise<number> {
  const response = await requestAs(team.admin.user, "POST", "/api/items", { ...routineBody, owner: team.member.member, ...extra });
  expect(response.statusCode).toBe(201);
  const id = response.json().id;
  await client.query("UPDATE items SET created_at = created_at - interval '400 days' WHERE id = $1", [id]);
  return id;
}

// Ticks one period of an item as the given login.
function tick(userId: number, id: number | string, periodKey: string, s: string) {
  return requestAs(userId, "PUT", `/api/items/${id}/log/${encodeURIComponent(periodKey)}`, { s });
}

// The day a number of days after (or before, when negative) a "YYYY-MM-DD" day.
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The Monday of the week a "YYYY-MM-DD" day falls in.
function findMonday(day: string): string {
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

// The "YYYY-Qn" quarter a day falls in.
function findQuarter(day: string): string {
  return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
}

// Reads rows of the test database.
async function selectRows(sql: string, values: unknown[] = []) {
  return (await client.query(sql, values)).rows;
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
  team.admin = await addPerson("Routineadmin", "admin");
  team.ops = await addPerson("Routineops", "ops");
  team.member = await addPerson("Routinemember", "member");
  otherMember = await addPerson("Routineother", "member");
  today = (await client.query(`SELECT ${indiaTodaySql}::text AS today`)).rows[0].today;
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

describe("PUT /api/items/:id/log/:periodKey", () => {
  it("ticks this week of the owner's weekly routine and answers with the entry", async () => {
    const id = await createOldItem();
    const key = `W${findMonday(today)}`;
    const response = await tick(team.member.user, id, key, "done");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ periodKey: key, s: "done", by: team.member.member, at: expect.any(String) });
    const rows = await selectRows(`SELECT state, "by", updated_at IS NOT NULL AS has_updated_at FROM routine_log WHERE item_id = $1`, [id]);
    expect(rows).toEqual([{ state: "done", by: team.member.member, has_updated_at: true }]);
    expect(await selectRows("SELECT updated_by FROM items WHERE id = $1", [id])).toEqual([{ updated_by: team.member.member }]);
  });

  it("accepts a valid key of each cadence and refuses keys of another form or that do not exist", async () => {
    const lastYear = String(Number(today.slice(0, 4)) - 1);
    const cases: [string, string[], string[]][] = [
      ["daily", [today, addDays(today, -3)], [`${lastYear}-02-30`, `W${findMonday(today)}`, today.slice(0, 7), "2026-1-05"]],
      ["weekly", [`W${findMonday(today)}`, `W${addDays(findMonday(today), -7)}`], [`W${addDays(findMonday(today), -6)}`, findMonday(today), "W2026-13-01"]],
      ["monthly", [today.slice(0, 7), `${lastYear}-12`], [`${lastYear}-13`, `${lastYear}-00`, today, findQuarter(today)]],
      ["quarterly", [findQuarter(today), `${lastYear}-Q4`], [`${lastYear}-Q5`, `${lastYear}-Q0`, today.slice(0, 7)]],
    ];
    for (const [cadence, validKeys, invalidKeys] of cases) {
      const id = await createOldItem({ cadence });
      for (const key of validKeys) expect((await tick(team.member.user, id, key, "skip")).statusCode, `${cadence} ${key}`).toBe(200);
      for (const key of invalidKeys) {
        const response = await tick(team.member.user, id, key, "done");
        expect(response.statusCode, `${cadence} ${key}`).toBe(400);
        expect(response.json().error).toBe("periodKey: This is not a period of the routine's cadence.");
      }
    }
  });

  it("refuses a future period", async () => {
    const id = await createOldItem({ cadence: "daily" });
    const response = await tick(team.member.user, id, addDays(today, 1), "done");
    expect(response.statusCode).toBe(400);
    expect(response.json().error).toBe("periodKey: This period has not started yet.");
    const weekly = await createOldItem();
    expect((await tick(team.member.user, weekly, `W${addDays(findMonday(today), 7)}`, "done")).statusCode).toBe(400);
  });

  it("refuses a period before the one the routine was created in, and accepts the creation period", async () => {
    const response = await requestAs(team.admin.user, "POST", "/api/items", { ...routineBody, cadence: "monthly", owner: team.member.member });
    const id = response.json().id;
    const created = (await selectRows("SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS day FROM items WHERE id = $1", [id]))[0].day;
    expect((await tick(team.member.user, id, created.slice(0, 7), "done")).statusCode).toBe(200);
    const before = await tick(team.member.user, id, addDays(`${created.slice(0, 7)}-01`, -1).slice(0, 7), "done");
    expect(before.statusCode).toBe(400);
    expect(before.json().error).toBe("periodKey: The routine did not exist in this period.");
  });

  it("refuses an item that is not a routine, an archived routine and a deleted one", async () => {
    const task = await createOldItem({ kind: "task", cadence: null });
    const notRoutine = await tick(team.member.user, task, today, "done");
    expect(notRoutine.statusCode).toBe(400);
    expect(notRoutine.json().error).toBe("Only routines are ticked.");
    const archived = await createOldItem();
    await client.query("UPDATE items SET archived = true WHERE id = $1", [archived]);
    expect((await tick(team.member.user, archived, `W${findMonday(today)}`, "done")).statusCode).toBe(400);
    const deleted = await createOldItem();
    await client.query("UPDATE items SET deleted_at = now() WHERE id = $1", [deleted]);
    const response = await tick(team.member.user, deleted, `W${findMonday(today)}`, "done");
    expect(response.statusCode).toBe(404);
    expect(response.json().error).toBe("Item not found.");
  });

  it("ticks a paused routine, as in the artifact", async () => {
    const id = await createOldItem();
    await client.query("UPDATE items SET active = false WHERE id = $1", [id]);
    expect((await tick(team.member.user, id, `W${findMonday(today)}`, "done")).statusCode).toBe(200);
  });

  it("refuses a helper and another member with the owner's name, and writes nothing", async () => {
    const id = await createOldItem();
    await requestAs(team.admin.user, "PATCH", `/api/items/${id}`, { helpers: [otherMember.member] });
    const helper = await tick(otherMember.user, id, `W${findMonday(today)}`, "done");
    expect(helper.statusCode).toBe(403);
    expect(helper.json().error).toBe("You can change your own work only. This belongs to Routinemember. Ask Priyanka or Amit.");
    const stranger = await addPerson("Routinestranger", "member");
    expect((await tick(stranger.user, id, `W${findMonday(today)}`, "done")).statusCode).toBe(403);
    expect(await selectRows("SELECT * FROM routine_log WHERE item_id = $1", [id])).toEqual([]);
  });

  it("lets ops with editOthers tick a member's routine", async () => {
    const id = await createOldItem();
    const response = await tick(team.ops.user, id, `W${findMonday(today)}`, "doing");
    expect(response.statusCode).toBe(200);
    expect(response.json().by).toBe(team.ops.member);
  });

  it("replaces the state of a period that was ticked before, and stores To do as a row", async () => {
    const id = await createOldItem();
    const key = `W${findMonday(today)}`;
    await tick(team.member.user, id, key, "done");
    await tick(team.ops.user, id, key, "skip");
    await tick(team.member.user, id, key, "todo");
    const rows = await selectRows(`SELECT period_key, state, "by" FROM routine_log WHERE item_id = $1`, [id]);
    expect(rows).toEqual([{ period_key: key, state: "todo", by: team.member.member }]);
  });

  it("writes the artifact's history text for each cadence", async () => {
    const monday = findMonday(today);
    const weekly = await createOldItem();
    await tick(team.member.user, weekly, `W${monday}`, "done");
    const monthly = await createOldItem({ cadence: "monthly" });
    const lastYear = String(Number(today.slice(0, 4)) - 1);
    await tick(team.member.user, monthly, `${lastYear}-12`, "doing");
    const quarterly = await createOldItem({ cadence: "quarterly" });
    await tick(team.member.user, quarterly, findQuarter(today), "skip");
    const daily = await createOldItem({ cadence: "daily" });
    await tick(team.member.user, daily, monday, "todo");
    // Reads the newest history line of an item.
    const latestText = async (id: number) => (await requestAs(team.admin.user, "GET", `/api/items/${id}`)).json().history[0].t;
    const weekLabel = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${monday}T00:00:00Z`));
    expect(await latestText(weekly)).toBe(`Week of ${weekLabel}: Done`);
    expect(await latestText(monthly)).toBe(`December ${lastYear}: In progress`);
    expect(await latestText(quarterly)).toBe(`Q${findQuarter(today).slice(6)} ${today.slice(0, 4)}: Skipped`);
    expect(await latestText(daily)).toBe(`Monday, ${weekLabel}: To do`);
  });

  it("refuses a huge or malformed id and a bad state with 400", async () => {
    const id = await createOldItem();
    expect((await tick(team.member.user, "99999999999", today, "done")).statusCode).toBe(400);
    expect((await tick(team.member.user, "abc", today, "done")).statusCode).toBe(400);
    expect((await tick(team.member.user, id, `W${findMonday(today)}`, "missed")).statusCode).toBe(400);
  });
});

describe("Item.log and Item.commentCount", () => {
  it("lists a routine's log, oldest period first, and counts comments, in the list and the detail answers", async () => {
    const id = await createOldItem();
    const thisWeek = `W${findMonday(today)}`;
    const lastWeek = `W${addDays(findMonday(today), -7)}`;
    await tick(team.member.user, id, thisWeek, "done");
    await tick(team.member.user, id, lastWeek, "skip");
    await client.query(
      "INSERT INTO comments (record_type, record_id, \"by\", text, at) VALUES ('items', $1, $2, 'Hi', now()), ('items', $1, $2, 'Again', now())",
      [id, team.admin.member],
    );
    const expected = [
      { periodKey: lastWeek, s: "skip", by: team.member.member, at: expect.any(String) },
      { periodKey: thisWeek, s: "done", by: team.member.member, at: expect.any(String) },
    ];
    const detail = (await requestAs(team.member.user, "GET", `/api/items/${id}`)).json();
    expect(detail.log).toEqual(expected);
    expect(detail.commentCount).toBe(2);
    const listed = (await requestAs(team.member.user, "GET", "/api/items")).json().find((item: { id: number }) => item.id === id);
    expect(listed.log).toEqual(expected);
    expect(listed.commentCount).toBe(2);
  });

  it("gives other kinds an empty log and a zero comment count", async () => {
    const task = await createOldItem({ kind: "task", cadence: null });
    const detail = (await requestAs(team.member.user, "GET", `/api/items/${task}`)).json();
    expect(detail.log).toEqual([]);
    expect(detail.commentCount).toBe(0);
  });
});

describe("trash purge", () => {
  it("deletes the purged routine's log rows", async () => {
    const id = await createOldItem();
    await tick(team.member.user, id, `W${findMonday(today)}`, "done");
    await client.query("UPDATE items SET deleted_at = now() - interval '31 days' WHERE id = $1", [id]);
    expect((await purgeTrash(db, storage, { error: () => {} })).items).toContain(id);
    expect(await selectRows("SELECT count(*)::int AS total FROM routine_log WHERE item_id = $1", [id])).toEqual([{ total: 0 }]);
  });
});
