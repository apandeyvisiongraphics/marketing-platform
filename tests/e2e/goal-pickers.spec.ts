import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 6-4: real goals in every goal picker and grouping (brief docs/briefs/6-goals.md section 8, decision 5;
 * DECISIONS "Ad hoc work in the weekly sheet").
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai,
 * so it cannot hold a goal in a browser; the behaviour is read from the code:
 * - goalOpts (L:1995): "No goal", "Ad hoc / business as usual", then the not-archived goals by order, each
 *   "<title> · <quarter>". Our quarter label is the code itself, e.g. "3412-Q2" (decision 5). goalOptsReq (L:3761)
 *   is the same list with "Choose a goal (required)" first. The item drawer's goalSel (L:3756-3760) uses the same labels.
 * - The filter bar's Goal select (L:1531) offers each not-archived goal; the tests pick it by its id, as the brief asks
 *   for goalOpts labels there and legacy shows the title only.
 * - Kanban by Goal (goalCols L:1564): "No goal" (folded), "Ad hoc / business as usual", then one column per
 *   not-archived goal by order, named by its title. A drop saves goalId.
 * - The item list's Goal column shows the goal title (L:3153 export, listView).
 * - Bulk edit's preview reads "Will change: Goal → <title>" (brief section 8).
 * - Weekly sheet (ACT.sheet L:3385): open work grouped under the goal title. Legacy files ad hoc work under
 *   "Not linked to a goal" (its lookup finds no "_adhoc" goal); we group it under "Ad hoc / business as usual"
 *   (DECISIONS 2026-12-09, legacy bug).
 *
 * - A goal that is archived but still set on a record stays shown as its title, so a select never loses the current
 *   value (brief section 8), and its work keeps a Kanban column named by that title rather than falling into "No goal"
 *   (review request). The Kanban "+ Task" in a goal column opens the create modal with that goal picked.
 *
 * Not tested here: the Pipeline goal filter, ProjectScorecard and ProjectTimeline goal groups, MyWorkRow detail,
 * and a deleted goal still set on a record.
 *
 * Test data: every goal gets a unique title in its own far-future quarter, so the tests pass on an empty database.
 * The goals and quarters a test made are archived afterwards, so pickers and boards do not keep growing.
 */

// The screen labels these tests use, from the existing item, request and Kanban specs.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  newTaskButton: "+ Task",
  newTaskDialog: "New one-off task",
  title: "Title",
  goal: "Goal",
  activityType: "Activity type",
  createAndOpen: "Create and open",
  drawer: "Edit",
  search: "Search",
  groupBy: "Group by",
  bulkEditButton: "Bulk edit…",
  newRequestButton: "+ New request",
  newRequestDialog: "New marketing work request",
  whatIsNeeded: "What is needed",
  addToPipeline: "Add to pipeline",
  convertButton: "Convert to work…",
  convertDialog: "Convert to work",
  createAndLink: "Create and link",
  weeklySheet: "Weekly sheet",
};

// The name the app gives Ad hoc work in pickers, Kanban columns and the weekly sheet.
const adHocGoal = "Ad hoc / business as usual";

// The seeded dev users: the admin and the ops user with `goals`, who owns the test work.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };

type StoredGoal = { id: number; title: string; quarter: string | null };
type StoredItem = { id: number; title: string; goalId: number | string | null };
type StoredRequest = { id: number; title: string; goalId: number | string | null; convertedTo: number | null };

// The quarters and goals a test created, archived after it.
let createdQuarters: string[] = [];
let createdGoals: number[] = [];

// The largest order a quarter can have (PostgreSQL integer), where finished test quarters are put out of the way.
const lastPossibleOrder = 2147483647;

