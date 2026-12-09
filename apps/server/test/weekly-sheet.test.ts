import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { indiaTodaySql } from "../src/items";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like routine-log.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; the weekly sheet stores no files.
const storage = createTestStorage();

// The people of every test; filled with their new ids in beforeEach.
let admin = { user: 0, member: 0 };
let sheetMember = { user: 0, member: 0 };
let viewer = { user: 0, member: 0 };

// India today and this week's Monday as "YYYY-MM-DD"; filled in beforeEach.
let today = "";
let monday = "";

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
  const email = `${name.toLowerCase()}@weekly-sheet.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Sends one request as the given login to a fresh app on the test database.
function requestAs(userId: number, method: "GET" | "POST" | "DELETE", url: string, payload?: object) {
  return buildApp({ db, devAuth: true, storage }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Downloads a member's sheet as the viewer, with an optional query.
function downloadSheet(memberId: number | string, query = "") {
  return requestAs(viewer.user, "GET", `/api/members/${memberId}/weekly-sheet.html${query}`);
}

// Creates an item as the admin, owned by the sheet's member, then sets the given columns directly. Returns its id.
async function addItem(body: object, columns: Record<string, unknown> = {}): Promise<number> {
  const response = await requestAs(admin.user, "POST", "/api/items", { goalId: "_adhoc", actType: "c_case", owner: sheetMember.member, ...body });
  expect(response.statusCode).toBe(201);
  const id = Number(response.json().id);
  for (const [column, value] of Object.entries(columns)) {
    await client.query(`UPDATE items SET ${column} = $2 WHERE id = $1`, [id, value]);
  }
  return id;
}

// Adds a goal with the given title and returns its id.
async function addGoal(title: string): Promise<number> {
  const result = await client.query("INSERT INTO goals (title, sort_order) VALUES ($1, 0) RETURNING id", [title]);
  return Number(result.rows[0].id);
}

// Saves a check-in day of the sheet's member, with one entry note on an item.
async function addCheckin(date: string, itemId: number, note: string) {
  await client.query(`INSERT INTO daily_checkins (date, member_id, "by", at) VALUES ($1, $2, $2, now()) ON CONFLICT DO NOTHING`, [
    date,
    sheetMember.member,
  ]);
  await client.query(
    `INSERT INTO checkin_entries (date, member_id, item_id, health, note, blocker, item_kind, "by", at, updated_at)
     VALUES ($1, $2, $3, 'risk', $4, '', 'task', $2, now(), now())`,
    [date, sheetMember.member, itemId, note],
  );
}

// The day a number of days after (or before, when negative) a "YYYY-MM-DD" day.
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Reads the value of each tile of a sheet, by its label.
function readTiles(html: string): Record<string, string> {
  return Object.fromEntries([...html.matchAll(/<div class="t[^"]*"><b>([^<]*)<\/b>([^<]+)<\/div>/g)].map((match) => [match[2], match[1]]));
}

// Opens the test transaction and adds the settings, the list value used here, and the people.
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
  admin = await addPerson("Sheetadmin", "admin");
  sheetMember = await addPerson("Sheetmember", "member");
  viewer = await addPerson("Sheetviewer", "member");
  today = (await client.query(`SELECT ${indiaTodaySql}::text AS today`)).rows[0].today;
  monday = addDays(today, -((new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7));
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

// Database test files run at once and each holds the app_settings rows in its open transaction, so a test can wait
// for another file; these tests make several downloads each, so they get more time than the 5 s default.
describe("GET /api/members/:id/weekly-sheet.html", { timeout: 15000 }, () => {
  it("counts the tiles from the member's work and shows the legacy sections", async () => {
    await addItem({ kind: "task", title: "Late brochure" }, { due_date: addDays(today, -2) });
    const soon = await addItem({ kind: "project", title: "Trade show" }, { due_date: addDays(today, 3) });
    await requestAs(admin.user, "POST", `/api/items/${soon}/subtasks`, { texts: ["Book the stand"] });
    await addItem({ kind: "task", title: "Done this week" }, { status: "done", done_at: `${monday}T06:30:00Z` });
    await addItem({ kind: "task", title: "Done last week" }, { status: "done", done_at: `${addDays(monday, -3)}T06:30:00Z` });
    await addItem({ kind: "task", title: "Someone else's" }, { owner_id: viewer.member });
    const routine = await addItem({ kind: "routine", title: "Weekly post", cadence: "weekly" });
    await addItem({ kind: "routine", title: "Daily scan", cadence: "daily" });
    await client.query(`INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, 'done', $3, now(), now())`, [
      routine,
      `W${monday}`,
      sheetMember.member,
    ]);
    await client.query(`INSERT INTO daily_checkins (date, member_id, "by", at) VALUES ($1, $2, $2, now()), ($3, $2, $2, now())`, [
      monday,
      sheetMember.member,
      addDays(monday, 1),
    ]);

    const response = await downloadSheet(sheetMember.member);
    expect(response.statusCode).toBe(200);
    expect(readTiles(response.body)).toEqual({
      Open: "2",
      Overdue: "1",
      "Due in 7 days": "1",
      "Done in 7 days": "1",
      "Routines done": "50%",
      "Check-ins": "2/5",
    });
    for (const text of [
      "<h2>Needs attention</h2>",
      "<h2>Open work by goal</h2>",
      '<div class="g">Ad hoc / business as usual</div>',
      "<th>Item</th><th>Kind</th><th>Status</th><th>Due</th>",
      "☐ Book the stand",
      "<h2>Routines this period</h2>",
      "☑ Weekly post",
      "<h2>Done in the last 7 days</h2>",
      "Done this week",
      "<h2>Check-in notes this week</h2><p>No general notes.</p>",
      "<h2>Discussion notes</h2><div class=\"box\"></div><h2>Agreed next steps</h2><div class=\"box\"></div>",
      "from Marketing Desk</p>",
      "@page{size:letter",
    ]) {
      expect(response.body).toContain(text);
    }
    expect(response.body).not.toContain("Done last week");
    expect(response.body).not.toContain("Someone else's");
    expect(response.body).not.toContain("fonts.googleapis.com");
    expect(response.body).toMatch(/<title>Weekly sheet · Sheetmember · [A-Z][a-z]{2} \d{1,2}, \d{4}<\/title>/);
  });

  it("shows the empty texts for a member with no work", async () => {
    const response = await downloadSheet(sheetMember.member);
    expect(response.body).toContain("<p>No open projects or tasks.</p>");
    expect(response.body).toContain("<tr><td>No routines.</td></tr>");
    expect(response.body).toContain("<p>Nothing marked done this week.</p>");
    expect(response.body).not.toContain("Needs attention");
  });

  it("escapes every value", async () => {
    await client.query("UPDATE team_members SET name = $2, full_name = $3 WHERE id = $1", [
      sheetMember.member,
      "<img src=x onerror=alert(1)>",
      'Full "name" & co',
    ]);
    const id = await addItem({ kind: "task", title: "<script>alert(1)</script>" });
    await requestAs(admin.user, "POST", `/api/items/${id}/subtasks`, { texts: ["<b>bold</b>"] });
    await addCheckin(monday, id, "note <i>x</i> for @{" + admin.member + "}");

    const body = (await downloadSheet(sheetMember.member)).body;
    expect(body).not.toContain("<script>alert");
    expect(body).not.toContain("<img");
    expect(body).not.toContain("<b>bold</b>");
    expect(body).not.toContain("<i>x</i>");
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).toContain("Full &quot;name&quot; &amp; co");
    expect(body).toContain("note &lt;i&gt;x&lt;/i&gt; for @Sheetadmin");
  });

  it("groups open work by goal title in the order the items first name them, escaping the titles", async () => {
    const launch = await addGoal("Launch <b>V2</b>");
    const removed = await addGoal("Removed goal");
    await addItem({ kind: "task", title: "Ad hoc chore" });
    await addItem({ kind: "task", title: "Launch page", goalId: launch }, { due_date: addDays(today, 5) });
    await addItem({ kind: "task", title: "Loose task" }, { is_ad_hoc: false });
    await addItem({ kind: "task", title: "Old goal task", goalId: removed });
    await addItem({ kind: "task", title: "Launch video", goalId: launch }, { due_date: addDays(today, 2) });
    await client.query("UPDATE goals SET deleted_at = now() WHERE id = $1", [removed]);

    const body = (await downloadSheet(sheetMember.member)).body;
    const groupNames = [...body.matchAll(/<div class="g">([^<]*)<\/div>/g)].map((match) => match[1]);
    expect(groupNames).toEqual(["Ad hoc / business as usual", "Launch &lt;b&gt;V2&lt;/b&gt;", "Not linked to a goal"]);
    expect(body).not.toContain("<b>V2</b>");
    expect(body).not.toContain("Removed goal");
    const launchGroup = body.slice(body.indexOf("Launch &lt;b&gt;V2"), body.indexOf("Not linked to a goal"));
    expect(launchGroup.indexOf("Launch video")).toBeLessThan(launchGroup.indexOf("Launch page"));
    const notLinkedGroup = body.slice(body.indexOf("Not linked to a goal"), body.indexOf("<h2>Routines this period</h2>"));
    expect(notLinkedGroup).toContain("Loose task");
    expect(notLinkedGroup).toContain("Old goal task");
  });

  it("shows only the check-in notes of the week asked for", async () => {
    const id = await addItem({ kind: "task", title: "Launch email" });
    await addCheckin(monday, id, "Waiting on copy");
    await addCheckin(addDays(monday, -7), id, "Note from last week");

    const thisWeek = (await downloadSheet(sheetMember.member, `?week=${monday}`)).body;
    expect(thisWeek).toContain("Launch email:</b> Waiting on copy</p>");
    expect(thisWeek).not.toContain("Note from last week");
    expect(readTiles(thisWeek)["Check-ins"]).toBe("1/5");

    const lastWeek = (await downloadSheet(sheetMember.member, `?week=${addDays(monday, -7)}`)).body;
    expect(lastWeek).toContain("Note from last week");
    expect(lastWeek).not.toContain("Launch email:</b> Waiting on copy");
  });

  it("downloads as an attachment with safe headers", async () => {
    await client.query("UPDATE team_members SET name = $2 WHERE id = $1", [sheetMember.member, "O'Brien (A)*/é"]);
    const response = await downloadSheet(sheetMember.member, `?week=${monday}`);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.headers["content-disposition"]).toBe(
      `attachment; filename="weekly-sheet-o_brien _a____-${monday}.html"` +
        `; filename*=UTF-8''weekly-sheet-o%27brien%20%28a%29%2A%2F%C3%A9-${monday}.html`,
    );
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["content-security-policy"]).toContain("sandbox");
    expect(response.headers["cache-control"]).toBe("private, no-store");
  });

  it("shows the routine period of the week asked for, past or future", async () => {
    const routine = await addItem({ kind: "routine", title: "Weekly post", cadence: "weekly" });
    const lastMonday = addDays(monday, -7);
    await client.query(`INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, 'done', $3, now(), now())`, [
      routine,
      `W${lastMonday}`,
      sheetMember.member,
    ]);
    const lastWeek = (await downloadSheet(sheetMember.member, `?week=${lastMonday}`)).body;
    expect(lastWeek).toContain("☑ Weekly post");
    expect(readTiles(lastWeek)["Routines done"]).toBe("100%");
    const thisWeek = (await downloadSheet(sheetMember.member, `?week=${monday}`)).body;
    expect(readTiles(thisWeek)["Routines done"]).toBe("0%");
    await client.query(`INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, 'skip', $3, now(), now())`, [
      routine,
      `W${addDays(monday, 14)}`,
      sheetMember.member,
    ]);
    const futureWeek = (await downloadSheet(sheetMember.member, `?week=${addDays(monday, 14)}`)).body;
    expect(futureWeek).toContain("<td>Skipped</td>");
  });

  it("leaves out items in the trash and their check-in notes", async () => {
    const trashed = await addItem({ kind: "task", title: "Trashed brief" }, { due_date: addDays(today, -1) });
    await addCheckin(monday, trashed, "Note on a trashed item");
    expect((await requestAs(admin.user, "DELETE", `/api/items/${trashed}`)).statusCode).toBe(200);
    const body = (await downloadSheet(sheetMember.member, `?week=${monday}`)).body;
    expect(body).not.toContain("Trashed brief");
    expect(body).not.toContain("Note on a trashed item");
    expect(readTiles(body)).toMatchObject({ Open: "0", Overdue: "0" });
  });

  it("refuses a week that is not a Monday, and bad or unknown member ids", async () => {
    const notMonday = await downloadSheet(sheetMember.member, `?week=${addDays(monday, 2)}`);
    expect(notMonday.statusCode).toBe(400);
    expect(notMonday.json()).toEqual({ error: "week: Pick the Monday of the week (YYYY-MM-DD)." });
    expect((await downloadSheet(sheetMember.member, "?week=2026-02-30")).statusCode).toBe(400);
    expect((await downloadSheet("99999999999")).statusCode).toBe(400);
    const unknown = await downloadSheet(999999999);
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json()).toEqual({ error: "Member not found." });
  });

  it("needs a signed-in member", async () => {
    const response = await buildApp({ db, devAuth: true, storage }).inject({
      method: "GET",
      url: `/api/members/${sheetMember.member}/weekly-sheet.html`,
    });
    expect(response.statusCode).toBe(401);
  });
});
