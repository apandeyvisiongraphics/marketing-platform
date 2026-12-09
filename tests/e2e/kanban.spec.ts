import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-3: Kanban board and cards (SPEC F9, F10; brief docs/briefs/4-work-plan-and-projects.md, Decisions 2, 3
 * and 4, section 3.3).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it):
 * - Each card has a handle "Move <title>. Drag, or use the arrow keys." (L:5084-5170). ArrowLeft/Right moves the
 *   card to the neighbour column, ArrowUp/Down reorders inside the column.
 * - A move between Status columns toasts "<title> · Status: <old> → <new>" (moveField L:1583-1599). A member who
 *   moves onto Done sends the item for review instead.
 * - A reorder toasts "Order saved · <title>" and is kept in the `kord` pref (L:5130-5139).
 * - Someone who may not edit gets "View only. You cannot move cards.".
 * - Decision 2: the Work plan board by Status has a "Waiting / blocked" column (legacy wrongly used "Assigned").
 */

// The screen labels these tests use.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  search: "Search",
  groupBy: "Group by",
};

// The server's own refusal text for a member changing closed work (apps/server/src/items.ts, refusals.closeOrReopen).
const serverRefusals = {
  closeOrReopen: "Only Priyanka or Amit can approve, close, reopen or send back work. Use Submit for review.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Creates an Ad hoc one-off task through the API, owned by the given user's own member, and returns its id.
async function createTask(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Sets an item's status through the API as the admin, to put a fresh task in a given column.
async function setStatus(request: APIRequestContext, id: number, status: string) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: { status } });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads an item's status from the server as the given user.
async function readStatus(request: APIRequestContext, userName: string, id: number): Promise<string> {
  const item = await (await request.get(`/api/items/${id}`, { headers: await headersFor(request, userName) })).json();
  return item.status;
}

// The card title inside a handle name "Move <title>. Drag, or use the arrow keys.".
function titleOfHandle(handleName: string) {
  return handleName.replace(/^Move /, "").replace(/\. Drag, or use the arrow keys\.$/, "");
}

// Reads the user's saved Kanban order (prefs key kord) and returns the given item ids in the saved order, from the
// column that holds them, or an empty list while nothing is saved yet.
async function readSavedOrder(request: APIRequestContext, userName: string, itemIds: number[]): Promise<number[]> {
  const { prefs } = await (await request.get("/api/me/prefs", { headers: await headersFor(request, userName) })).json();
  const boards: Record<string, Record<string, (number | string)[]>> = prefs?.kord ?? {};
  for (const columns of Object.values(boards)) {
    for (const order of Object.values(columns)) {
      const found = order.map(Number).filter((id) => itemIds.includes(id));
      if (found.length === itemIds.length) return found;
    }
  }
  return [];
}

