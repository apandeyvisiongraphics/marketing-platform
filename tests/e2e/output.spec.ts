import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 9-2: Output dashboard (SPEC F31; brief docs/briefs/9-dashboards.md, decisions 7, 8 and 9, section 5 "9-2").
 *
 * Expected behaviour, read from legacy/marketing-desk.html (outEvents to ACT.outtag, L:4344-4477):
 * - Counted: approved non-routine work on the day of approvedAt (else doneAt) inside the period, and each routine
 *   period ticked done whose period date is inside it, each times its quantity (qtyOf). Archived and DEMO items are
 *   left out (L:4348).
 * - Header "Measure" / "Output dashboard" / "Work delivered, counted by person, activity type and brand. …"; stats
 *   "Activities", "Approved work items", "Routine ticks", "On time", "Approval rate", "Approved, no activity type".
 * - Toolbar: "Month", "Quarter", "Year", "Custom"; Previous / Next / "This <period>" (Custom shows "From" and "To"
 *   instead); "By person", "By brand" (By brand adds "Person" with "Everyone"); "Show every activity type".
 * - Labels: month "December 2026" (fmtM long), quarter "Q4 2026" (qLabel), year "2026", custom
 *   "Dec 1, 2026 to Dec 10, 2026" (fmtD with the year).
 * - "People · <label>": Person, Activities, Approved work items, Routine ticks, On time, Approval rate. On time is the
 *   share of approved work with a due date finished by it; approval rate is approved out of approved plus sent back
 *   in the period on the person's items. Null shows "—" in legacy; our brief shows "no data".
 * - "Output by activity type · person|brand": one row per activity type with counts per column; clicking a number
 *   opens "<type> · <column>" with "N entry|entries · M activity|activities" and rows "… · approved <date>" or
 *   "… · routine ticked · <period>". Empty period: "No approved work or ticked routines in <label>.".
 * Our platform: the server counts (GET /api/output?from&to&by, Q31); the drill-down is a dialog (brief section 5).
 * The stats row has no "Approval rate" (the route gives no team totals); the per-person column stays. Matrix numbers
 * are buttons named "<row label> · <column>"; the toolbar groups are "Period" and "Group by".
 *
 * Test data: every test adds its own team member (removed from the team afterwards) and its own activity type or
 * brand (hidden afterwards), so counts are exact on a database other tests share. Approvals, send-backs and routine
 * ticks are always dated today, so those tests read the current month.
 *
 * Not tested yet:
 * - "Approved, no activity type" with a card and "Set activity type…" (toast "<title> · <type>"): no route makes a
 *   card without an activity type (the create schema requires one and nothing clears it), so only imported legacy
 *   data can have one. This needs an import fixture or a seeded card; ask the main session.
 * - Approval rate "no data" because of `unparsed` imported history (Q42): needs imported history.
 * - The "On time" stat across everyone: other tests' approvals of today change it.
 * - Legacy was read, not run in a browser, for this part.
 */

// The screen labels these tests assume (brief section 5, 9-2). The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  outputLink: "Output dashboard",
  stats: "Output stats",
  periodGroup: "Period",
  groupByGroup: "Group by",
  monthButton: "Month",
  quarterButton: "Quarter",
  yearButton: "Year",
  customButton: "Custom",
  previousPeriod: "Previous period",
  nextPeriod: "Next period",
  thisYear: "This year",
  fromField: "From",
  toField: "To",
  byBrand: "By brand",
  personSelect: "Person",
  closeButton: "Close",
};

// The legacy texts these tests expect.
const messages = {
  subtitle: /^Work delivered, counted by person, activity type and brand\./,
  noData: "no data",
  unlinked: "No team member is linked to this email.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira", email: "mira@example.com" };

// A due date long past and one far ahead, so approving today is late or on time.
const pastDue = "2020-01-15";
const futureDue = "2099-12-31";

type AddedMember = { id: number; name: string };
type ListValue = { code: string; name: string };
type OutputAnswer = {
  rows: { key: string; actType: string; count: number }[];
  people: { member: number; activities: number; approvedItems: number; routineTicks: number; onTimePct: number | null; approvalRatePct: number | null }[];
};

