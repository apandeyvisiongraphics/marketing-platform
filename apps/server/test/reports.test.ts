import ExcelJS from "exceljs";
import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Report } from "@platform/shared";
import { buildApp } from "../src/app";
import { createPool, type Db, type DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";
import { createTestStorage } from "./test-storage";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like home-dashboard.test.ts.
// Each test runs in a transaction that is rolled back, so the local data is not changed. The items, requests and KPIs
// already in the database are moved to the trash inside that transaction, and the counted work is put in April 2003,
// long before any real data.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;
let db: DbWithTransactions;

// The file storage of the app under test; reports store no files.
const storage = createTestStorage();

// The people of every test; filled with their new ids in beforeEach.
let admin = { user: 0, member: 0 };
let worker = { user: 0, member: 0 };

// The ids and request numbers the fixtures made; filled by addFixtures.
const fixture = { lateTaskId: 0, newRequestNumber: 0 };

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
  const email = `${name.toLowerCase()}@reports.test`;
  const user = await client.query("INSERT INTO users (name, email) VALUES ($1, $2) RETURNING id", [name, email]);
  const member = await client.query(
    "INSERT INTO team_members (name, email, role, active, user_id) VALUES ($1, $2, $3, true, $4) RETURNING id",
    [name, email, role, user.rows[0].id],
  );
  return { user: Number(user.rows[0].id), member: Number(member.rows[0].id) };
}

// Adds an item with the given columns, a task owned by the worker unless the columns say otherwise, and returns its id.
async function addItem(columns: Record<string, unknown>): Promise<number> {
  const values = { kind: "task", owner_id: worker.member, sort_order: 0, ...columns };
  const names = Object.keys(values);
  const result = await client.query(
    `INSERT INTO items (${names.join(", ")}) VALUES (${names.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`,
    Object.values(values),
  );
  return Number(result.rows[0].id);
}

// Adds a request made at a moment in a stage, and returns its number.
async function addRequest(title: string, stage: string, createdAt: string, requester: string | null): Promise<number> {
  const result = await client.query(
    "INSERT INTO requests (title, stage, requester, created_at, sort_order) VALUES ($1, $2, $3, $4, 0) RETURNING num",
    [title, stage, requester, createdAt],
  );
  return Number(result.rows[0].num);
}

// Adds a KPI with the given columns and returns its id.
async function addKpi(columns: Record<string, unknown>): Promise<number> {
  const values = { unit: "#", dir: "up", level: "company", sort_order: 0, ...columns };
  const names = Object.keys(values);
  const result = await client.query(
    `INSERT INTO kpis (${names.join(", ")}) VALUES (${names.map((_, index) => `$${index + 1}`).join(", ")}) RETURNING id`,
    Object.values(values),
  );
  return Number(result.rows[0].id);
}