// Makes a title no other test or run uses, so a search shows only this test's rows and cards.
function uniqueTitle(what: string) {
  return `e2e goal picker ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Reads the team member id linked to Manu, who owns the work these tests make.
async function findManuMemberId(request: APIRequestContext): Promise<number> {
  const me = await (await request.get("/api/me", { headers: await headersFor(request, manu.userName) })).json();
  return me.memberId;
}

// Picks a far-future quarter code (years 3000-8999) that is not in the list yet.
async function pickUnusedQuarter(request: APIRequestContext): Promise<string> {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, manu.userName) })).json();
  const used: string[] = settings.quarters.map((quarter: { id: string }) => quarter.id);
  for (;;) {
    const code = `${3000 + Math.floor(Math.random() * 6000)}-Q${1 + Math.floor(Math.random() * 4)}`;
    if (!used.includes(code)) return code;
  }
}

// Creates a shown quarter as Manu and returns its code.
async function createQuarter(request: APIRequestContext): Promise<string> {
  const code = await pickUnusedQuarter(request);
  const response = await request.put(`/api/settings/quarters/${code}`, { headers: await headersFor(request, manu.userName), data: {} });
  expect(response.status(), await response.text()).toBe(200);
  createdQuarters.push(code);
  return code;
}

// Creates a goal as Manu in a new quarter of its own, then applies any extra changes (such as archived), and returns it.
async function createGoal(request: APIRequestContext, title: string, changes?: object): Promise<StoredGoal> {
  const headers = await headersFor(request, manu.userName);
  const quarter = await createQuarter(request);
  const created = await request.post("/api/goals", { headers, data: { title, quarter, owner: await findManuMemberId(request) } });
  expect(created.status(), await created.text()).toBe(201);
  const goal: StoredGoal = await created.json();
  createdGoals.push(goal.id);
  if (!changes) return goal;
  const changed = await request.patch(`/api/goals/${goal.id}`, { headers, data: changes });
  expect(changed.status(), await changed.text()).toBe(200);
  return changed.json();
}

// Archives a goal as Manu, as the goal drawer's ⋯ menu does.
async function archiveGoal(request: APIRequestContext, id: number) {
  const response = await request.patch(`/api/goals/${id}`, { headers: await headersFor(request, manu.userName), data: { archived: true } });
  expect(response.status(), await response.text()).toBe(200);
}

// The goal's option text in every goal picker: "<title> · <quarter code>" (goalOpts L:1995, decision 5).
function optionLabel(goal: StoredGoal) {
  return `${goal.title} · ${goal.quarter}`;
}

// Creates a one-off task as Manu, owned by Manu, linked to the given goal (or "_adhoc"), and returns it.
async function createTask(request: APIRequestContext, title: string, goalId: number | "_adhoc"): Promise<StoredItem> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, manu.userName),
    data: { kind: "task", title, owner: await findManuMemberId(request), goalId, actType: "c_blog" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Reads one item as Manu, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, manu.userName) })).json();
}

// Adds a video request as Asha with the given extra fields and returns it.
async function createRequest(request: APIRequestContext, title: string, fields: object = {}): Promise<StoredRequest> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium", assignee: await findManuMemberId(request), ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Lists every request that is not deleted, as Asha.
async function listRequests(request: APIRequestContext): Promise<StoredRequest[]> {
  return (await request.get("/api/requests", { headers: await headersFor(request, asha.userName) })).json();
}

// Reads one request as Asha.
async function readRequest(request: APIRequestContext, id: number): Promise<StoredRequest> {
  return (await request.get(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// Signs in as Manu, opens the Work plan in the given view (List or Kanban) and searches for the given text.
async function openWorkPlan(page: Page, view: "List" | "Kanban", search: string) {
  await signInAs(page, manu.userName);
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: view, exact: true }).click();
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// Signs in as Manu, opens the Work plan and its "+ Task" modal, and returns the modal.
async function openNewTaskModal(page: Page) {
  await signInAs(page, manu.userName);
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("button", { name: labels.newTaskButton, exact: true }).click();
  return page.getByRole("dialog", { name: labels.newTaskDialog });
}

// The item or request drawer (both are named "Edit", as in legacy).
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The Goal select inside the given dialog.
function goalSelect(dialog: Locator) {
  return dialog.getByRole("combobox", { name: labels.goal, exact: true });
}

// The option a select shows as chosen.
function chosenOption(select: Locator) {
  return select.locator("option:checked");
}

// Runs a step and waits for the PATCH it sends to the given address, then returns the sent body and the answer's status.
async function doAndWaitForPatch(page: Page, address: string, step: () => Promise<unknown>) {
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(address));
  await step();
  const response = await saved;
  return { body: response.request().postDataJSON(), status: response.status() };
}

// A Kanban column, found by its title.
function column(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

// The drag handle of the Kanban card with the given title.
function handle(page: Page, title: string) {
  return page.getByRole("button", { name: `Move ${title}. Drag, or use the arrow keys.`, exact: true });
}

// Drags a card by its handle with the mouse into the given column, as the Kanban spec does.
async function dragCardTo(page: Page, title: string, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const from = (await handle(page, title).boundingBox())!;
  const to = (await target.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
  await page.mouse.up();
}

// Signs in as Manu, opens My work, clicks "Weekly sheet" and returns the downloaded page's HTML.
async function downloadManusWeeklySheet(page: Page): Promise<string> {
  await signInAs(page, manu.userName);
  await page.getByRole("link", { name: /^My work/ }).click();
  await expect(page.getByRole("heading", { name: "My work", exact: true })).toBeVisible();
  const downloadStarted = page.waitForEvent("download");
  await page.getByRole("link", { name: labels.weeklySheet }).click();
  return readFile((await (await downloadStarted).path())!, "utf8");
}

// The part of the weekly sheet under one goal group heading (<div class="g">name</div>), up to the next group or section.
function sheetGroup(html: string, groupName: string): string {
  const group = html.split('<div class="g">').find((part) => part.startsWith(`${groupName}</div>`));
  return (group ?? "").split("<h2>")[0];
}

// Manu's prefs, put back after each test because the Work plan saves its view and grouping.
let savedPrefs: { headers: Record<string, string>; prefs: unknown } | null = null;

test.beforeEach(async ({ request }) => {
  createdQuarters = [];
  createdGoals = [];
  const headers = await headersFor(request, manu.userName);
  savedPrefs = { headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs };
});

// Closes the page so no save is still waiting, puts back Manu's prefs, then archives the test's goals and quarters.
test.afterEach(async ({ page, request }) => {
  await page.close();
  await request.put("/api/me/prefs", { headers: savedPrefs!.headers, data: { prefs: savedPrefs!.prefs } });
  const headers = await headersFor(request, manu.userName);
  for (const id of createdGoals) await request.patch(`/api/goals/${id}`, { headers, data: { archived: true } });
  for (const code of createdQuarters) {
    await request.put(`/api/settings/quarters/${code}`, { headers, data: { archived: true, order: lastPossibleOrder } });
  }
});

test.describe("Item goal pickers", () => {
  test("the create item modal offers a new goal as title and quarter, and creating with it saves the goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("create modal goal"));
    const title = uniqueTitle("create modal task");
    const dialog = await openNewTaskModal(page);

    await dialog.getByLabel(labels.title, { exact: true }).fill(title);
    await goalSelect(dialog).selectOption({ label: optionLabel(goal) });
    await dialog.getByLabel(labels.activityType).selectOption({ label: "Blog" });
    await dialog.getByRole("button", { name: labels.createAndOpen }).click();

    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(title);
    const itemId = Number(new URL(page.url()).hash.replace("#item-", ""));
    expect((await readItem(request, itemId)).goalId).toBe(goal.id);
  });

  test("the create item modal does not offer an archived goal", async ({ page, request }) => {
    const shownGoal = await createGoal(request, uniqueTitle("shown goal"));
    const archivedGoal = await createGoal(request, uniqueTitle("archived goal"), { archived: true });
    const dialog = await openNewTaskModal(page);

    await expect(goalSelect(dialog).getByRole("option", { name: optionLabel(shownGoal), exact: true })).toHaveCount(1);
    await expect(goalSelect(dialog).getByRole("option", { name: archivedGoal.title })).toHaveCount(0);
  });

  test("the item drawer's Goal select moves an item from Ad hoc to a goal and shows its title", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("drawer goal"));
    const item = await createTask(request, uniqueTitle("drawer task"), "_adhoc");
    await signInAs(page, manu.userName, `/#item-${item.id}`);
    const select = goalSelect(drawer(page));
    await expect(chosenOption(select)).toHaveText(adHocGoal);

    const save = await doAndWaitForPatch(page, `/api/items/${item.id}`, () => select.selectOption({ label: optionLabel(goal) }));

    expect(save).toEqual({ body: { goalId: goal.id }, status: 200 });
    expect((await readItem(request, item.id)).goalId).toBe(goal.id);
    await expect(chosenOption(select)).toContainText(goal.title);
  });

  test("the item drawer still shows an archived goal's title as the chosen goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("archived drawer goal"));
    const item = await createTask(request, uniqueTitle("archived drawer task"), goal.id);
    await archiveGoal(request, goal.id);
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    const select = goalSelect(drawer(page));

    await expect(select).toHaveValue(String(goal.id));
    await expect(chosenOption(select)).toContainText(goal.title);
  });

  test("bulk edit sets a goal on two items and previews Goal → <title>", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("bulk goal"));
    const shared = uniqueTitle("bulk task");
    const items = [await createTask(request, `${shared} one`, "_adhoc"), await createTask(request, `${shared} two`, "_adhoc")];
    await openWorkPlan(page, "List", shared);
    for (const item of items) await page.getByRole("row").filter({ hasText: item.title }).getByRole("checkbox").check();
    await page.getByRole("button", { name: labels.bulkEditButton, exact: true }).click();
    const modal = page.getByRole("dialog", { name: "Bulk edit 2 items" });

    await goalSelect(modal).selectOption({ label: optionLabel(goal) });
    await expect(modal.getByText(`Will change: Goal → ${goal.title}`)).toBeVisible();
    await modal.getByRole("button", { name: "Apply to 2 items" }).click();

    await expect(page.getByText("Updated 2 items")).toBeVisible();
    for (const item of items) expect((await readItem(request, item.id)).goalId).toBe(goal.id);
  });
});

