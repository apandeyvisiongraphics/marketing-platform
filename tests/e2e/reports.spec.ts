import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Locator, type Page, type Response } from "@playwright/test";

/*
 * Slice 9-4: Reports (SPEC F36, SPEC:541; brief docs/briefs/9-dashboards.md decisions 13-14, section 5 "9-4" and
 * section 6; DECISIONS 2026-12-10 "Reports" lines).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (rPeriod to ACT.rpdf L:3560-3620, the yearly option and
 * the output table L:4478-4510, the extra sections L:3983-4011). The legacy page needs Claude's runtime for its data
 * and downloads, so it was read from the code, not run:
 * - Header "Measure" / "Reports" / "Weekly report covers Monday to Sunday (ready each Monday); monthly report covers
 *   the calendar month (ready on the 1st); yearly report covers the calendar year. …"; "Download Excel",
 *   "Download PDF".
 * - Toolbar "Weekly" (the default), "Monthly", "Yearly", Previous / Next and the label: "Week of Dec 7, 2026",
 *   "December 2026" or "2026". Default week: this week's Monday, or the week before on a Monday; default month: this
 *   month, or the month before on the 1st; year: this year (India).
 * - Tiles Completed, Pending, Overdue, In review, Revision required, Content published, Routines done, Due dates
 *   moved; panel "Content pipeline"; one panel per section (By person, Output by activity type, Projects in progress,
 *   Projects at risk, Issues and dependencies, Decisions needed from Amit, Brand summary, Content published, Due date
 *   changes, Sales requests by salesperson; monthly adds KPIs, Leads & engagement, Website health). An empty table
 *   shows "Nothing in this period.".
 * - Files Marketing-Desk-week-<Monday> / -<YYYY-MM> / -year-<YYYY>, .xlsx or .pdf.
 * Our platform: the server builds sections and files (Q12, Q31); "Leads & engagement" and "Website health" show
 * "Not available yet." (Q38); null cells show "no data" (Q42).
 *
 * Screen names assumed (beyond brief section 5): each section is a <section> holding an h2 with its title; the period
 * label is visible text; a tile's text is its number and its label; table cells are role "cell" under "columnheader".
 *
 * Test data: each test makes its own members (removed from the team afterwards), items (archived afterwards) and KPIs
 * (archived afterwards) with unique names. Work is approved, published or submitted today, so data tests read the
 * Yearly report (this year always holds today) or ask the API with ?date=today.
 */

// The screen labels these tests assume (brief section 5, 9-4).
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  reportsLink: "Reports",
  kicker: "Measure",
  title: "Reports",
  downloadExcel: "Download Excel",
  downloadPdf: "Download PDF",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
  previousPeriod: "Previous period",
  nextPeriod: "Next period",
  periodGroup: "Report period",
  summaryList: "Report summary",
  pipeline: "Content pipeline",
  pipelineList: "Content pipeline stages",
};

// The legacy texts these tests expect.
const messages = {
  subtitle: /^Weekly report covers Monday to Sunday/,
  empty: "Nothing in this period.",
  unavailable: "Not available yet.",
  noData: "no data",
  noSuchReport: "No such report.",
  unlinked: "No team member is linked to this email.",
};

// The summary tiles in legacy order.
const tileLabels = ["Completed", "Pending", "Overdue", "In review", "Revision required", "Content published", "Routines done", "Due dates moved"];

// The content pipeline stages in legacy order (CSTAGE).
const pipelineStages = ["Planned", "In progress", "Submitted", "Revision required", "Approved", "Published"];

// The section titles every report shows as panels (summary and pipeline are tiles), in legacy order.
const sectionTitles = [
  "By person",
  "Output by activity type",
  "Projects in progress",
  "Projects at risk",
  "Issues and dependencies",
  "Decisions needed from Amit",
  "Brand summary",
  "Content published",
  "Due date changes",
  "Sales requests by salesperson",
];

// The section titles only a monthly report adds.
const monthlyTitles = { kpis: "KPIs (company, brand, employee)", channels: "Leads & engagement", web: "Website health" };

// The section ids of the contract, in order (SPEC:541, brief decision 13).
const sectionIds = ["summary", "pipeline", "people", "output", "projects", "atrisk", "issues", "decisions", "brands", "content", "moves", "requests"];

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira", email: "mira@example.com" };

// A seeded activity type, and a due date long past so a project is at risk.
const activityType = "c_blog";
const pastDue = "2020-01-15";