// Adds the April 2003 work every counting test reads: done, late, in review, published, DEMO, archived and blocked
// items, a ticked routine, a due date move, two requests and the brand and activity type they use.
async function addFixtures() {
  await client.query(
    `INSERT INTO list_values (list, code, name, sort_order) VALUES ('brands', 'rpt_brand', 'Report brand', 0)
     ON CONFLICT (list, code) DO UPDATE SET name = EXCLUDED.name, hidden = false`,
  );
  await client.query(
    `INSERT INTO list_values (list, code, name, area, sort_order) VALUES ('activityTypes', 'rpt_write', 'Report writing', 'content', 0)
     ON CONFLICT (list, code) DO UPDATE SET name = EXCLUDED.name, area = EXCLUDED.area`,
  );
  const done = { status: "done", done_at: "2003-04-08T06:00:00Z", approved_at: "2003-04-08T06:00:00Z" };
  await addItem({ ...done, title: "Done task", due_date: "2003-04-09", activity_type: "rpt_write", quantity: 2, brand: "rpt_brand" });
  await addItem({ ...done, title: "Demo task", demo: true });
  await addItem({ ...done, title: "Archived task", archived: true });
  await addItem({ ...done, title: "Deleted task", deleted_at: "2003-04-20T06:00:00Z" });
  await addItem({
    title: "Spring post",
    status: "done",
    done_at: "2003-04-15T06:00:00Z",
    approved_at: "2003-04-15T06:00:00Z",
    content_type: "rpt_content",
    content_stage: "published",
    publish_date: "2003-04-15",
    published_url: "https://example.com/spring",
    brand: "rpt_brand",
  });
  fixture.lateTaskId = await addItem({ title: "Late task", status: "doing", due_date: "2003-04-02", brand: "rpt_brand" });
  await client.query(
    `INSERT INTO due_changes (item_id, from_date, to_date, "by", at, reason)
     VALUES ($1, '2003-04-01', '2003-04-02', $2, '2003-04-05T06:00:00Z', 'Client delay')`,
    [fixture.lateTaskId, admin.member],
  );
  await addItem({ title: "Check me", status: "review" });
  await addItem({ title: "Big launch", kind: "project", status: "doing", health: "risk" });
  await addItem({ title: "Stuck task", status: "waiting", block_note: `Waiting for @{${admin.member}}`, block_eta: "2003-04-03" });
  const routine = await addItem({ title: "Weekly post", kind: "routine", status: "todo", cadence: "weekly", activity_type: "rpt_write" });
  for (const [periodKey, state] of [["W2003-04-07", "done"], ["W2003-04-14", "skip"]]) {
    await client.query(
      `INSERT INTO routine_log (item_id, period_key, state, "by", at, updated_at) VALUES ($1, $2, $3, $4, now(), now())`,
      [routine, periodKey, state, worker.member],
    );
  }
  await addRequest("Brochure", "converted", "2003-04-10T06:00:00Z", "Ravi");
  fixture.newRequestNumber = await addRequest("Old ask", "new", "2003-04-11T06:00:00Z", null);
}

// Sends one GET as the given login (or as nobody) to a fresh app on the test database.
function getAs(userId: number | null, url: string) {
  const headers = userId === null ? {} : { "x-dev-user-id": String(userId) };
  return buildApp({ db, devAuth: true, storage }).inject({ method: "GET", url, headers });
}

// Reads a report as the worker and checks it answered 200.
async function readReport(url: string): Promise<Report> {
  const response = await getAs(worker.user, url);
  expect(response.statusCode).toBe(200);
  return response.json();
}

// One section of a report by id; fails the test when it is missing.
function sectionOf(report: Report, id: string): Report["sections"][number] {
  const section = report.sections.find((candidate) => candidate.id === id);
  expect(section).toBeDefined();
  return section as Report["sections"][number];
}

// The row of a section whose first cell is the given text.
function rowOf(report: Report, id: string, firstCell: string) {
  return sectionOf(report, id).rows.find((row) => row[0] === firstCell);
}

// Reads the report as of a moment: Date is faked so the server's India today is that moment's day.
async function readReportAt(moment: string, url: string): Promise<Report> {
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date(moment));
    return await readReport(url);
  } finally {
    vi.useRealTimers();
  }
}

// Opens the test transaction, adds the settings and the people, and moves the existing items, requests and KPIs to
// the trash.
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
  await client.query("UPDATE items SET deleted_at = now() WHERE deleted_at IS NULL");
  await client.query("UPDATE requests SET deleted_at = now() WHERE deleted_at IS NULL");
  await client.query("UPDATE kpis SET deleted_at = now() WHERE deleted_at IS NULL");
  admin = await addPerson("Reportadmin", "admin");
  worker = await addPerson("Reportworker", "member");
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

