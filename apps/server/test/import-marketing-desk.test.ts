import type pg from "pg";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPool } from "../src/db";
import { findTargetDatabase, importMarketingDesk } from "../src/import-marketing-desk";

// These tests need the local PostgreSQL with the migrations applied (`pnpm migrate`), like seed.test.ts.
// Each one runs in a transaction that is rolled back, so the local data is not changed. Every name, email and
// text below is made up; the fixture dates sit in 2001, a year no other data uses.
const pool = createPool(process.env.DATABASE_URL ?? "postgres://app:app@localhost:5432/marketing");
let client: pg.PoolClient;

// A time in the fixture: 2 January 2001, 10:00 UTC, as epoch milliseconds.
const at = Date.UTC(2001, 0, 2, 10);

// The emails file: the first member has the seeded first admin's email; the third member has no email.
const emailsCsv = "legacy_id,name,email\nmb-fxone,Fixa One,first-admin@import.test\nmb-fxtwo,Fixb Two,fixb@import.test\n";

// A small made-up export with every part the import writes.
const legacyExport = {
  collections: {
    members: [
      { id: "mb-fxone", data: { name: "Fixa", fullName: "Fixa One", role: "member", color: "#111111", active: true, order: 1, uid: "", createdBy: "seed" } },
      { id: "mb-fxtwo", data: { name: "Fixb", fullName: "Fixb Two", role: "ops", active: true, mgr: true, order: 2, linkedAt: at, linkedBy: "name" } },
      { id: "mb-fxthree", data: { name: "Fixc", role: "member", active: false, order: 3 } },
    ],
    config: [
      {
        id: "settings",
        data: {
          brands: [{ id: "fxbrand", name: "Printology", color: "#222222", domain: "fixture.test" }],
          quarters: [{ id: "2001-Q1" }],
          templates: [{ id: "fxtemplate", name: "Fixture launch", kind: "project", type: "", ms: [["Kickoff", 0], ["Launch", 10]] }],
          checkin: { due: "17:00", tz: "Asia/Kolkata", days: [1, 2] },
        },
      },
      { id: "plan", data: { vision: "Made-up vision" } },
    ],
    kpis: [{ id: "kpi-fx1", data: { name: "Fixture rate", unit: "%", target: "", dir: "up", freq: "monthly", suggested: true, order: 1, createdBy: "seed" } }],
    kpivals: [{ id: "kpi-fx1", data: { vals: { "2001-01": { v: 5, by: "mb-fxtwo", at, note: "made up" } } } }],
    goals: [
      {
        id: "gl-fx1",
        data: {
          title: "Fixture goal", quarter: "2001-Q1", owner: "mb-fxtwo", gstatus: "on", stratId: "st-fx", desc: "", order: 1,
          metric: { name: "Leads", unit: "#", base: 1, target: "", current: 3 }, kpiIds: ["kpi-fx1"],
        },
      },
    ],
    requests: [
      { id: "rq-fx1", data: { num: 9001, title: "Fixture request", stage: "converted", priority: "medium", source: "manual", order: 1, convertedTo: "items:it-fx1" } },
      { id: "rq-fx2", data: { num: 9001, title: "Same number", stage: "new", priority: "low", source: "manual", order: 2, goalId: "_adhoc" } },
    ],
    items: [
      {
        id: "it-fx1",
        data: {
          kind: "project", title: "Fixture project", status: "review", health: "off", priority: "high", owner: "mb-fxtwo",
          helpers: ["mb-fxone"], type: "fxwork", brand: "fxbrand", goalId: "gl-fx1", initId: "in-fx", start: "2001-01-02", due: "",
          desc: "Ask @{mb-fxone} now", source: "plan", estHours: 3, when: "Mondays", template: "fxtemplate", madeUpField: "kept",
          requestId: "rq-fx1", order: 10, createdAt: at, createdBy: "mb-fxone", dependsOn: ["it-fx2"],
          lastCheck: { date: "2001-01-02", h: "on" }, streak: 2,
          subtasks: { "st-fx1": { text: "Draft", done: true, doneAt: at, owner: "mb-fxtwo", due: "2001-01-05", order: 1, at } },
          milestones: { "ms-fx1": { name: "Kickoff", date: "", off: 0, done: false, order: 0, at } },
          links: { "lk-fx1": { url: "https://fixture.test", label: "Brief", at, by: "mb-fxtwo" } },
          dueHist: { "dh-fx1": { from: "2001-01-03", to: "2001-01-04", by: "mb-fxtwo", approvedBy: "mb-fxone", at, reason: "Made up" } },
          dueReq: { field: "ms:ms-fx1", label: "Kickoff", from: "2001-01-04", to: "2001-01-06", reason: "Made up", by: "mb-fxtwo", at },
          history: {
            "h-fx1": { at, by: "mb-fxone", t: "Status: Submitted for review → Approved & closed" },
            "h-fx2": { at, by: "mb-fxone", t: "Status: Submitted for review → Revision required" },
            "h-fx3": { at, by: "mb-fxtwo", t: "Estimate: — → 3" },
          },
        },
      },
      {
        id: "it-fx2",
        data: {
          kind: "routine", title: "Fixture routine", status: "todo", health: "", priority: "medium", owner: "mb-fxtwo", goalId: "_adhoc",
          cadence: "monthly", source: "manual", order: 11, log: { "2001-01": { s: "done", by: "mb-fxtwo", at } },
        },
      },
    ],
    comments: [
      { id: "c-fx1", data: { ref: "items:it-fx1", by: "mb-fxone", text: "Hi @{mb-fxtwo}", mentions: ["mb-fxtwo"], kind: "checkin", h: "done", at } },
    ],
    notifs: [{ id: "n-fx1", data: { to: "mb-fxtwo", from: "mb-fxone", kind: "mention", ref: "items:it-fx1", text: "Hi @{mb-fxtwo}", read: false, at } }],
    checkins: [
      {
        id: "2001-01-02_mb-fxtwo",
        data: {
          date: "2001-01-02", member: "mb-fxtwo", by: "mb-fxtwo", at, note: "",
          entries: { "it-fx1": { h: "off", note: "Waiting on @{mb-fxone}", blocker: "", kind: "project", at } },
        },
      },
    ],
    updates: [{ id: "up-fx1", data: { text: "Welcome @{mb-fxthree}", by: "mb-fxone", pinned: true, at } }],
    seo: [{ id: "fxbrand", data: { vals: {} } }],
    trash: [
      {
        id: "it-fx3",
        data: { coll: "items", rid: "it-fx3", title: "Fixture trashed", at, by: "mb-fxone", data: { kind: "task", title: "Fixture trashed", status: "todo", order: 12, goalId: "" } },
      },
    ],
  },
};