type ReportCell = string | number | null;
type ReportSection = { id: string; title: string; available: boolean; columns: string[]; rows: ReportCell[][] };
type Report = { period: "week" | "month" | "year"; from: string; to: string; sections: ReportSection[] };
type AddedMember = { id: number; name: string };

// The records each test adds, cleaned up after it.
const addedMemberIds: number[] = [];
const addedItemIds: number[] = [];
const addedKpiIds: number[] = [];
// The saved view choices of the users a test signs in as, put back after it.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];

// Makes a short name no other test or run uses.
function uniqueName(what: string) {
  return `${what}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// Today in India as "YYYY-MM-DD", the day the server dates periods by.
function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// Adds whole days to a "YYYY-MM-DD" day.
function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// The Monday of the week a day falls in.
function mondayOf(day: string) {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return addDays(day, -((weekday + 6) % 7));
}

// Moves a "YYYY-MM" month by whole months.
function addMonths(month: string, months: number) {
  const date = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + months, 1));
  return date.toISOString().slice(0, 7);
}

// The Monday of the default weekly report (legacy rPeriod): this week, or last week on a Monday.
function defaultWeekMonday() {
  const today = indiaToday();
  return mondayOf(today) === today ? addDays(today, -7) : mondayOf(today);
}

// The month of the default monthly report (legacy rPeriod): this month, or last month on the 1st.
function defaultMonth() {
  const today = indiaToday();
  return addMonths(today.slice(0, 7), today.endsWith("-01") ? -1 : 0);
}

// A week's label as legacy shows it: "Week of Dec 7, 2026".
function weekLabel(monday: string) {
  const day = new Date(`${monday}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" });
  return `Week of ${day}`;
}