describe("GET /api/reports/:period periods", () => {
  it("defaults the week to this week's Monday, or the previous week on a Monday (India time)", async () => {
    expect(await readReportAt("2026-12-09T06:00:00Z", "/api/reports/week")).toMatchObject({ period: "week", from: "2026-12-07", to: "2026-12-13" });
    expect(await readReportAt("2026-12-07T06:00:00Z", "/api/reports/week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
    expect(await readReportAt("2026-12-06T19:00:00Z", "/api/reports/week")).toMatchObject({ from: "2026-11-30", to: "2026-12-06" });
  });

  it("defaults the month to this month, or the previous month on the 1st, and the year to this year", async () => {
    expect(await readReportAt("2026-12-10T06:00:00Z", "/api/reports/month")).toMatchObject({ period: "month", from: "2026-12-01", to: "2026-12-31" });
    expect(await readReportAt("2026-12-01T06:00:00Z", "/api/reports/month")).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(await readReportAt("2027-01-01T06:00:00Z", "/api/reports/month")).toMatchObject({ from: "2026-12-01", to: "2026-12-31" });
    expect(await readReportAt("2026-12-10T06:00:00Z", "/api/reports/year")).toMatchObject({ period: "year", from: "2026-01-01", to: "2026-12-31" });
  });

  it("takes any day of the period from ?date", async () => {
    expect(await readReport("/api/reports/week?date=2026-12-10")).toMatchObject({ from: "2026-12-07", to: "2026-12-13" });
    expect(await readReport("/api/reports/month?date=2024-02-17")).toMatchObject({ from: "2024-02-01", to: "2024-02-29" });
    expect(await readReport("/api/reports/year?date=2025-06-30")).toMatchObject({ from: "2025-01-01", to: "2025-12-31" });
  });

  it("lists the sections in the artifact's order; monthly adds KPIs and the two sections not available yet", async () => {
    const weekly = await readReport("/api/reports/week?date=2003-04-08");
    const weeklyIds = ["summary", "pipeline", "people", "output", "projects", "atrisk", "issues", "decisions", "brands", "content", "moves", "requests"];
    expect(weekly.sections.map((section) => section.id)).toEqual(weeklyIds);
    expect(weekly.sections.map((section) => section.title)).toEqual([
      "Summary", "Content pipeline", "By person", "Output by activity type", "Projects in progress", "Projects at risk",
      "Issues and dependencies", "Decisions needed from Amit", "Brand summary", "Content published", "Due date changes",
      "Sales requests by salesperson",
    ]);
    const monthly = await readReport("/api/reports/month?date=2003-04-08");
    expect(monthly.sections.map((section) => section.id)).toEqual([...weeklyIds, "kpis", "channels", "web"]);
    expect(sectionOf(monthly, "kpis")).toMatchObject({ title: "KPIs (company, brand, employee)", available: true });
    expect(sectionOf(monthly, "channels")).toMatchObject({ title: "Leads & engagement", available: false, rows: [] });
    expect(sectionOf(monthly, "web")).toMatchObject({ title: "Website health", available: false, rows: [] });
    expect(sectionOf(monthly, "web").columns).toEqual(["Brand", "Checked", "Broken links", "PageSpeed mobile", "Outdated pages", "Notes"]);
  });
});

describe("GET /api/reports/:period sections", () => {
  it("counts the summary tiles and the content pipeline, leaving out DEMO, archived and deleted work", async () => {
    await addFixtures();
    const monthly = await readReport("/api/reports/month?date=2003-04-20");
    expect(sectionOf(monthly, "summary")).toMatchObject({
      columns: ["Completed", "Pending", "Overdue", "In review", "Revision required", "Content published", "Routines done", "Due dates moved"],
      rows: [[2, 4, 1, 1, 0, 1, "50%", 1]],
    });
    expect(sectionOf(monthly, "pipeline")).toMatchObject({
      columns: ["Planned", "In progress", "Submitted", "Revision required", "Approved", "Published"],
      rows: [[0, 0, 0, 0, 0, 1]],
    });
    const weekly = await readReport("/api/reports/week?date=2003-04-08");
    expect(sectionOf(weekly, "summary").rows).toEqual([[1, 4, 1, 1, 0, 0, "100%", 0]]);
  });

  it("shows each person's work and the Output counts by activity type", async () => {
    await addFixtures();
    const report = await readReport("/api/reports/month?date=2003-04-20");
    expect(rowOf(report, "people", "Reportworker")).toEqual(["Reportworker", 2, 4, 4, 1, "100%", null]);
    expect(rowOf(report, "people", "Reportadmin")).toEqual(["Reportadmin", 0, 0, 0, 0, "—", null]);
    const output = sectionOf(report, "output");
    const workerColumn = output.columns.indexOf("Reportworker");
    expect(output.columns.slice(0, 2)).toEqual(["Area", "Activity type"]);
    expect(output.columns[output.columns.length - 1]).toBe("Total");
    const rowsByTitle = new Map(output.rows.map((row) => [`${row[0]}/${row[1]}`, row]));
    expect(rowsByTitle.get("Content/Report writing")?.[workerColumn]).toBe(3);
    expect(rowsByTitle.get("Content/Subtotal")?.at(-1)).toBe(3);
    expect(rowsByTitle.get("Not tagged/No activity type")?.at(-1)).toBe(1);
    expect(rowsByTitle.get("All areas/Total")?.at(-1)).toBe(4);
  });

  it("lists projects, risks, issues, decisions, brands, content, date moves and requests", async () => {
    await addFixtures();
    const report = await readReport("/api/reports/month?date=2003-04-20");
    expect(rowOf(report, "projects", "Big launch")).toEqual(["Big launch", "Reportworker", "0%", "—", "—"]);
    expect(rowOf(report, "atrisk", "Big launch")).toEqual(["Big launch", "Reportworker", "At risk", "—"]);
    expect(sectionOf(report, "issues").rows).toEqual([
      ["Stuck task", "Reportworker", "Waiting for @Reportadmin", "—", "Apr 3, 2003", "Fix date passed (Apr 3, 2003)"],
    ]);
    expect(sectionOf(report, "decisions").rows).toEqual([
      ["Approve or send back", "Check me", "Reportworker", "—", ""],
      ["Clear an escalated blocker", "Stuck task", "Reportworker", "—", "Fix date passed (Apr 3, 2003): Waiting for @Reportadmin"],
      [
        "Accept or decline a request",
        `REQ-${String(fixture.newRequestNumber).padStart(4, "0")} Old ask`,
        "Sales",
        "Apr 11, 2003",
        "New for more than 3 days",
      ],
    ]);
    expect(rowOf(report, "brands", "Report brand")).toEqual(["Report brand", 1, 1, 2, 1, null, null, null, null]);
    expect(sectionOf(report, "content").rows).toEqual([["Spring post", "Report brand", "", "", "Apr 15, 2003", "https://example.com/spring"]]);
    expect(sectionOf(report, "moves").rows).toEqual([["Late task", "Reportworker", "Apr 1, 2003", "Apr 2, 2003", "Later", "Reportadmin", "Client delay"]]);
    expect(sectionOf(report, "requests").rows).toEqual([["Ravi", 1, 1, 0], ["Not set", 1, 0, 0]]);
  });

  it("answers empty period sections with no rows", async () => {
    await addFixtures();
    const report = await readReport("/api/reports/week?date=2003-06-04");
    for (const id of ["output", "content", "moves", "requests"]) {
      expect(sectionOf(report, id).rows).toEqual([]);
    }
  });

  it("shows the month's KPIs with typed and automatic values and the artifact's status words", async () => {
    await addFixtures();
    const typed = await addKpi({ name: "Leads", target: 100 });
    await client.query("INSERT INTO kpi_values (kpi_id, month, value) VALUES ($1, '2003-04', 85)", [typed]);
    await addKpi({ name: "Cost per lead", unit: "$", target: 50, dir: "down", level: "brand", brand: "rpt_brand" });
    await addKpi({ name: "Content published", auto: "published", target: 1, level: "employee", member_id: worker.member });
    await addKpi({ name: "Old KPI", archived: true });
    await addKpi({ name: "Demo KPI", demo: true });
    const report = await readReport("/api/reports/month?date=2003-04-20");
    expect(sectionOf(report, "kpis").rows).toEqual([
      ["Company", "Leads", "100", "85", "Close"],
      ["Brand · Report brand", "Cost per lead", "$50.0", "—", "—"],
      ["Employee · Reportworker", "Content published", "1", "1", "On target"],
    ]);
  });
});

describe("GET /api/reports/:period refusals", () => {
  it("answers 404 for an unknown report and 400 for a bad date", async () => {
    for (const name of ["day", "week.csv", "month.xlsx.pdf", "week."]) {
      const response = await getAs(worker.user, `/api/reports/${name}`);
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ error: "No such report." });
    }
    for (const date of ["2026-02-30", "yesterday", "1899-12-31", "9999-01-01"]) {
      expect((await getAs(worker.user, `/api/reports/week?date=${date}`)).statusCode).toBe(400);
      expect((await getAs(worker.user, `/api/reports/month.pdf?date=${date}`)).statusCode).toBe(400);
    }
  });

  it("answers 401 to nobody and 403 to a login with no team member", async () => {
    expect((await getAs(null, "/api/reports/week")).statusCode).toBe(401);
    expect((await getAs(null, "/api/reports/week.xlsx")).statusCode).toBe(401);
    const stranger = await client.query("INSERT INTO users (name, email) VALUES ('Stranger', 'stranger@reports.test') RETURNING id");
    const response = await getAs(Number(stranger.rows[0].id), "/api/reports/month.pdf");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
  });
});

