import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-1: filters, List sort, top-bar brand and saved prefs (SPEC F29; brief docs/briefs/4-work-plan-and-projects.md,
 * Decisions 1, 6, 7 and section 3.8).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it):
 * - Filter bar (filterBar L:1523-1538, passF L:1466): Search matches the title (and more); Person matches owner or
 *   helper; "Mine" keeps my own work; "Overdue" keeps past-due items only; "Clear filters" shows only while a filter
 *   is on and resets every filter but keeps "Show done" (L:1544).
 * - List (listView L:2606-2616): a header click sorts ascending with " ↑", a second click descending with " ↓".
 *   The sort is a pref (`wpSort` / `wpDir`), saved to the server (Decision 1), so it survives signing in again.
 * - Top bar (gBar L:3904-3909): "Brand" select; when set it reads "Showing <brand> only." with "Show all brands".
 *   Filters stay in memory only (Decision 1).
 *
 * Test data: every item gets a unique title and assertions look only at rows with that title. Each test that
 * saves prefs uses its own dev user, because PUT replaces the whole prefs object and tests run in parallel.
 */

// The screen labels these tests use, copied from the legacy page.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  search: "Search",
  person: "Person",
  topBrand: "Brand shown across the app",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Gives a day as "YYYY-MM-DD", moved the given number of days from today.
function dayFromToday(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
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

// Creates an Ad hoc one-off task through the API, owned by the given user's own member, with any extra fields.
async function createItem(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
}

// Signs in as a seeded user and opens the Work plan in List view.
async function openWorkPlanList(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("button", { name: "List", exact: true }).click();
}

// The List rows whose text contains the given title part.
function rowsWith(page: Page, text: string) {
  return page.getByRole("row").filter({ hasText: text });
}

// A filter chip button ("Mine", "Overdue", "Show done").
function chip(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

test.describe("Filter bar (F29)", () => {
  test("Search finds a fresh item by its title", async ({ page, request }) => {
    const title = uniqueTitle("search");
    await createItem(request, mira, title);
    await openWorkPlanList(page, mira.userName);

    await page.getByLabel(labels.search, { exact: true }).fill(title);

    await expect(page.getByRole("row").filter({ hasText: "e2e " })).toHaveCount(1);
    await expect(rowsWith(page, title)).toHaveCount(1);
  });

  test("Person keeps only that person's work, and Mine keeps only my own", async ({ page, request }) => {
    const tag = uniqueTitle("person");
    await createItem(request, mira, `${tag} Mira's`);
    await createItem(request, asha, `${tag} Asha's`);
    await openWorkPlanList(page, mira.userName);
    await page.getByLabel(labels.search, { exact: true }).fill(tag);
    await expect(rowsWith(page, tag)).toHaveCount(2);

    await page.getByLabel(labels.person, { exact: true }).selectOption({ label: asha.memberName });
    await expect(rowsWith(page, tag)).toHaveCount(1);
    await expect(rowsWith(page, `${tag} Asha's`)).toHaveCount(1);

    await page.getByLabel(labels.person, { exact: true }).selectOption({ label: "Everyone" });
    await chip(page, "Mine").click();
    await expect(chip(page, "Mine")).toHaveAttribute("aria-pressed", "true");
    await expect(rowsWith(page, tag)).toHaveCount(1);
    await expect(rowsWith(page, `${tag} Mira's`)).toHaveCount(1);
  });

  test("Overdue shows only past-due items", async ({ page, request }) => {
    const tag = uniqueTitle("overdue");
    await createItem(request, mira, `${tag} late`, { due: dayFromToday(-3) });
    await createItem(request, mira, `${tag} future`, { due: dayFromToday(30) });
    await openWorkPlanList(page, mira.userName);
    await page.getByLabel(labels.search, { exact: true }).fill(tag);
    await expect(rowsWith(page, tag)).toHaveCount(2);

    await chip(page, "Overdue").click();

    await expect(rowsWith(page, tag)).toHaveCount(1);
    await expect(rowsWith(page, `${tag} late`)).toHaveCount(1);
  });

  test("Clear filters resets every filter but keeps Show done", async ({ page, request }) => {
    const title = uniqueTitle("clear");
    await createItem(request, mira, title);
    await openWorkPlanList(page, mira.userName);
    await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);

    await page.getByLabel(labels.search, { exact: true }).fill("no item has this text");
    await chip(page, "Mine").click();
    await chip(page, "Overdue").click();
    await chip(page, "Show done").click();
    await page.getByRole("button", { name: "Clear filters" }).click();

    await expect(page.getByLabel(labels.search, { exact: true })).toHaveValue("");
    await expect(chip(page, "Mine")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "Overdue")).toHaveAttribute("aria-pressed", "false");
    await expect(chip(page, "Show done")).toHaveAttribute("aria-pressed", "true");
    await expect(rowsWith(page, title)).toHaveCount(1);
  });
});