// Reads the new id of an imported row by its old artifact id.
async function findNewId(table: string, legacyId: string): Promise<number> {
  const result = await client.query(`SELECT id FROM ${table} WHERE legacy_id = $1`, [legacyId]);
  return Number(result.rows[0].id);
}

// Opens the test transaction and adds the seeded first admin, whose email differs from the file only in capitals.
beforeEach(async () => {
  client = await pool.connect();
  await client.query("BEGIN");
  await client.query("INSERT INTO team_members (name, full_name, email, role) VALUES ('Seeded', 'Seeded Admin', 'First-Admin@import.test', 'admin')");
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

describe("import target database", () => {
  // The dev and end-to-end databases are refused, a missing DATABASE_URL too; another database is named back.
  it("refuses marketing and marketing_e2e", () => {
    expect(() => findTargetDatabase("postgres://app:app@localhost:5432/marketing")).toThrow('Refusing to import into "marketing"');
    expect(() => findTargetDatabase("postgres://app:app@localhost:5432/marketing_e2e")).toThrow('Refusing to import into "marketing_e2e"');
    expect(() => findTargetDatabase(undefined)).toThrow("Set DATABASE_URL");
    expect(findTargetDatabase("postgres://app:app@localhost:5432/marketing_live")).toBe("marketing_live");
  });
});

describe("import of the Marketing Desk export", () => {
  // The item's fields land in their columns: '' as NULL, epoch ms as time, health off as blocked, an unknown source
  // and unknown fields in extra, and its nested maps in their own tables.
  it("maps the item fields and its nested maps", async () => {
    await importMarketingDesk(client, legacyExport, emailsCsv);
    const ownerId = await findNewId("team_members", "mb-fxtwo");
    const item = await client.query("SELECT * FROM items WHERE legacy_id = 'it-fx1'");
    expect(item.rows[0]).toMatchObject({
      kind: "project", status: "review", health: "blocked", priority: "high", owner_id: ownerId, work_type: "fxwork",
      initiative: "in-fx", goal_id: await findNewId("goals", "gl-fx1"), is_ad_hoc: false, due_date: null, source: "manual",
      request_id: await findNewId("requests", "rq-fx1"), sort_order: "10", created_at: new Date(at),
      created_by: await findNewId("team_members", "mb-fxone"),
      extra: { template: "fxtemplate", when: "Mondays", estHours: 3, source: "plan", madeUpField: "kept" },
    });
    const itemId = Number(item.rows[0].id);
    const children = await client.query(
      `SELECT (SELECT count(*)::int FROM item_helpers WHERE item_id = $1) AS helpers,
              (SELECT count(*)::int FROM item_dependencies WHERE item_id = $1) AS dependencies,
              (SELECT count(*)::int FROM subtasks WHERE item_id = $1) AS subtasks,
              (SELECT count(*)::int FROM attachments WHERE record_type = 'items' AND record_id = $1) AS links,
              (SELECT count(*)::int FROM due_changes WHERE item_id = $1) AS due_changes,
              (SELECT field FROM date_change_requests WHERE item_id = $1) AS date_request_field,
              (SELECT converted_item_id FROM requests WHERE legacy_id = 'rq-fx1') AS converted_item_id`,
      [itemId],
    );
    expect(children.rows[0]).toEqual({
      helpers: 1, dependencies: 1, subtasks: 1, links: 1, due_changes: 1,
      date_request_field: `ms:${await findNewId("milestones", "ms-fx1")}`, converted_item_id: itemId,
    });
    const history = await client.query(
      "SELECT legacy_id, action, legacy_parse_status FROM record_history WHERE record_type = 'items' AND record_id = $1 ORDER BY legacy_id",
      [itemId],
    );
    expect(history.rows).toEqual([
      { legacy_id: "h-fx1", action: "approved", legacy_parse_status: "parsed" },
      { legacy_id: "h-fx2", action: "sent_back", legacy_parse_status: "parsed" },
      { legacy_id: "h-fx3", action: null, legacy_parse_status: "unparsed" },
    ]);
  });

  // Settings, goals, KPIs, check-ins and the routine log land in their tables, with the Printnology fix.
  it("maps settings, goals, KPIs, check-ins and the routine log", async () => {
    await importMarketingDesk(client, legacyExport, emailsCsv);
    const brand = await client.query("SELECT name, domain FROM list_values WHERE list = 'brands' AND code = 'fxbrand'");
    expect(brand.rows).toEqual([{ name: "Printnology", domain: "fixture.test" }]);
    const goal = await client.query("SELECT quarter, strategy, description, metric_target, metric_current FROM goals WHERE legacy_id = 'gl-fx1'");
    expect(goal.rows).toEqual([{ quarter: "2001-Q1", strategy: "st-fx", description: null, metric_target: null, metric_current: "3" }]);
    const kpiValue = await client.query("SELECT month, value FROM kpi_values WHERE kpi_id = $1", [await findNewId("kpis", "kpi-fx1")]);
    expect(kpiValue.rows).toEqual([{ month: "2001-01", value: "5" }]);
    const entry = await client.query("SELECT health, item_kind FROM checkin_entries WHERE item_id = $1", [await findNewId("items", "it-fx1")]);
    expect(entry.rows).toEqual([{ health: "blocked", item_kind: "project" }]);
    const log = await client.query("SELECT period_key, state FROM routine_log WHERE item_id = $1", [await findNewId("items", "it-fx2")]);
    expect(log.rows).toEqual([{ period_key: "2001-01", state: "done" }]);
  });

  // goalId '_adhoc' is the ad hoc flag with no goal (Q19), on items and requests.
  it("turns _adhoc into is_ad_hoc", async () => {
    await importMarketingDesk(client, legacyExport, emailsCsv);
    const item = await client.query("SELECT goal_id, is_ad_hoc FROM items WHERE legacy_id = 'it-fx2'");
    const request = await client.query("SELECT goal_id, is_ad_hoc FROM requests WHERE legacy_id = 'rq-fx2'");
    expect(item.rows).toEqual([{ goal_id: null, is_ad_hoc: true }]);
    expect(request.rows).toEqual([{ goal_id: null, is_ad_hoc: true }]);
  });

  // `@{old member id}` becomes `@{new member id}` in texts, and comment mentions point at the new ids.
  it("rewrites @{id} mentions", async () => {
    await importMarketingDesk(client, legacyExport, emailsCsv);
    const one = await findNewId("team_members", "mb-fxone");
    const two = await findNewId("team_members", "mb-fxtwo");
    const item = await client.query("SELECT description FROM items WHERE legacy_id = 'it-fx1'");
    const comment = await client.query("SELECT text, mentions, health FROM comments WHERE legacy_id = 'c-fx1'");
    const entry = await client.query("SELECT note FROM checkin_entries WHERE member_id = $1", [two]);
    expect(item.rows[0].description).toBe(`Ask @{${one}} now`);
    expect(comment.rows).toEqual([{ text: `Hi @{${two}}`, mentions: [two], health: "on" }]);
    expect(entry.rows).toEqual([{ note: `Waiting on @{${one}}` }]);
  });

  // A trashed record is imported into its table with deleted_at and deleted_by from the trash entry.
  it("imports trash as deleted_at and deleted_by", async () => {
    const report = await importMarketingDesk(client, legacyExport, emailsCsv);
    const item = await client.query("SELECT title, deleted_at, deleted_by FROM items WHERE legacy_id = 'it-fx3'");
    expect(item.rows).toEqual([{ title: "Fixture trashed", deleted_at: new Date(at), deleted_by: await findNewId("team_members", "mb-fxone") }]);
    expect(report.counts.get("trash")).toMatchObject({ exported: 1, written: 1 });
  });

  // The member with the seeded admin's email merges into that admin, keeps role admin, and no duplicate is made (Q47).
  it("merges the member with the first admin's email into the seeded admin", async () => {
    await importMarketingDesk(client, legacyExport, emailsCsv);
    const admins = await client.query("SELECT legacy_id, role, name FROM team_members WHERE lower(email) = 'first-admin@import.test'");
    expect(admins.rows).toEqual([{ legacy_id: "mb-fxone", role: "admin", name: "Fixa" }]);
  });

  // A second run writes and counts the same rows as the first.
  it("gives the same counts when run twice", async () => {
    const first = await importMarketingDesk(client, legacyExport, emailsCsv);
    const second = await importMarketingDesk(client, legacyExport, emailsCsv);
    expect(second.counts).toEqual(first.counts);
    expect(second.tableRows).toEqual(first.tableRows);
  });

  // The report lists what the person must check: unparsed history, duplicate numbers, members without email,
  // missing references, values kept in extra and data that is not imported.
  it("reports what needs a person's check", async () => {
    const report = await importMarketingDesk(client, legacyExport, emailsCsv);
    // The lines of one report section, or none.
    const section = (title: string) => [...(report.notes.get(title)?.keys() ?? [])];
    expect(section("Not written (refused by a rule or the database)")).toEqual([]);
    expect(report.counts.get("items")).toEqual({ target: "items", exported: 2, written: 2 });
    expect(section("Unparsed history lines (Q42)")).toEqual(["items it-fx1 h-fx3: Estimate: — → 3"]);
    expect(section("Duplicate request numbers (kept, Q29)")).toEqual(["REQ-9001: rq-fx1, rq-fx2"]);
    expect(section("Members without an email (no login until an admin adds one)")).toEqual(["mb-fxthree Fixc"]);
    expect(section("References to missing records (stored as NULL)")).toContain("kpis.createdBy → seed");
    expect(section("Kept in extra (no column)")).toEqual(["items.madeUpField"]);
    expect(section("Not imported (no column)")).toEqual(["kpivals.vals.note"]);
    expect(section("Collections left out")).toEqual([expect.stringContaining("seo: Not imported")]);
    expect(section("Config documents left out")).toEqual([expect.stringContaining("config/plan: Not imported")]);
  });

  // Two members sharing an email stop the import before anything is written.
  it("stops when two members share an email", async () => {
    const sharedEmails = "legacy_id,name,email\nmb-fxone,A,same@import.test\nmb-fxtwo,B,Same@import.test\n";
    await expect(importMarketingDesk(client, legacyExport, sharedEmails)).rejects.toThrow("same@import.test");
  });
});