// A month's label as legacy shows it: "December 2026".
function monthLabel(month: string) {
  return new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Finds a member's id by first name, removed members too, as Asha.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members?all=true", { headers: await headersFor(request, asha.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Sends a POST to the API as Asha, checks it was accepted and returns the answer.
async function postAsAsha(request: APIRequestContext, path: string, data: object) {
  const response = await request.post(path, { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response.json();
}

// Changes an item as Asha and checks it saved.
async function patchItemAsAsha(request: APIRequestContext, id: number, changes: object) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status(), await response.text()).toBe(200);
}

// Adds a team member no other test uses, as Asha, so their report row starts at zero. Removed afterwards.
async function addMember(request: APIRequestContext): Promise<AddedMember> {
  const name = uniqueName("Rep");
  const member: AddedMember = await postAsAsha(request, "/api/members", { name, fullName: `${name} Tester` });
  addedMemberIds.push(member.id);
  return member;
}

// Creates an Ad hoc task or project as Asha with a unique title and the given fields; archived afterwards.
async function createItem(request: APIRequestContext, fields: Record<string, unknown>) {
  const title = uniqueName("e2e report ");
  const owner = fields.owner ?? (await findMemberId(request, asha.memberName));
  const item: { id: number } = await postAsAsha(request, "/api/items", { kind: "task", title, goalId: "_adhoc", actType: activityType, ...fields, owner });
  addedItemIds.push(item.id);
  return { id: item.id, title };
}

// Creates a task for the member, sends it for review and approves it as Asha, so it is done and counted today.
async function createApprovedTask(request: APIRequestContext, owner: AddedMember) {
  const task = await createItem(request, { owner: owner.id });
  await postAsAsha(request, `/api/items/${task.id}/submit-review`, { ask: "" });
  await postAsAsha(request, `/api/items/${task.id}/approve`, {});
  return task;
}

// Creates a blog post with today as its publish date and marks it Published as Asha, with a published link.
async function createPublishedContent(request: APIRequestContext) {
  const content = await createItem(request, { contentType: "blog", publishDate: indiaToday() });
  await patchItemAsAsha(request, content.id, { cstage: "published", publishedUrl: `https://example.com/${content.id}` });
  return content;
}

// Creates a company KPI as Asha with a target of 100 and every field the contract requires; archived afterwards.
async function createKpi(request: APIRequestContext) {
  const name = uniqueName("e2e kpi report ");
  const data = { name, group: "Email", unit: "#", target: 100, dir: "up", source: null, headline: false, level: "company", brand: null, member: null, archived: false };
  const kpi: { id: number } = await postAsAsha(request, "/api/kpis", data);
  addedKpiIds.push(kpi.id);
  return { id: kpi.id, name };
}

// Enters a KPI's value for a "YYYY-MM" month as Asha.
async function putKpiValue(request: APIRequestContext, kpiId: number, month: string, v: number) {
  const response = await request.put(`/api/kpi-values/${kpiId}/${month}`, { headers: await headersFor(request, asha.userName), data: { v } });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads a report from the API as Asha, for the period that holds the given day.
async function readReport(request: APIRequestContext, period: Report["period"], date: string): Promise<Report> {
  const response = await request.get(`/api/reports/${period}?date=${date}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// One section of a report answer by its id.
function sectionOf(report: Report, id: string): ReportSection {
  return report.sections.find((section) => section.id === id)!;
}

// The number under a tile label in the report's summary row.
function summaryValue(report: Report, tile: string): ReportCell {
  const summary = sectionOf(report, "summary");
  return summary.rows[0][summary.columns.indexOf(tile)];
}

// Signs in with the dev login as a seeded user and opens Reports from the main menu.
async function openReports(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  const loaded = waitForReport(page);
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.reportsLink, exact: true }).click();
  await expect(page.getByRole("main").getByRole("heading", { name: labels.title, exact: true })).toBeVisible();
  return loaded;
}

// Waits for the page's next GET /api/reports/<period> (JSON, not a file) and returns its answer.
async function waitForReport(page: Page, period?: Report["period"]): Promise<{ response: Response; report: Report }> {
  const response = await page.waitForResponse((answer) => {
    const path = new URL(answer.url()).pathname;
    return /^\/api\/reports\/(week|month|year)$/.test(path) && (!period || path.endsWith(`/${period}`));
  });
  expect(response.status()).toBe(200);
  return { response, report: await response.json() };
}

// Clicks a period button (Weekly, Monthly, Yearly, Previous period, Next period) and returns the report it loads.
async function clickAndWaitForReport(page: Page, buttonName: string, period?: Report["period"]) {
  const loaded = waitForReport(page, period);
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  return loaded;
}

// The <section> panel whose h2 is exactly the given title.
function panel(page: Page, title: string) {
  return page.getByRole("main").locator("section").filter({ has: page.getByRole("heading", { level: 2, name: title, exact: true }) }).last();
}

// A summary tile: the item of the "Report summary" list whose text is its number (or "—" / "n%") and its label.
function tile(page: Page, label: string) {
  return page
    .getByRole("list", { name: labels.summaryList })
    .getByRole("listitem")
    .filter({ hasText: new RegExp(`^\\s*(\\S+\\s*${label}|${label}\\s*\\S+)\\s*$`) });
}

// The number a summary tile shows.
async function readTile(page: Page, label: string) {
  return Number(((await tile(page, label).textContent()) ?? "").replace(label, "").trim());
}

// One cell of a section's table: the row that mentions rowText, under the column headed columnHeader.
async function sectionCell(section: Locator, rowText: string, columnHeader: string) {
  const headers = (await section.getByRole("columnheader").allTextContents()).map((text) => text.trim());
  const column = headers.indexOf(columnHeader);
  expect(column, `column "${columnHeader}" in ${headers.join(", ")}`).toBeGreaterThanOrEqual(0);
  return section.getByRole("row").filter({ hasText: rowText }).getByRole("cell").nth(column);
}

// Clicks a download button and returns the file's suggested name and its bytes.
async function downloadFrom(page: Page, buttonName: string) {
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  const download = await downloaded;
  return { fileName: download.suggestedFilename(), bytes: await readFile(await download.path()) };
}

// Saves Asha's and Mira's view choices before each test, in case the page keeps the period as a preference.
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira]) {
    const headers = await headersFor(request, user.userName);
    savedPrefs.push({ headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs });
  }
});

// Puts the view choices back, archives the added items and KPIs and removes the added members from the team.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
  const headers = await headersFor(request, asha.userName);
  for (const id of addedItemIds.splice(0)) await request.patch(`/api/items/${id}`, { headers, data: { archived: true } });
  for (const id of addedKpiIds.splice(0)) await request.patch(`/api/kpis/${id}`, { headers, data: { archived: true } });
  for (const id of addedMemberIds.splice(0)) await request.patch(`/api/members/${id}`, { headers, data: { active: false } });
});

test.describe("Reports page (F36)", () => {
  test("the menu opens Reports on this week with its header, period buttons and label", async ({ page }) => {
    await openReports(page, asha.userName);

    await expect(page.getByText(labels.kicker, { exact: true }).first()).toBeVisible();
    await expect(page.getByText(messages.subtitle)).toBeVisible();
    await expect(page.getByRole("button", { name: labels.downloadExcel, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: labels.downloadPdf, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: labels.weekly, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: labels.monthly, exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("button", { name: labels.yearly, exact: true })).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByRole("main").getByText(weekLabel(defaultWeekMonday()), { exact: true }).first()).toBeVisible();
  });

  test("the weekly report shows the eight tiles, the content pipeline and every section", async ({ page }) => {
    await openReports(page, asha.userName);

    for (const label of tileLabels) await expect(tile(page, label)).toBeVisible();
    const stages = panel(page, labels.pipeline).getByRole("list", { name: labels.pipelineList });
    for (const stage of pipelineStages) await expect(stages.getByRole("listitem").filter({ hasText: stage })).toBeVisible();
    for (const title of sectionTitles) await expect(panel(page, title)).toBeVisible();
    await expect(page.getByRole("heading", { level: 2, name: monthlyTitles.kpis, exact: true })).toHaveCount(0);
  });

  test("an approved task this year raises Completed and shows in its owner's By person row", async ({ page, request }) => {
    const owner = await addMember(request);
    const before = await readReport(request, "year", indiaToday());
    await createApprovedTask(request, owner);
    const after = await readReport(request, "year", indiaToday());
    expect(summaryValue(after, "Completed")).toBe(Number(summaryValue(before, "Completed")) + 1);

    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.yearly, "year");

    await expect.poll(() => readTile(page, "Completed")).toBe(summaryValue(after, "Completed"));
    const people = panel(page, "By person");
    await expect(await sectionCell(people, owner.name, "Completed")).toHaveText("1");
    await expect(await sectionCell(people, owner.name, "Activities")).toHaveText("1");
    await expect(await sectionCell(people, owner.name, "Approval rate")).toHaveText("100%");
  });

  test("a person with no reviews shows no data for approval rate", async ({ page, request }) => {
    const owner = await addMember(request);
    await openReports(page, asha.userName);

    await expect(await sectionCell(panel(page, "By person"), owner.name, "Approval rate")).toHaveText(messages.noData);
  });

  test("content published today shows under Content published and raises its tile", async ({ page, request }) => {
    const before = await readReport(request, "year", indiaToday());
    const content = await createPublishedContent(request);
    const after = await readReport(request, "year", indiaToday());
    expect(summaryValue(after, "Content published")).toBe(Number(summaryValue(before, "Content published")) + 1);

    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.yearly, "year");

    await expect.poll(() => readTile(page, "Content published")).toBe(summaryValue(after, "Content published"));
    const published = panel(page, "Content published");
    await expect(published.getByRole("row").filter({ hasText: content.title })).toBeVisible();
    await expect(await sectionCell(published, content.title, "Type")).toHaveText("Blog");
  });

  test("a task waiting for review shows under Decisions needed from Amit", async ({ page, request }) => {
    const task = await createItem(request, {});
    await postAsAsha(request, `/api/items/${task.id}/submit-review`, { ask: "" });
    await openReports(page, asha.userName);

    const row = panel(page, "Decisions needed from Amit").getByRole("row").filter({ hasText: task.title });
    await expect(row).toContainText("Approve or send back");
  });

  test("a project past its due date shows under Projects at risk", async ({ page, request }) => {
    const project = await createItem(request, { kind: "project", due: pastDue });
    await openReports(page, asha.userName);

    const row = panel(page, "Projects at risk").getByRole("row").filter({ hasText: project.title });
    await expect(row).toContainText("Past due Jan 15, 2020");
    await expect(panel(page, "Projects in progress").getByRole("row").filter({ hasText: project.title })).toBeVisible();
  });

  test("Previous period and Next period move the week in the query and the label", async ({ page }) => {
    await openReports(page, asha.userName);
    const monday = defaultWeekMonday();

    const previous = await clickAndWaitForReport(page, labels.previousPeriod, "week");
    expect(previous.report.from).toBe(addDays(monday, -7));
    expect(new URL(previous.response.url()).searchParams.get("date")).not.toBeNull();
    await expect(page.getByRole("main").getByText(weekLabel(addDays(monday, -7)), { exact: true }).first()).toBeVisible();

    const next = await clickAndWaitForReport(page, labels.nextPeriod, "week");
    expect(next.report.from).toBe(monday);
    await expect(page.getByRole("main").getByText(weekLabel(monday), { exact: true }).first()).toBeVisible();
  });

  test("Monthly and Yearly change the query and label, and Previous period moves them back", async ({ page }) => {
    await openReports(page, asha.userName);
    const month = defaultMonth();

    const monthly = await clickAndWaitForReport(page, labels.monthly, "month");
    expect(monthly.report.from).toBe(`${month}-01`);
    await expect(page.getByRole("button", { name: labels.monthly, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("main").getByText(monthLabel(month), { exact: true }).first()).toBeVisible();
    const lastMonth = await clickAndWaitForReport(page, labels.previousPeriod, "month");
    expect(lastMonth.report.from).toBe(`${addMonths(month, -1)}-01`);
    await expect(page.getByRole("main").getByText(monthLabel(addMonths(month, -1)), { exact: true }).first()).toBeVisible();

    const year = Number(indiaToday().slice(0, 4));
    const yearly = await clickAndWaitForReport(page, labels.yearly, "year");
    expect(yearly.report.from).toBe(`${year}-01-01`);
    await expect(page.getByRole("main").getByText(String(year), { exact: true }).first()).toBeVisible();
    const lastYear = await clickAndWaitForReport(page, labels.previousPeriod, "year");
    expect(lastYear.report.from).toBe(`${year - 1}-01-01`);
    await expect(page.getByRole("main").getByText(String(year - 1), { exact: true }).first()).toBeVisible();
  });

  test("an empty section shows Nothing in this period.", async ({ page }) => {
    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.yearly, "year");
    const { report } = await clickAndWaitForReport(page, labels.previousPeriod, "year");

    const empty = report.sections.filter((section) => section.available && section.rows.length === 0 && sectionTitles.includes(section.title));
    expect(empty.length, "last year has at least one empty section").toBeGreaterThan(0);
    for (const section of empty) await expect(panel(page, section.title)).toContainText(messages.empty);
  });

  test("Monthly shows a new KPI with its target, value and status", async ({ page, request }) => {
    const kpi = await createKpi(request);
    await putKpiValue(request, kpi.id, defaultMonth(), 120);
    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.monthly, "month");

    const kpis = panel(page, monthlyTitles.kpis);
    await expect(await sectionCell(kpis, kpi.name, "Level")).toHaveText("Company");
    await expect(await sectionCell(kpis, kpi.name, "Target")).toHaveText("100");
    await expect(await sectionCell(kpis, kpi.name, "Actual")).toHaveText("120");
    await expect(await sectionCell(kpis, kpi.name, "Status")).toHaveText("On target");
  });

  test("Monthly shows Not available yet. for Leads & engagement and Website health", async ({ page }) => {
    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.monthly, "month");

    await expect(panel(page, monthlyTitles.channels)).toContainText(messages.unavailable);
    await expect(panel(page, monthlyTitles.web)).toContainText(messages.unavailable);
  });

  test("Brand summary shows no data for the leads columns", async ({ page }) => {
    await openReports(page, asha.userName);

    await expect(panel(page, "Brand summary").getByRole("cell", { name: messages.noData, exact: true }).first()).toBeVisible();
  });

  test("Download Excel on the weekly report saves the week's .xlsx file", async ({ page }) => {
    await openReports(page, asha.userName);

    const { fileName, bytes } = await downloadFrom(page, labels.downloadExcel);
    expect(fileName).toBe(`Marketing-Desk-week-${defaultWeekMonday()}.xlsx`);
    expect(bytes.subarray(0, 2).toString("latin1")).toBe("PK");
  });

  test("Download PDF on the monthly report saves the month's .pdf file", async ({ page }) => {
    await openReports(page, asha.userName);
    await clickAndWaitForReport(page, labels.monthly, "month");

    const { fileName, bytes } = await downloadFrom(page, labels.downloadPdf);
    expect(fileName).toBe(`Marketing-Desk-${defaultMonth()}.pdf`);
    expect(bytes.subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  test("a member opens Reports and sees their own By person row", async ({ page }) => {
    await openReports(page, mira.userName);

    await expect(page.getByRole("main").getByRole("heading", { name: labels.title, exact: true })).toBeVisible();
    await expect(panel(page, "By person").getByRole("row").filter({ hasText: mira.memberName })).toBeVisible();
  });
});

test.describe("GET /api/reports/:period", () => {
  test("a weekly report covers Monday to Sunday with the sections in order", async ({ request }) => {
    const report = await readReport(request, "week", "2026-12-10");

    expect(report).toMatchObject({ period: "week", from: "2026-12-07", to: "2026-12-13" });
    expect(report.sections.map((section) => section.id)).toEqual(sectionIds);
    expect(report.sections.every((section) => section.available)).toBe(true);
  });

  test("a monthly report adds KPIs, and leads and website health as not available", async ({ request }) => {
    const report = await readReport(request, "month", "2026-02-14");

    expect(report).toMatchObject({ period: "month", from: "2026-02-01", to: "2026-02-28" });
    expect(report.sections.map((section) => section.id)).toEqual([...sectionIds, "kpis", "channels", "web"]);
    expect(sectionOf(report, "kpis").available).toBe(true);
    expect(sectionOf(report, "channels")).toMatchObject({ title: monthlyTitles.channels, available: false, rows: [] });
    expect(sectionOf(report, "web")).toMatchObject({ title: monthlyTitles.web, available: false, rows: [] });
  });

  test("a yearly report covers the calendar year", async ({ request }) => {
    const report = await readReport(request, "year", "2025-06-30");

    expect(report).toMatchObject({ period: "year", from: "2025-01-01", to: "2025-12-31" });
    expect(report.sections.map((section) => section.id)).toEqual(sectionIds);
  });

  test("an unknown period or file type is refused with 404 No such report.", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);
    for (const name of ["quarter", "week.csv", "month.xlsx.pdf", "year.json"]) {
      const response = await request.get(`/api/reports/${name}`, { headers });
      expect(response.status(), name).toBe(404);
      expect((await response.json()).error, name).toBe(messages.noSuchReport);
    }
  });

  test("a bad date is refused with 400", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);
    for (const date of ["2026-02-30", "yesterday", "2026-1-5", "0001-01-01"]) {
      expect((await request.get(`/api/reports/week?date=${date}`, { headers })).status(), date).toBe(400);
    }
  });

  test("a call with no one signed in is refused with 401", async ({ request }) => {
    expect((await request.get("/api/reports/week")).status()).toBe(401);
    expect((await request.get("/api/reports/week.xlsx")).status()).toBe(401);
  });

  test("an account linked to no team member is refused with 403", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);
    const miraId = await findMemberId(request, mira.memberName);
    expect((await request.patch(`/api/members/${miraId}`, { headers, data: { email: null } })).status()).toBe(200);
    try {
      const response = await request.get("/api/reports/month", { headers: await headersFor(request, mira.userName) });
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.unlinked);
    } finally {
      await request.patch(`/api/members/${miraId}`, { headers, data: { email: mira.email } });
    }
  });

  test("the yearly Excel file downloads with its name and safe headers", async ({ request }) => {
    const response = await request.get("/api/reports/year.xlsx?date=2026-05-01", { headers: await headersFor(request, asha.userName) });

    expect(response.status()).toBe(200);
    const responseHeaders = response.headers();
    expect(responseHeaders["content-type"]).toContain("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    expect(responseHeaders["content-disposition"]).toMatch(/^attachment; filename="Marketing-Desk-year-2026\.xlsx"/);
    expect(responseHeaders["x-content-type-options"]).toBe("nosniff");
    expect(responseHeaders["content-security-policy"]).toContain("sandbox");
    expect(responseHeaders["cache-control"]).toBe("private, no-store");
    expect((await response.body()).subarray(0, 2).toString("latin1")).toBe("PK");
  });

  test("the weekly PDF file downloads with its name and safe headers", async ({ request }) => {
    const response = await request.get("/api/reports/week.pdf?date=2026-12-10", { headers: await headersFor(request, asha.userName) });

    expect(response.status()).toBe(200);
    const responseHeaders = response.headers();
    expect(responseHeaders["content-type"]).toContain("application/pdf");
    expect(responseHeaders["content-disposition"]).toMatch(/^attachment; filename="Marketing-Desk-week-2026-12-07\.pdf"/);
    expect(responseHeaders["x-content-type-options"]).toBe("nosniff");
    expect(responseHeaders["content-security-policy"]).toContain("sandbox");
    expect(responseHeaders["cache-control"]).toBe("private, no-store");
    expect((await response.body()).subarray(0, 4).toString("latin1")).toBe("%PDF");
  });

  test("a member can read a report", async ({ request }) => {
    const response = await request.get("/api/reports/week", { headers: await headersFor(request, mira.userName) });

    expect(response.status(), await response.text()).toBe(200);
  });
});