test.describe("Request goal pickers", () => {
  test("the new request modal saves a real goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("request modal goal"));
    const title = uniqueTitle("request modal");
    await signInAs(page, asha.userName);
    await page.getByRole("link", { name: /^Pipeline/ }).click();
    await page.getByRole("button", { name: labels.newRequestButton }).first().click();
    const modal = page.getByRole("dialog", { name: labels.newRequestDialog });

    await modal.getByLabel(labels.whatIsNeeded).fill(title);
    await goalSelect(modal).selectOption({ label: optionLabel(goal) });
    await modal.getByRole("button", { name: labels.addToPipeline }).click();

    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(title);
    expect((await listRequests(request)).find((stored) => stored.title === title)?.goalId).toBe(goal.id);
  });

  test("the request drawer's Goal select saves a real goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("request drawer goal"));
    const created = await createRequest(request, uniqueTitle("request drawer"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    const select = goalSelect(drawer(page));

    const save = await doAndWaitForPatch(page, `/api/requests/${created.id}`, () => select.selectOption({ label: optionLabel(goal) }));

    expect(save).toEqual({ body: { goalId: goal.id }, status: 200 });
    expect((await readRequest(request, created.id)).goalId).toBe(goal.id);
    await expect(chosenOption(select)).toContainText(goal.title);
  });

  test("Convert to work starts with the request's goal and the new work keeps it", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("convert goal"));
    const created = await createRequest(request, uniqueTitle("convert"), { goalId: goal.id });
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await drawer(page).getByRole("button", { name: labels.convertButton }).click();
    const modal = page.getByRole("dialog", { name: labels.convertDialog });

    await expect(goalSelect(modal)).toHaveValue(String(goal.id));
    await expect(chosenOption(goalSelect(modal))).toContainText(goal.title);
    await modal.getByLabel(labels.activityType).selectOption({ label: "Long video" });
    await modal.getByRole("button", { name: labels.createAndLink }).click();

    await expect(page.getByRole("status").filter({ hasText: "Created project and linked it to the request" })).toBeVisible();
    const convertedTo = (await readRequest(request, created.id)).convertedTo!;
    expect((await readItem(request, convertedTo)).goalId).toBe(goal.id);
  });
});

