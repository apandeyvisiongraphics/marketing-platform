import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-2: routine log and tick cycle (SPEC F8; brief docs/briefs/4-work-plan-and-projects.md, Decisions 4 and 5,
 * section 3.2).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it):
 * - A Checklist box cycles to do → done → skipped → to do (ACT.rcycle L:1947).
 * - Each tick shows the toast "<title> · <short period>: <state>" (rlog L:1941-1945). Routine ticks have no Undo
 *   (Decision 4).
 * - The drawer shows the four buttons "To do", "In progress", "Done", "Skipped" with aria-pressed (L:1917).
 * - The server refuses a future key, a key not of the cadence, and anyone but the owner side (Decision 5).
 */

// The screen labels these tests use.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  search: "Search",
  drawer: "Edit",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Today in India as "YYYY-MM-DD", the day the server uses for periods.
function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// The Monday of the current India week as "YYYY-MM-DD".
function currentMonday() {
  const date = new Date(`${indiaToday()}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

// The short legacy label of a day, such as "Dec 7" (fmtD L:1204, current year).
function shortDay(day: string) {
  return new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
}

// Escapes text for use inside a regular expression.
function escapeForRegex(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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

// Creates a weekly routine through the API, owned by the given user's own member, and returns its id.
async function createWeeklyRoutine(request: APIRequestContext, user: { userName: string; memberName: string }, title: string): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "routine", cadence: "weekly", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Signs in as a seeded user, opens the Work plan, picks a view and searches for the title.
async function openWorkPlanView(page: Page, userName: string, view: "Checklist" | "List", title: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: view, exact: true }).click();
  await page.getByLabel(labels.search, { exact: true }).fill(title);
}

// The Checklist box of the routine for the current week.
function currentWeekBox(page: Page, title: string) {
  const name = new RegExp(`^${escapeForRegex(title)}, (Week of )?${shortDay(currentMonday())}: `);
  return page.getByRole("region", { name: "Routine checklist" }).getByRole("button", { name });
}

// Opens the drawer of an item by its address.
async function openDrawer(page: Page, userName: string, id: number) {
  await page.goto(`/#item-${id}`);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.goto(`/#item-${id}`);
  return page.getByRole("dialog", { name: labels.drawer });
}

// The view choices each test may save for Mira and Manu, put back afterwards. The page closes first, so a save
// still waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [mira, manu]) {
    const headers = await headersFor(request, user.userName);
    savedPrefs.push({ headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs });
  }
});
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Checklist tick cycle (F8)", () => {
  test("clicking the current-week box cycles Done, Skipped, To do with a toast each time", async ({ page, request }) => {
    const title = uniqueTitle("cycle");
    await createWeeklyRoutine(request, mira, title);
    await openWorkPlanView(page, mira.userName, "Checklist", title);
    const box = currentWeekBox(page, title);
    await expect(box).toHaveAccessibleName(/: To do$/);

    for (const state of ["Done", "Skipped", "To do"]) {
      await box.click();
      await expect(box).toHaveAccessibleName(new RegExp(`: ${state}$`));
      await expect(page.getByText(`${title} · ${shortDay(currentMonday())}: ${state}`)).toBeVisible();
    }
  });
});

test.describe("Drawer period buttons (F8)", () => {
  test("In progress is pressed and the List Status says In progress this period", async ({ page, request }) => {
    const title = uniqueTitle("drawer");
    const id = await createWeeklyRoutine(request, mira, title);
    const drawer = await openDrawer(page, mira.userName, id);

    await drawer.getByRole("button", { name: "In progress", exact: true }).click();
    await expect(drawer.getByRole("button", { name: "In progress", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(drawer.getByRole("button", { name: "To do", exact: true })).toHaveAttribute("aria-pressed", "false");

    await page.keyboard.press("Escape");
    await openWorkPlanView(page, mira.userName, "List", title);
    await expect(page.getByRole("row").filter({ hasText: title })).toContainText("In progress this period");
  });

  test("a member cannot tick another member's routine", async ({ page, request }) => {
    const title = uniqueTitle("not mine");
    const id = await createWeeklyRoutine(request, manu, title);
    const drawer = await openDrawer(page, mira.userName, id);
    for (const name of ["To do", "In progress", "Done", "Skipped"]) {
      await expect(drawer.getByRole("button", { name, exact: true })).toBeDisabled();
    }

    await openWorkPlanView(page, mira.userName, "Checklist", title);
    await expect(currentWeekBox(page, title)).toBeDisabled();
  });
});

test.describe("PUT /api/items/:id/log/:periodKey", () => {
  test("a future or badly written key is refused, and the owner's tick is saved", async ({ request }) => {
    const id = await createWeeklyRoutine(request, mira, uniqueTitle("api"));
    const headers = await headersFor(request, mira.userName);
    const nextMonday = new Date(`${currentMonday()}T00:00:00Z`);
    nextMonday.setUTCDate(nextMonday.getUTCDate() + 7);

    const future = await request.put(`/api/items/${id}/log/W${nextMonday.toISOString().slice(0, 10)}`, { headers, data: { s: "done" } });
    expect(future.status()).toBe(400);
    const wrongFormat = await request.put(`/api/items/${id}/log/${currentMonday()}`, { headers, data: { s: "done" } });
    expect(wrongFormat.status()).toBe(400);
    const owner = await request.put(`/api/items/${id}/log/W${currentMonday()}`, { headers, data: { s: "done" } });
    expect(owner.status(), await owner.text()).toBe(200);

    const item = await (await request.get(`/api/items/${id}`, { headers })).json();
    expect(item.log).toEqual([expect.objectContaining({ periodKey: `W${currentMonday()}`, s: "done" })]);
  });

  test("another member's tick is refused", async ({ request }) => {
    const id = await createWeeklyRoutine(request, manu, uniqueTitle("api other"));
    const response = await request.put(`/api/items/${id}/log/W${currentMonday()}`, { headers: await headersFor(request, mira.userName), data: { s: "done" } });
    expect(response.status()).toBe(403);
  });
});