// The members, activity types and brands each test adds, cleaned up after it.
const addedMemberIds: number[] = [];
const addedListValues: { list: string; value: ListValue }[] = [];
// The saved view choices (period, grouping) of the users a test signs in as, put back after it.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];

// Makes a short name no other test or run uses.
function uniqueName(what: string) {
  return `${what}${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
}

// Today in India as "YYYY-MM-DD", the day the server dates approvals and periods by.
function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// The last day of a month given as year and month number (1-12), as "YYYY-MM-DD".
function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
}

// The first and last day of the India month that is `offset` months from now, with its legacy label ("December 2026").
function monthPeriod(offset = 0) {
  const today = indiaToday();
  const first = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + offset, 1));
  const year = first.getUTCFullYear();
  const month = first.getUTCMonth() + 1;
  const label = first.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", year: "numeric" });
  return { from: first.toISOString().slice(0, 10), to: lastDayOfMonth(year, month), label };
}

// The first and last day of the current India quarter, with its legacy label ("Q4 2026").
function currentQuarterPeriod() {
  const today = indiaToday();
  const year = Number(today.slice(0, 4));
  const quarter = Math.floor((Number(today.slice(5, 7)) - 1) / 3) + 1;
  const firstMonth = String(quarter * 3 - 2).padStart(2, "0");
  return { from: `${year}-${firstMonth}-01`, to: lastDayOfMonth(year, quarter * 3), label: `Q${quarter} ${year}` };
}

// The first and last day of the India year that is `offset` years from now, labelled with the year.
function yearPeriod(offset = 0) {
  const year = Number(indiaToday().slice(0, 4)) + offset;
  return { from: `${year}-01-01`, to: `${year}-12-31`, label: String(year) };
}

// A day as the drill-down rows write it, such as "Dec 10" (legacy fmtD, current year).
function shortDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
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

// Adds a team member no other test uses, as Asha, so their counts start at zero. Removed from the team afterwards.
async function addMember(request: APIRequestContext): Promise<AddedMember> {
  const name = uniqueName("Out");
  const response = await request.post("/api/members", { headers: await headersFor(request, asha.userName), data: { name, fullName: `${name} Tester` } });
  expect(response.status(), await response.text()).toBe(201);
  const member: AddedMember = await response.json();
  addedMemberIds.push(member.id);
  return member;
}

// Adds a value to a settings list (activityTypes or brands) as Asha, so only this test's work uses it.
async function addListValue(request: APIRequestContext, list: "activityTypes" | "brands", what: string): Promise<ListValue> {
  const name = uniqueName(what);
  const code = name.toLowerCase();
  const fields = list === "activityTypes" ? { area: "content" } : {};
  const response = await request.put(`/api/settings/lists/${list}/${code}`, { headers: await headersFor(request, asha.userName), data: { name, ...fields } });
  expect(response.status(), await response.text()).toBe(200);
  const value = { code, name };
  addedListValues.push({ list, value });
  return value;
}

// Sends a POST to the API as Asha and checks it was accepted.
async function postAsAsha(request: APIRequestContext, path: string, data: object) {
  const response = await request.post(path, { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBeLessThan(300);
  return response;
}

// Creates a one-off task as Asha for the member with the given activity type and extra fields, waiting for review.
async function createTaskInReview(request: APIRequestContext, owner: AddedMember, actType: string, fields: object = {}) {
  const title = uniqueName("e2e output task ");
  const response = await postAsAsha(request, "/api/items", { kind: "task", title, owner: owner.id, goalId: "_adhoc", actType, ...fields });
  const item: { id: number } = await response.json();
  await postAsAsha(request, `/api/items/${item.id}/submit-review`, { ask: "" });
  return { id: item.id, title };
}

// Creates a task for the member and approves it as Asha, so it counts today.
async function createApprovedTask(request: APIRequestContext, owner: AddedMember, actType: string, fields: object = {}) {
  const task = await createTaskInReview(request, owner, actType, fields);
  await postAsAsha(request, `/api/items/${task.id}/approve`, {});
  return task;
}

// Creates a task for the member and sends it back with a note as Asha.
async function createSentBackTask(request: APIRequestContext, owner: AddedMember, actType: string) {
  const task = await createTaskInReview(request, owner, actType);
  await postAsAsha(request, `/api/items/${task.id}/send-back`, { note: "Redo the intro" });
  return task;
}

// Changes an item through the API as Asha (archive or DEMO label) and checks it saved.
async function patchItemAsAsha(request: APIRequestContext, id: number, changes: object) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status(), await response.text()).toBe(200);
}

// Creates a daily routine for the member as Asha and ticks today done, so one tick counts this month.
// With no owner, Asha made the routine and ticks it, so legacy `owner || by` counts it under Asha.
async function createTickedRoutine(request: APIRequestContext, owner: AddedMember | null, actType: string) {
  const title = uniqueName("e2e output routine ");
  const response = await postAsAsha(request, "/api/items", { kind: "routine", cadence: "daily", title, owner: owner?.id ?? null, goalId: "_adhoc", actType });
  const routine: { id: number } = await response.json();
  const tick = await request.put(`/api/items/${routine.id}/log/${indiaToday()}`, { headers: await headersFor(request, asha.userName), data: { s: "done" } });
  expect(tick.status(), await tick.text()).toBe(200);
  return { id: routine.id, title };
}

// Reads GET /api/output for the current month as Asha.
async function readOutputThisMonth(request: APIRequestContext, by: "person" | "brand" = "person"): Promise<OutputAnswer> {
  const { from, to } = monthPeriod();
  const response = await request.get(`/api/output?from=${from}&to=${to}&by=${by}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Signs in with the dev login as a seeded user and opens the Output dashboard from the menu.
async function openOutput(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.outputLink }).click();
}

