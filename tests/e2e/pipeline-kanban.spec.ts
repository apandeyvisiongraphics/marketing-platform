import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 5-3: Pipeline Kanban (SPEC F13; brief docs/briefs/5-pipeline.md section 4 "Kanban" and "Toolbar",
 * decisions 5, 7 and 16).
 *
 * Expected behaviour, read from legacy/marketing-desk.html:
 * - The Pipeline opens as a Kanban by Stage (prefs plView "kanban", plBy "stage", L:2862, L:2884). "Kanban by" offers
 *   Stage, Request type, Brand, Assigned to (L:2884-2890), Priority and Needed by (L:5240-5246).
 * - Columns: the seven stages (Declined folded); request types and brands plus a folded "No type" / "No brand";
 *   people plus a folded "Not assigned"; Urgent / High / Medium / Low; "Past date", "This week", "Next week", "Later",
 *   "No date" (L:5021-5022, India weeks from Monday).
 * - Card (L:5205-5216): "REQ-0001 <title>" and "From <requester> · <account>" (or "No requester yet").
 * - A move saves the field and toasts "<title> · Stage: New → Reviewing" (moveField). A drop on "In work" for a request
 *   with no linked work opens "Convert to work" instead (L:2888, decision 7). A Needed by drop sets the bucket's day:
 *   next week's Friday for "Next week" (dueFor L:5024). A member changing the assignee is refused (decision 12).
 * Our platform: no Undo on the move toast (decision 5).
 */

// The screen labels from brief section 4.
const labels = {
  devUserPicker: "Dev user",
  pipelineLink: /^Pipeline/,
  search: "Search",
  kanbanBy: "Kanban by",
  convertDialog: "Convert to work",
};

// The refusal for an assignee change without `reassign` (brief decision 12).
const assignRefused = "Only Priyanka or Amit can assign requests.";

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredRequest = { id: number; num: number; title: string; stage: string; priority: string; neededBy: string | null; assignee: number | null };