describe("GET /api/reports/:period.xlsx and .pdf", () => {
  it("downloads the Excel report with a Summary sheet and one sheet per section, guarding formulas", async () => {
    await addFixtures();
    await addItem({ title: "=HYPERLINK(\"https://example.com\")", kind: "project", status: "doing" });
    const response = await getAs(worker.user, "/api/reports/month.xlsx?date=2003-04-20");
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      "content-type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "content-disposition": expect.stringMatching(/^attachment; filename="Marketing-Desk-2003-04\.xlsx"/),
      "x-content-type-options": "nosniff",
      "content-security-policy": expect.stringMatching(/^sandbox/),
      "cache-control": "private, no-store",
    });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(response.rawPayload as unknown as ArrayBuffer);
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Summary", "By person", "Output by activity type", "Projects in progress", "Projects at risk", "Issues and dependencies",
      "Decisions needed from Amit", "Brand summary", "Content published", "Due date changes", "Sales requests by salesperson",
      "KPIs (company, brand, employee)", "Leads & engagement", "Website health",
    ]);
    const summary = workbook.getWorksheet("Summary") as ExcelJS.Worksheet;
    expect(summary.getRow(1).values).toEqual([undefined, "Marketing Desk report", "April 2003"]);
    expect(summary.getRow(2).values).toEqual([undefined, "Period", "Apr 1, 2003 to Apr 30, 2003"]);
    expect(summary.getRow(4).values).toEqual([undefined, "Completed", 2]);
    const projects = workbook.getWorksheet("Projects in progress") as ExcelJS.Worksheet;
    expect(projects.getRow(1).font?.bold).toBe(true);
    expect(projects.autoFilter).toBeDefined();
    const titles = projects.getColumn(1).values;
    expect(titles).toContain("'=HYPERLINK(\"https://example.com\")");
    expect(titles).not.toContain("=HYPERLINK(\"https://example.com\")");
    const website = workbook.getWorksheet("Website health") as ExcelJS.Worksheet;
    expect(website.getRow(2).values).toEqual([undefined, "Not available yet."]);
  });

  it("names the weekly and yearly files after their period", async () => {
    const weekly = await getAs(worker.user, "/api/reports/week.xlsx?date=2003-04-10");
    expect(weekly.headers["content-disposition"]).toMatch(/filename="Marketing-Desk-week-2003-04-07\.xlsx"/);
    const yearly = await getAs(worker.user, "/api/reports/year.pdf?date=2003-04-10");
    expect(yearly.headers["content-disposition"]).toMatch(/filename="Marketing-Desk-year-2003\.pdf"/);
  });

  it("downloads the PDF report as a safe attachment", async () => {
    await addFixtures();
    const response = await getAs(worker.user, "/api/reports/month.pdf?date=2003-04-20");
    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject({
      "content-type": "application/pdf",
      "content-disposition": expect.stringMatching(/^attachment; filename="Marketing-Desk-2003-04\.pdf"/),
      "x-content-type-options": "nosniff",
      "content-security-policy": expect.stringMatching(/^sandbox/),
      "cache-control": "private, no-store",
    });
    expect(response.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
  });
});