// The people table of the "People · …" panel, the only table with a "Person" column.
function peopleTable(page: Page) {
  return page.getByRole("table").filter({ has: page.getByRole("columnheader", { name: "Person", exact: true }) });
}

// One cell of a table: the row that mentions rowText, under the column headed columnHeader.
async function tableCell(table: Locator, rowText: string, columnHeader: string) {
  const headers = (await table.getByRole("columnheader").allTextContents()).map((text) => text.trim());
  const column = headers.indexOf(columnHeader);
  expect(column, `column "${columnHeader}" in ${headers.join(", ")}`).toBeGreaterThanOrEqual(0);
  return table.getByRole("row").filter({ hasText: rowText }).getByRole("cell").nth(column);
}

// The cell of a person's row in the "People · …" panel under the given column.
async function peopleCell(page: Page, memberName: string, column: string) {
  const people = peopleTable(page);
  await expect(people.getByRole("row").filter({ hasText: memberName })).toBeVisible();
  return tableCell(people, memberName, column);
}

// The tile of one stat in the "Output stats" list, found by its exact label.
function statTile(page: Page, label: string) {
  return page.getByRole("list", { name: labels.stats }).getByRole("listitem").filter({ has: page.getByText(label, { exact: true }) });
}

// The number shown on a stat tile.
async function readStat(page: Page, label: string) {
  return Number((await statTile(page, label).textContent())!.replace(label, "").trim());
}

// A toolbar button inside its named group ("Period" or "Group by").
function toolbarButton(page: Page, group: string, name: string) {
  return page.getByRole("group", { name: group }).getByRole("button", { name, exact: true });
}

// A number in the activity-type table, a button named "<row label> · <column>" (person or brand name).
function matrixNumber(page: Page, rowLabel: string, column: string) {
  return page.getByRole("button", { name: `${rowLabel} · ${column}`, exact: true });
}

// Waits for the page to ask GET /api/output for exactly this period (and grouping, when given).
function waitForOutputQuery(page: Page, from: string, to: string, by?: string) {
  return page.waitForRequest((sent) => {
    const address = new URL(sent.url());
    const query = address.searchParams;
    return address.pathname === "/api/output" && query.get("from") === from && query.get("to") === to && (!by || query.get("by") === by);
  });
}

// Saves Asha's and Mira's view choices before each test: the page keeps the period and grouping as preferences.
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira]) {
    const headers = await headersFor(request, user.userName);
    savedPrefs.push({ headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs });
  }
});

// Puts the view choices back, removes the added members from the team and hides the added list values.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
  const headers = await headersFor(request, asha.userName);
  for (const id of addedMemberIds.splice(0)) await request.patch(`/api/members/${id}`, { headers, data: { active: false } });
  for (const { list, value } of addedListValues.splice(0)) {
    await request.put(`/api/settings/lists/${list}/${value.code}`, { headers, data: { name: value.name, hidden: true } });
  }
});