test.describe("List sort saved in prefs (F29)", () => {
  test("clicking the Title header twice flips the order", async ({ page, request }) => {
    const tag = uniqueTitle("sort");
    await createItem(request, mira, `${tag} A`);
    await createItem(request, mira, `${tag} B`);
    await openWorkPlanList(page, mira.userName);
    await page.getByLabel(labels.search, { exact: true }).fill(tag);

    await page.getByRole("button", { name: /^Title/ }).click();
    await expect(page.getByRole("button", { name: "Title ↑" })).toBeVisible();
    await expect(rowsWith(page, tag).first()).toContainText(`${tag} A`);

    await page.getByRole("button", { name: /^Title/ }).click();
    await expect(page.getByRole("button", { name: "Title ↓" })).toBeVisible();
    await expect(rowsWith(page, tag).first()).toContainText(`${tag} B`);
  });

  test("the sort is still there after signing in again", async ({ page, request }) => {
    await openWorkPlanList(page, asha.userName);
    const titleHeader = page.getByRole("button", { name: /^Title/ });
    await titleHeader.click();
    if ((await titleHeader.textContent())?.includes("↑")) await titleHeader.click();
    await expect(page.getByRole("button", { name: "Title ↓" })).toBeVisible();
    const headers = await headersFor(request, asha.userName);
    await expect.poll(async () => (await (await request.get("/api/me/prefs", { headers })).json()).prefs.wpDir, { timeout: 5000 }).toBe("desc");

    await page.reload();
    await page.getByLabel(labels.devUserPicker).selectOption({ label: asha.userName });
    await page.getByRole("link", { name: labels.workPlanLink }).click();

    await expect(page.getByRole("button", { name: "Title ↓" })).toBeVisible();
  });
});

// The view choices each test saves for Asha and Manu, put back afterwards so a saved sort or brand never changes
// the row order or the rows other test files see. The page closes first, so a save still waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, manu]) {
    const headers = await headersFor(request, user.userName);
    savedPrefs.push({ headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs });
  }
});
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Top-bar Brand filter (F29)", () => {
  test("choosing a brand limits the list, and Show all brands clears it", async ({ page, request }) => {
    const tag = uniqueTitle("brand");
    await createItem(request, manu, `${tag} vision`, { brand: "vg" });
    await createItem(request, manu, `${tag} wraps`, { brand: "qow" });
    await openWorkPlanList(page, manu.userName);
    await page.getByLabel(labels.search, { exact: true }).fill(tag);
    await expect(rowsWith(page, tag)).toHaveCount(2);

    await page.getByLabel(labels.topBrand).selectOption({ label: "Queen of Wraps" });
    await expect(page.getByText("Showing Queen of Wraps only.")).toBeVisible();
    await expect(rowsWith(page, tag)).toHaveCount(1);
    await expect(rowsWith(page, `${tag} wraps`)).toHaveCount(1);

    await page.getByRole("button", { name: "Show all brands" }).click();
    await expect(page.getByText("Showing Queen of Wraps only.")).toHaveCount(0);
    await expect(rowsWith(page, tag)).toHaveCount(2);
  });
});

test.describe("GET and PUT /api/me/prefs", () => {
  test("PUT replaces the whole object, GET returns it, and a body over 64 KB is refused", async ({ request }) => {
    const headers = await headersFor(request, "Mira Member");
    const before = await (await request.get("/api/me/prefs", { headers })).json();

    const first = await request.put("/api/me/prefs", { headers, data: { prefs: { wpView: "list", wpSort: "title" } } });
    expect(first.status()).toBe(200);
    await request.put("/api/me/prefs", { headers, data: { prefs: { wpDir: "desc" } } });
    expect(await (await request.get("/api/me/prefs", { headers })).json()).toEqual({ prefs: { wpDir: "desc" } });

    const tooBig = await request.put("/api/me/prefs", { headers, data: { prefs: { pad: "x".repeat(70_000) } } });
    expect(tooBig.status()).toBe(400);
    expect(await (await request.get("/api/me/prefs", { headers })).json()).toEqual({ prefs: { wpDir: "desc" } });

    await request.put("/api/me/prefs", { headers, data: before });
  });
});