// Makes a title no other test or run uses, so a search shows only this test's cards.
function uniqueTitle(what: string) {
  return `e2e plkanban ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Shows a request number the way the app does: REQ- and four digits.
function requestNumber(num: number) {
  return `REQ-${String(num).padStart(4, "0")}`;
}

// Gives today's date in India (the app's day), moved by the given number of days, as YYYY-MM-DD.
function indiaDay(offsetDays = 0) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

// Gives next week's Friday in India, the day a drop on "Next week" sets (legacy dueFor: Monday + 11).
function nextWeekFriday() {
  const weekday = new Date(`${indiaDay()}T00:00:00Z`).getUTCDay();
  return indiaDay(-((weekday + 6) % 7) + 11);
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Finds a dev member's team member id by first name.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers: await headersFor(request, asha.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Adds a New video request through the API as Asha and returns it.
async function createRequest(request: APIRequestContext, title: string, fields: object = {}): Promise<StoredRequest> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Changes a request through the API as Asha, to put it in a given column.
async function updateRequest(request: APIRequestContext, id: number, changes: object) {
  const response = await request.patch(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads one request as Asha.
async function readRequest(request: APIRequestContext, id: number): Promise<StoredRequest> {
  return (await request.get(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Signs in as a seeded user, opens the Pipeline and searches, so only this test's cards show.
async function openPipeline(page: Page, userName: string, search: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.pipelineLink }).click();
  await expect(page.getByRole("heading", { name: "Pipeline", exact: true })).toBeVisible();
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// The "Kanban by" select. It is found as a select, because card handles whose title holds "by" match the label too.
function kanbanBySelect(page: Page) {
  return page.getByRole("combobox", { name: labels.kanbanBy });
}

// Picks a grouping in "Kanban by".
async function groupBy(page: Page, grouping: string) {
  await kanbanBySelect(page).selectOption({ label: grouping });
}

// Reads one of Asha's saved prefs from the server, to know a view choice was stored before signing in again.
async function readAshaPref(request: APIRequestContext, key: string): Promise<unknown> {
  const prefs = (await (await request.get("/api/me/prefs", { headers: await headersFor(request, asha.userName) })).json()).prefs;
  return prefs[key];
}

// A board column, found by its title.
function column(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

// The drag handle of the card with the given title.
function handle(page: Page, title: string) {
  return page.getByRole("button", { name: `Move ${title}. Drag, or use the arrow keys.`, exact: true });
}

// Moves a card one column with the arrow key on its handle.
async function pressOnHandle(page: Page, title: string, key: "ArrowLeft" | "ArrowRight") {
  await handle(page, title).focus();
  await page.keyboard.press(key);
}

// Drags a card by its handle with the mouse and drops it in the given column.
async function dragToColumn(page: Page, title: string, columnName: string) {
  const from = (await handle(page, title).boundingBox())!;
  const to = (await column(page, columnName).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
  await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
  await page.mouse.up();
}

// The prefs of each user a test signs in as, saved before each test.
let savedPrefs: { headers: Record<string, string>; prefs: Record<string, unknown> }[] = [];

// Saves Asha's and Mira's prefs and removes their Pipeline view choices, so each test starts at the legacy default.
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira]) {
    const headers = await headersFor(request, user.userName);
    const prefs = (await (await request.get("/api/me/prefs", { headers })).json()).prefs;
    savedPrefs.push({ headers, prefs });
    const withoutPipelineView = { ...prefs };
    delete withoutPipelineView.plView;
    delete withoutPipelineView.plBy;
    await request.put("/api/me/prefs", { headers, data: { prefs: withoutPipelineView } });
  }
});

// Closes the page first, so a prefs save still waiting in it is dropped, then puts back each user's saved prefs.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Pipeline Kanban columns (F13)", () => {
  test("the Pipeline opens as a Kanban by Stage with the seven stage columns", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("default"));
    await openPipeline(page, asha.userName, created.title);
    await expect(kanbanBySelect(page)).toHaveValue("stage");
    for (const stage of ["New", "Reviewing", "Accepted", "On hold", "In work", "Delivered", "Declined"]) {
      await expect(column(page, stage)).toHaveCount(1);
    }
    await expect(column(page, "New").getByText(created.title)).toBeVisible();
  });

  test("Kanban by Request type shows the type and a No type column", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("by type"));
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Request type");
    await expect(column(page, "New video").getByText(created.title)).toBeVisible();
    await expect(column(page, "No type")).toHaveCount(1);
  });

  test("Kanban by Brand shows the brand and a No brand column", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("by brand"), { brand: "vg" });
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Brand");
    await expect(column(page, "Vision Graphics").getByText(created.title)).toBeVisible();
    await expect(column(page, "No brand")).toHaveCount(1);
  });

  test("Kanban by Assigned to shows the assignee and a Not assigned column", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("by assignee"), { assignee: await findMemberId(request, mira.memberName) });
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Assigned to");
    await expect(column(page, mira.memberName).getByText(created.title)).toBeVisible();
    await expect(column(page, "Not assigned")).toHaveCount(1);
  });

  test("Kanban by Priority shows Urgent, High, Medium and Low", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("by priority"), { priority: "high" });
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Priority");
    for (const priority of ["Urgent", "High", "Medium", "Low"]) await expect(column(page, priority)).toHaveCount(1);
    await expect(column(page, "High").getByText(created.title)).toBeVisible();
  });

  test("Kanban by Needed by shows the five date columns", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("by needed"), { neededBy: indiaDay(-2) });
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Needed by");
    for (const bucket of ["Past date", "This week", "Next week", "Later", "No date"]) await expect(column(page, bucket)).toHaveCount(1);
    await expect(column(page, "Past date").getByText(created.title)).toBeVisible();
  });

  test("a card shows its number, title and who asked for which customer", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("card"), { requester: "Ravi", account: "Coca-Cola" });
    await openPipeline(page, asha.userName, created.title);
    const newColumn = column(page, "New");
    await expect(newColumn.getByText(`${requestNumber(created.num)} ${created.title}`)).toBeVisible();
    await expect(newColumn.getByText("From Ravi · Coca-Cola")).toBeVisible();
  });
});

test.describe("Converted request cards (F13, F14)", () => {
  test("a converted request's card in In work shows its work kind and status", async ({ page, request }) => {
    // Legacy L:5207 writes "→ " + KIND[kind] + ": " + STATUS label; a new one-off task is "One-off task" and "Assigned".
    const created = await createRequest(request, uniqueTitle("converted card"));
    const converted = await request.post(`/api/requests/${created.id}/convert`, {
      headers: await headersFor(request, asha.userName),
      data: { kind: "task", goalId: "_adhoc", actType: "c_blog" },
    });
    expect(converted.status(), await converted.text()).toBe(200);
    await openPipeline(page, asha.userName, created.title);
    await expect(column(page, "In work").getByText("→ One-off task: Assigned", { exact: true })).toBeVisible();
  });
});

test.describe("Pipeline Kanban moves (F13)", () => {
  test("ArrowRight moves a card from New to Reviewing and saves the stage", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("arrow"));
    await openPipeline(page, asha.userName, created.title);
    await pressOnHandle(page, created.title, "ArrowRight");
    await expect(page.getByText(`${created.title} · Stage: New → Reviewing`)).toBeVisible();
    await expect(column(page, "Reviewing").getByText(created.title)).toBeVisible();
    await expect.poll(async () => (await readRequest(request, created.id)).stage).toBe("review");
  });

  test("a mouse drag from New to Reviewing saves the stage", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("drag"));
    await openPipeline(page, asha.userName, created.title);
    await dragToColumn(page, created.title, "Reviewing");
    await expect(page.getByText(`${created.title} · Stage: New → Reviewing`)).toBeVisible();
    await expect.poll(async () => (await readRequest(request, created.id)).stage, { timeout: 10_000 }).toBe("review");
  });

  test("a move onto In work for an unlinked request opens Convert to work and keeps the stage", async ({ page, request }) => {
    // The keyboard reaches In work from its neighbour On hold; In work may sit outside the window for a mouse drag.
    const created = await createRequest(request, uniqueTitle("in work"));
    await updateRequest(request, created.id, { stage: "hold" });
    await openPipeline(page, asha.userName, created.title);
    await pressOnHandle(page, created.title, "ArrowRight");
    await expect(page.getByRole("dialog", { name: labels.convertDialog })).toBeVisible();
    expect((await readRequest(request, created.id)).stage).toBe("hold");
  });

  test("a move between Priority columns saves the priority", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("priority move"));
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Priority");
    await pressOnHandle(page, created.title, "ArrowLeft");
    await expect(column(page, "High").getByText(created.title)).toBeVisible();
    await expect.poll(async () => (await readRequest(request, created.id)).priority).toBe("high");
  });

  test("a move onto Next week sets the needed-by day to next week's Friday", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("next week"), { neededBy: indiaDay(60) });
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Needed by");
    await expect(column(page, "Later").getByText(created.title)).toBeVisible();
    await pressOnHandle(page, created.title, "ArrowLeft");
    await expect(column(page, "Next week").getByText(created.title)).toBeVisible();
    await expect.poll(async () => (await readRequest(request, created.id)).neededBy).toBe(nextWeekFriday());
  });

  test("a member moving a card to another person's column is refused", async ({ page, request }) => {
    const miraId = await findMemberId(request, mira.memberName);
    const created = await createRequest(request, uniqueTitle("member assign"), { assignee: miraId });
    await openPipeline(page, mira.userName, created.title);
    await groupBy(page, "Assigned to");
    await expect(column(page, mira.memberName).getByText(created.title)).toBeVisible();
    await pressOnHandle(page, created.title, "ArrowLeft");
    await expect(page.getByText(assignRefused)).toBeVisible();
    expect((await readRequest(request, created.id)).assignee).toBe(miraId);
  });
});

test.describe("Pipeline view choices (F13, decision 16)", () => {
  test("the Kanban grouping is remembered after signing in again", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("remember grouping"));
    await openPipeline(page, asha.userName, created.title);
    await groupBy(page, "Request type");
    await expect(column(page, "New video").getByText(created.title)).toBeVisible();
    await expect.poll(() => readAshaPref(request, "plBy")).toBe("reqType");
    await openPipeline(page, asha.userName, created.title);
    await expect(kanbanBySelect(page)).toHaveValue("reqType");
    await expect(column(page, "New video").getByText(created.title)).toBeVisible();
  });

  test("List still shows the requests and is remembered after signing in again", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("remember list"));
    await openPipeline(page, asha.userName, created.title);
    await page.getByRole("button", { name: "List", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: created.title })).toBeVisible();
    await expect.poll(() => readAshaPref(request, "plView")).toBe("list");
    await openPipeline(page, asha.userName, created.title);
    await expect(page.getByRole("row").filter({ hasText: created.title })).toBeVisible();
    await expect(kanbanBySelect(page)).toHaveCount(0);
  });
});