test.describe("Output dashboard page (F31)", () => {
  test("the menu opens the page with its header, stats and the current month", async ({ page }) => {
    await openOutput(page, asha.userName);

    await expect(page.getByText("Measure", { exact: true }).first()).toBeVisible();
    await expect(page.getByRole("heading", { name: "Output dashboard", exact: true })).toBeVisible();
    await expect(page.getByText(messages.subtitle)).toBeVisible();
    for (const stat of ["Activities", "Approved work items", "Routine ticks", "On time", "Approved, no activity type"]) {
      await expect(statTile(page, stat)).toBeVisible();
    }
    await expect(statTile(page, "Approval rate")).toHaveCount(0);
    await expect(toolbarButton(page, labels.periodGroup, labels.monthButton)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${monthPeriod().label}`) })).toBeVisible();
  });

  test("an approved task with quantity 3 counts 3 under its activity type and its owner", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createApprovedTask(request, owner, activityType.code, { qty: 3 });
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Activities")).toHaveText("3");
    await expect(await peopleCell(page, owner.name, "Approved work items")).toHaveText("1");
    await expect(await peopleCell(page, owner.name, "Routine ticks")).toHaveText("0");
    await expect(matrixNumber(page, activityType.name, owner.name)).toHaveText("3");
  });

  test("the API counts an approved task with quantity 3 under its owner and activity type", async ({ request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createApprovedTask(request, owner, activityType.code, { qty: 3 });

    const output = await readOutputThisMonth(request);
    expect(output.rows.filter((row) => row.actType === activityType.code)).toEqual([{ key: String(owner.id), actType: activityType.code, count: 3 }]);
    expect(output.people.find((person) => person.member === owner.id)).toMatchObject({ activities: 3, approvedItems: 1, routineTicks: 0 });
  });

  test("the Activities and Approved work items stats grow by the new approved work", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await openOutput(page, asha.userName);
    await expect(await peopleCell(page, owner.name, "Activities")).toHaveText("0");
    const activitiesBefore = await readStat(page, "Activities");
    const itemsBefore = await readStat(page, "Approved work items");

    await createApprovedTask(request, owner, activityType.code, { qty: 3 });
    await openOutput(page, asha.userName);
    await expect(await peopleCell(page, owner.name, "Activities")).toHaveText("3");

    expect(await readStat(page, "Activities")).toBe(activitiesBefore + 3);
    expect(await readStat(page, "Approved work items")).toBe(itemsBefore + 1);
  });

  test("By brand shows approved work under its brand", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    const brand = await addListValue(request, "brands", "Brand");
    await createApprovedTask(request, owner, activityType.code, { qty: 3, brand: brand.code });
    await openOutput(page, asha.userName);

    const query = waitForOutputQuery(page, monthPeriod().from, monthPeriod().to, "brand");
    await toolbarButton(page, labels.groupByGroup, labels.byBrand).click();
    await query;

    await expect(toolbarButton(page, labels.groupByGroup, labels.byBrand)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: /^Output by activity type · brand/ })).toBeVisible();
    await expect(matrixNumber(page, activityType.name, brand.name)).toHaveText("3");
    const output = await readOutputThisMonth(request, "brand");
    expect(output.rows.filter((row) => row.actType === activityType.code)).toEqual([{ key: brand.code, actType: activityType.code, count: 3 }]);
  });

  test("By brand with a person chosen shows only that person's work", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    const brand = await addListValue(request, "brands", "Brand");
    await createApprovedTask(request, owner, activityType.code, { qty: 3, brand: brand.code });
    await openOutput(page, asha.userName);
    await toolbarButton(page, labels.groupByGroup, labels.byBrand).click();

    await page.getByLabel(labels.personSelect, { exact: true }).selectOption({ label: owner.name });
    await expect(page.getByRole("heading", { name: /^Output by activity type · brand/ })).toBeVisible();
    await expect(matrixNumber(page, activityType.name, brand.name)).toHaveText("3");

    await page.getByLabel(labels.personSelect, { exact: true }).selectOption({ label: mira.memberName });
    await expect(matrixNumber(page, activityType.name, brand.name)).toHaveCount(0);
  });

  test("a routine with no owner ticked by Asha counts under Asha", async ({ page, request }) => {
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createTickedRoutine(request, null, activityType.code);
    await openOutput(page, asha.userName);

    await expect(matrixNumber(page, activityType.name, asha.memberName)).toHaveText("1");
    const output = await readOutputThisMonth(request);
    const ashaId = await findMemberId(request, asha.memberName);
    expect(output.rows.filter((row) => row.actType === activityType.code)).toEqual([{ key: String(ashaId), actType: activityType.code, count: 1 }]);
  });

  test("a routine ticked done counts as a routine tick", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createTickedRoutine(request, owner, activityType.code);
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Routine ticks")).toHaveText("1");
    await expect(await peopleCell(page, owner.name, "Approved work items")).toHaveText("0");
    const output = await readOutputThisMonth(request);
    expect(output.people.find((person) => person.member === owner.id)).toMatchObject({ activities: 1, approvedItems: 0, routineTicks: 1 });
  });

  test("an archived approved task does not count", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    const task = await createApprovedTask(request, owner, activityType.code, { qty: 3 });
    await patchItemAsAsha(request, task.id, { archived: true });
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Activities")).toHaveText("0");
    const output = await readOutputThisMonth(request);
    expect(output.rows.filter((row) => row.actType === activityType.code)).toEqual([]);
  });

  test("a DEMO approved task does not count", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    const task = await createApprovedTask(request, owner, activityType.code, { qty: 3 });
    await patchItemAsAsha(request, task.id, { demo: true });
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Activities")).toHaveText("0");
    const output = await readOutputThisMonth(request);
    expect(output.rows.filter((row) => row.actType === activityType.code)).toEqual([]);
  });

  test("approval rate is 50% after one approval and one send-back", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createApprovedTask(request, owner, activityType.code);
    await createSentBackTask(request, owner, activityType.code);
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Approval rate")).toHaveText("50%");
    const output = await readOutputThisMonth(request);
    expect(output.people.find((person) => person.member === owner.id)!.approvalRatePct).toBe(50);
  });

  test("approval rate and on time show no data for a person with no reviews", async ({ page, request }) => {
    const owner = await addMember(request);
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "Approval rate")).toHaveText(messages.noData);
    await expect(await peopleCell(page, owner.name, "On time")).toHaveText(messages.noData);
    const output = await readOutputThisMonth(request);
    expect(output.people.find((person) => person.member === owner.id)).toMatchObject({ approvalRatePct: null, onTimePct: null });
  });

  test("on time is 50% when one of two approved tasks was finished after its due date", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    await createApprovedTask(request, owner, activityType.code, { due: futureDue });
    await createApprovedTask(request, owner, activityType.code, { due: pastDue });
    await openOutput(page, asha.userName);

    await expect(await peopleCell(page, owner.name, "On time")).toHaveText("50%");
    const output = await readOutputThisMonth(request);
    expect(output.people.find((person) => person.member === owner.id)!.onTimePct).toBe(50);
  });

  test("clicking a number opens the drill-down listing the approved task", async ({ page, request }) => {
    const owner = await addMember(request);
    const activityType = await addListValue(request, "activityTypes", "Type");
    const task = await createApprovedTask(request, owner, activityType.code, { qty: 3 });
    await openOutput(page, asha.userName);

    await matrixNumber(page, activityType.name, owner.name).click();

    const drillDown = page.getByRole("dialog", { name: `${activityType.name} · ${owner.name}`, exact: true });
    await expect(drillDown).toContainText("1 entry · 3 activities");
    await expect(drillDown).toContainText(task.title);
    await expect(drillDown).toContainText(`approved ${shortDay(indiaToday())}`);
    await drillDown.getByRole("button", { name: labels.closeButton, exact: true }).click();
    await expect(drillDown).toBeHidden();
  });

  test("a far-past custom period shows zeros and the empty message", async ({ page }) => {
    await openOutput(page, asha.userName);
    await toolbarButton(page, labels.periodGroup, labels.customButton).click();
    await page.getByLabel(labels.fromField, { exact: true }).fill("2001-01-01");
    const query = waitForOutputQuery(page, "2001-01-01", "2001-01-31");
    await page.getByLabel(labels.toField, { exact: true }).fill("2001-01-31");
    await query;

    const label = "Jan 1, 2001 to Jan 31, 2001";
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${label}`) })).toBeVisible();
    await expect(page.getByText(`No approved work or ticked routines in ${label}.`)).toBeVisible();
    for (const stat of ["Activities", "Approved work items", "Routine ticks", "Approved, no activity type"]) {
      expect(await readStat(page, stat)).toBe(0);
    }
  });

  test("Previous period moves to last month in the label and the query", async ({ page }) => {
    await openOutput(page, asha.userName);
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${monthPeriod().label}`) })).toBeVisible();

    const lastMonth = monthPeriod(-1);
    const query = waitForOutputQuery(page, lastMonth.from, lastMonth.to);
    await page.getByRole("button", { name: labels.previousPeriod, exact: true }).click();
    await query;

    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${lastMonth.label}`) })).toBeVisible();
  });

  test("Quarter and Year change the label and the query, and This year comes back", async ({ page }) => {
    await openOutput(page, asha.userName);
    const quarter = currentQuarterPeriod();
    const quarterQuery = waitForOutputQuery(page, quarter.from, quarter.to);
    await toolbarButton(page, labels.periodGroup, labels.quarterButton).click();
    await quarterQuery;
    await expect(toolbarButton(page, labels.periodGroup, labels.quarterButton)).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${quarter.label}`) })).toBeVisible();

    const year = yearPeriod();
    const yearQuery = waitForOutputQuery(page, year.from, year.to);
    await toolbarButton(page, labels.periodGroup, labels.yearButton).click();
    await yearQuery;
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${year.label}`) })).toBeVisible();

    const lastYear = yearPeriod(-1);
    const lastYearQuery = waitForOutputQuery(page, lastYear.from, lastYear.to);
    await page.getByRole("button", { name: labels.previousPeriod, exact: true }).click();
    await lastYearQuery;
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${lastYear.label}`) })).toBeVisible();

    await page.getByRole("button", { name: labels.thisYear, exact: true }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${year.label}`) })).toBeVisible();
  });

  test("Next period moves from last month back to this month", async ({ page }) => {
    await openOutput(page, asha.userName);
    await page.getByRole("button", { name: labels.previousPeriod, exact: true }).click();
    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${monthPeriod(-1).label}`) })).toBeVisible();

    const thisMonth = monthPeriod();
    const query = waitForOutputQuery(page, thisMonth.from, thisMonth.to);
    await page.getByRole("button", { name: labels.nextPeriod, exact: true }).click();
    await query;

    await expect(page.getByRole("heading", { name: new RegExp(`^People · ${thisMonth.label}`) })).toBeVisible();
  });

  test("a member sees the page with their own row", async ({ page }) => {
    await openOutput(page, mira.userName);

    await expect(page.getByRole("heading", { name: "Output dashboard", exact: true })).toBeVisible();
    await expect(peopleTable(page).getByRole("row").filter({ hasText: mira.memberName })).toBeVisible();
  });
});

test.describe("GET /api/output", () => {
  test("a query without by, with from after to, too long or with a bad day is refused with 400", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);
    for (const query of [
      "from=2026-01-01&to=2026-01-31",
      "from=2026-02-01&to=2026-01-31&by=person",
      "from=2025-01-01&to=2026-01-02&by=person",
      "from=2026-02-30&to=2026-03-01&by=person",
      "from=2026-01-01&to=2026-01-31&by=team",
    ]) {
      expect((await request.get(`/api/output?${query}`, { headers })).status(), query).toBe(400);
    }
  });

  test("an account linked to no team member is refused with 403", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);
    const miraId = await findMemberId(request, mira.memberName);
    expect((await request.patch(`/api/members/${miraId}`, { headers, data: { email: null } })).status()).toBe(200);
    try {
      const { from, to } = monthPeriod();
      const response = await request.get(`/api/output?from=${from}&to=${to}&by=person`, { headers: await headersFor(request, mira.userName) });
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.unlinked);
    } finally {
      await request.patch(`/api/members/${miraId}`, { headers, data: { email: mira.email } });
    }
  });
});