test.describe("Goal filter, list column and Kanban columns", () => {
  test("the items Goal filter keeps only that goal's items", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("filter goal"));
    const shared = uniqueTitle("filter task");
    await createTask(request, `${shared} linked`, goal.id);
    await createTask(request, `${shared} ad hoc`, "_adhoc");
    await openWorkPlan(page, "List", shared);
    const rows = page.getByRole("row").filter({ hasText: shared });
    await expect(rows).toHaveCount(2);

    await page.getByLabel(labels.goal, { exact: true }).selectOption(String(goal.id));

    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText(`${shared} linked`);
  });

  test("the item list's Goal column shows the goal title", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("list goal"));
    const item = await createTask(request, uniqueTitle("list task"), goal.id);
    await openWorkPlan(page, "List", item.title);

    await expect(page.getByRole("columnheader", { name: /^Goal/ })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: item.title }).getByRole("cell", { name: goal.title, exact: true })).toBeVisible();
  });

  test("Kanban grouped by Goal has a column named by the goal and a drag into it saves the goal", async ({ page, request }) => {
    // The lowest order puts this goal's column first after Ad hoc, so it is on screen next to the card.
    const goal = await createGoal(request, uniqueTitle("kanban goal"), { order: -Math.floor(Date.now() / 1000) });
    const item = await createTask(request, uniqueTitle("kanban task"), "_adhoc");
    await openWorkPlan(page, "Kanban", item.title);
    await page.getByLabel(labels.groupBy).selectOption({ label: "Goal" });
    await expect(column(page, adHocGoal).getByText(item.title, { exact: true })).toBeVisible();
    await expect(column(page, goal.title)).toBeVisible();

    await dragCardTo(page, item.title, column(page, goal.title));

    await expect.poll(async () => (await readItem(request, item.id)).goalId, { timeout: 10_000 }).toBe(goal.id);
    await expect(column(page, goal.title).getByText(item.title, { exact: true })).toBeVisible();
  });

  test("Kanban grouped by Goal shows work of an archived goal in a column named by that goal, not in No goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("archived kanban goal"));
    const item = await createTask(request, uniqueTitle("archived kanban task"), goal.id);
    await archiveGoal(request, goal.id);
    await openWorkPlan(page, "Kanban", item.title);

    await page.getByLabel(labels.groupBy).selectOption({ label: "Goal" });

    await expect(column(page, goal.title).getByText(item.title, { exact: true })).toBeVisible();
    await expect(column(page, "No goal").getByText(item.title, { exact: true })).toHaveCount(0);
  });

  test("the + Task button in a Kanban goal column opens the create modal with that goal picked", async ({ page, request }) => {
    // The lowest order puts this goal's column first after Ad hoc, so it is on screen.
    const goal = await createGoal(request, uniqueTitle("kanban add goal"), { order: -Math.floor(Date.now() / 1000) });
    await openWorkPlan(page, "Kanban", goal.title);
    await page.getByLabel(labels.groupBy).selectOption({ label: "Goal" });

    await column(page, goal.title).getByRole("button", { name: `+ Task in ${goal.title}`, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: labels.newTaskDialog });
    await expect(goalSelect(dialog)).toHaveValue(String(goal.id));
    await expect(chosenOption(goalSelect(dialog))).toHaveText(optionLabel(goal));
  });
});

test.describe("Weekly sheet goal groups", () => {
  test("the weekly sheet lists open work under its goal title and ad hoc work under Ad hoc / business as usual", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("sheet goal"));
    const linked = await createTask(request, uniqueTitle("sheet linked"), goal.id);
    const adHoc = await createTask(request, uniqueTitle("sheet ad hoc"), "_adhoc");

    const html = await downloadManusWeeklySheet(page);

    expect(sheetGroup(html, goal.title)).toContain(linked.title);
    expect(sheetGroup(html, adHocGoal)).toContain(adHoc.title);
    expect(sheetGroup(html, "Not linked to a goal")).not.toContain(adHoc.title);
  });
});