// Signs in as a seeded user, opens the Work plan Kanban and searches for the given text.
async function openKanban(page: Page, userName: string, search: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Kanban", exact: true }).click();
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// The drag handle of the card with the given title.
function handle(page: Page, title: string) {
  return page.getByRole("button", { name: `Move ${title}. Drag, or use the arrow keys.`, exact: true });
}

// A board column, found by its title.
function column(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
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

test.describe("Kanban moves (F9)", () => {
  test("ArrowRight on the handle moves a task to the next Status column", async ({ page, request }) => {
    const title = uniqueTitle("arrow");
    const id = await createTask(request, manu, title);
    await openKanban(page, manu.userName, title);
    await expect(column(page, "Assigned").getByText(title, { exact: true })).toBeVisible();

    await handle(page, title).focus();
    await page.keyboard.press("ArrowRight");

    await expect(page.getByText(`${title} · Status: Assigned → In progress`)).toBeVisible();
    await expect(column(page, "In progress").getByText(title, { exact: true })).toBeVisible();
    await expect.poll(() => readStatus(request, manu.userName, id)).toBe("doing");
  });

  test("ArrowDown reorders inside a column and the order survives signing in again", async ({ page, request }) => {
    const prefix = uniqueTitle("order");
    const ids = new Map<string, number>();
    for (const title of [`${prefix} A`, `${prefix} B`]) ids.set(title, await createTask(request, manu, title));
    await openKanban(page, manu.userName, prefix);
    const cards = column(page, "Assigned").getByRole("button", { name: /^Move e2e order/ });
    await expect(cards).toHaveCount(2);
    const [top, bottom] = await cards.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("aria-label")!));
    const topTitle = titleOfHandle(top!);
    const bottomTitle = titleOfHandle(bottom!);

    await handle(page, topTitle).focus();
    await page.keyboard.press("ArrowDown");
    await expect(page.getByText(`Order saved · ${topTitle}`)).toBeVisible();
    await expect(cards.nth(0)).toHaveAccessibleName(bottom!);
    await expect(cards.nth(1)).toHaveAccessibleName(top!);
    await expect.poll(() => readSavedOrder(request, manu.userName, [...ids.values()])).toEqual([ids.get(bottomTitle), ids.get(topTitle)]);

    await openKanban(page, manu.userName, prefix);
    await expect(cards.nth(0)).toHaveAccessibleName(bottom!);
    await expect(cards.nth(1)).toHaveAccessibleName(top!);
  });

  test("a member moving their own task onto Approved & closed sends it for review", async ({ page, request }) => {
    const title = uniqueTitle("member done");
    const id = await createTask(request, mira, title);
    await setStatus(request, id, "revise");
    await openKanban(page, mira.userName, title);
    await expect(column(page, "Revision required").getByText(title, { exact: true })).toBeVisible();

    await handle(page, title).focus();
    await page.keyboard.press("ArrowRight");

    await expect.poll(() => readStatus(request, mira.userName, id)).toBe("review");
    await expect(column(page, "Submitted for review").getByText(title, { exact: true })).toBeVisible();
  });

  test("a member using the handle on someone else's task is told the board is view only", async ({ page, request }) => {
    const title = uniqueTitle("view only");
    const id = await createTask(request, manu, title);
    await openKanban(page, mira.userName, title);

    await handle(page, title).focus();
    await page.keyboard.press("ArrowRight");

    await expect(page.getByText("View only. You cannot move cards.")).toBeVisible();
    expect(await readStatus(request, mira.userName, id)).toBe("todo");
  });

  test("a drop the server refuses shows the server's message and keeps the status", async ({ page, request }) => {
    const title = uniqueTitle("refused");
    const id = await createTask(request, mira, title);
    await setStatus(request, id, "done");
    await openKanban(page, mira.userName, title);
    await page.getByRole("button", { name: "Show done", exact: true }).click();
    await expect(column(page, "Approved & closed").getByText(title, { exact: true })).toBeVisible();

    await handle(page, title).focus();
    await page.keyboard.press("ArrowLeft");

    await expect(page.getByText(serverRefusals.closeOrReopen)).toBeVisible();
    expect(await readStatus(request, mira.userName, id)).toBe("done");
  });

  test("a mouse drag from the handle to another column changes the status", async ({ page, request }) => {
    const title = uniqueTitle("drag");
    const id = await createTask(request, manu, title);
    await openKanban(page, manu.userName, title);

    const from = (await handle(page, title).boundingBox())!;
    const to = (await column(page, "In progress").boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 10, from.y + from.height / 2 + 10, { steps: 5 });
    await page.mouse.move(to.x + to.width / 2, to.y + 60, { steps: 20 });
    await page.mouse.up();

    await expect.poll(() => readStatus(request, manu.userName, id), { timeout: 10_000 }).toBe("doing");
    await expect(column(page, "In progress").getByText(title, { exact: true })).toBeVisible();
  });
});

test.describe("Kanban columns (F9)", () => {
  test("a waiting task shows under Waiting / blocked", async ({ page, request }) => {
    const title = uniqueTitle("waiting");
    await setStatus(request, await createTask(request, manu, title), "waiting");
    await openKanban(page, manu.userName, title);
    await expect(column(page, "Waiting / blocked").getByText(title, { exact: true })).toBeVisible();
    await expect(column(page, "Assigned").getByText(title, { exact: true })).toHaveCount(0);
  });

  test("Group by Person shows the task under its owner", async ({ page, request }) => {
    const title = uniqueTitle("person");
    await createTask(request, mira, title);
    await openKanban(page, manu.userName, title);
    await page.getByLabel(labels.groupBy).selectOption({ label: "Person" });
    await expect(column(page, mira.memberName).getByText(title, { exact: true })).toBeVisible();
  });
});

test.describe("Projects board (F10)", () => {
  test("Projects opens on Kanban and Group by has no Cadence or Initiative", async ({ page, request }) => {
    const headers = await headersFor(request, manu.userName);
    const { prefs } = await (await request.get("/api/me/prefs", { headers })).json();
    await request.put("/api/me/prefs", { headers, data: { prefs: { ...prefs, pjView: undefined } } });
    await page.goto("/");
    await page.getByLabel(labels.devUserPicker).selectOption({ label: manu.userName });
    await page.getByRole("link", { name: "Projects" }).click();

    await expect(page.getByRole("group", { name: "View" }).getByRole("button", { name: "Kanban", exact: true })).toHaveAttribute("aria-pressed", "true");
    const groupBy = page.getByLabel(labels.groupBy);
    await expect(groupBy.getByRole("option", { name: "Status", exact: true })).toHaveCount(1);
    await expect(groupBy.getByRole("option", { name: "Cadence", exact: true })).toHaveCount(0);
    await expect(groupBy.getByRole("option", { name: "Initiative", exact: true })).toHaveCount(0);
  });
});
