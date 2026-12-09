import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 6-2: the Goals board (SPEC F15; brief docs/briefs/6-goals.md decisions 1, 5-9 and section 6).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (opened in a browser for the read-only parts: header,
 * toolbar, quarter columns, "No goals in this quarter", the column menu entries and "+ Add <next quarter>"; the legacy
 * page refuses every write outside claude.ai with "Live data is not available in this view.", so writes are read from the code):
 * - Header "Marketing goals by quarter", kicker "Goals", "+ Goal" (L:2573-2577).
 * - "New goal" modal: "Goal", "Quarter", "Owner", "Cancel", "Create and open"; an empty title gives "Name the goal first."
 *   and saves nothing (L:2027-2032).
 * - Lean card: status label, "<metric name or Target> <current> / <target>", progress "<n>%" (L:5199-5204, decision 1).
 * - A drop on another column saves the field and toasts "<title> · Quarter: <old> → <new>" with Undo (moveField L:1565-1577).
 * - Column menu "Hide column" toasts "<quarter> hidden"; the chip "Show hidden and archived quarters (<n>)" shows hidden and
 *   archived columns again with a " · hidden" / " · archived" suffix (L:2577, L:2586, L:2600-2604).
 * - "+ Add <next quarter>" adds the quarter after the highest one and toasts "<quarter> added" (L:2596, L:2605).
 * - Group by Owner gives "No owner" and the active members; Status gives the five goal statuses (L:5247-5262).
 * - A member without `goals` is refused with the server's message (decision 9).
 * Our platform: the quarter label is the code itself, e.g. "2026-Q1" (decision 5).
 */

// The screen labels from brief section 6.
const labels = {
  devUserPicker: "Dev user",
  goalsLink: /^Goals/,
  pageTitle: "Marketing goals by quarter",
  search: "Search goals",
  groupBy: "Group by",
  statusFilter: "Status",
  newGoalButton: "+ Goal",
  newGoalDialog: "New goal",
  goalField: "Goal",
  quarterField: "Quarter",
  ownerField: "Owner",
  createButton: "Create and open",
  hideColumn: "Hide column",
  undoButton: "Undo",
  showHiddenChip: /^Show hidden and archived quarters \(\d+\)$/,
  addQuarterButton: /^\+ Add \d{4}-Q[1-4]$/,
};

// The texts these tests expect on screen.
const messages = {
  helpText: "Drag a goal to move it to another quarter. Open a goal to see the projects, routines and tasks behind it.",
  emptyTitle: "Name the goal first.",
  emptyQuarter: "No goals in this quarter",
  noGoalsPermission: "Your role can view goals but not change them. Ask Priyanka or Amit.",
};

// The seeded dev users: the admin, an ops user with `goals` and a member without it.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };
const mira = { userName: "Mira Member" };

type StoredGoal = { id: number; title: string; quarter: string | null; owner: number | null; gstatus: string };
type StoredQuarter = { id: string; hidden: boolean; archived: boolean };

// The quarters a test created, archived after it so the board does not keep growing.
let createdQuarters: string[] = [];

// The prefs of each user a test signs in as, saved before each test.
let savedPrefs: { headers: Record<string, string>; prefs: Record<string, unknown> }[] = [];

// Makes a title no other test or run uses, so a search shows only this test's cards.
function uniqueTitle(what: string) {
  return `e2e goals board ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Reads the team member (id and name) linked to the given seeded user.
async function findOwnMember(request: APIRequestContext, userName: string): Promise<{ id: number; name: string }> {
  const headers = await headersFor(request, userName);
  const me = await (await request.get("/api/me", { headers })).json();
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers })).json();
  return members.find((member) => member.id === me.memberId)!;
}

// Reads the quarter columns from settings.
async function listQuarters(request: APIRequestContext): Promise<StoredQuarter[]> {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, manu.userName) })).json();
  return settings.quarters;
}

// Picks a far-future quarter code (years 3000-8999) that is not in the list yet.
async function pickUnusedQuarter(request: APIRequestContext): Promise<string> {
  const used = (await listQuarters(request)).map((quarter) => quarter.id);
  for (;;) {
    const code = `${3000 + Math.floor(Math.random() * 6000)}-Q${1 + Math.floor(Math.random() * 4)}`;
    if (!used.includes(code)) return code;
  }
}

// An order smaller than any earlier run's, so this test's quarter columns come first on the board and stay in view.
function orderBeforeEveryColumn() {
  return -Math.floor(Date.now() / 1000);
}

// Creates a shown quarter column as Manu at the given order and returns its code; it is archived after the test.
async function createQuarter(request: APIRequestContext, order = orderBeforeEveryColumn()): Promise<string> {
  const code = await pickUnusedQuarter(request);
  const response = await request.put(`/api/settings/quarters/${code}`, { headers: await headersFor(request, manu.userName), data: { order } });
  expect(response.status(), await response.text()).toBe(200);
  createdQuarters.push(code);
  return code;
}

// Creates a goal as Manu, owned by Manu, in the given quarter, then applies any extra changes, and returns it.
async function createGoal(request: APIRequestContext, title: string, quarter: string, changes?: object): Promise<StoredGoal> {
  const headers = await headersFor(request, manu.userName);
  const owner = (await findOwnMember(request, manu.userName)).id;
  const created = await request.post("/api/goals", { headers, data: { title, quarter, owner } });
  expect(created.status(), await created.text()).toBe(201);
  const goal: StoredGoal = await created.json();
  if (!changes) return goal;
  const changed = await request.patch(`/api/goals/${goal.id}`, { headers, data: changes });
  expect(changed.status(), await changed.text()).toBe(200);
  return changed.json();
}

// The largest order a quarter can have (PostgreSQL integer), where finished test quarters are put out of the way.
const lastPossibleOrder = 2147483647;

// Creates a goal in its own quarter at the end of the board, so the page shows the board and not the "No goals yet"
// page, even on a clean database. The test's own quarters stay first.
async function createGoalSoTheBoardShows(request: APIRequestContext) {
  const quarter = await createQuarter(request, lastPossibleOrder);
  await createGoal(request, uniqueTitle("board shows"), quarter);
}

// Finds a goal by title in the goals list, or undefined when there is none.
async function findGoal(request: APIRequestContext, title: string): Promise<StoredGoal | undefined> {
  const goals: StoredGoal[] = await (await request.get("/api/goals", { headers: await headersFor(request, manu.userName) })).json();
  return goals.find((goal) => goal.title === title);
}

// Signs in as a seeded user and opens Goals from the side menu.
async function openGoals(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.goalsLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle })).toBeVisible();
}

// Opens Goals and searches, so only this test's cards show.
async function openGoalsAndSearch(page: Page, userName: string, search: string) {
  await openGoals(page, userName);
  await page.getByRole("searchbox", { name: labels.search }).fill(search);
}

// A board column, found by its title.
function column(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

// The card with the given title, found from its drag handle.
function card(page: Page, title: string) {
  return page.getByRole("article").filter({ has: handle(page, title) });
}

// The drag handle of the card with the given title.
function handle(page: Page, title: string) {
  return page.getByRole("button", { name: `Move ${title}. Drag, or use the arrow keys.`, exact: true });
}

// A toast that holds the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The "New goal" modal.
function newGoalDialog(page: Page) {
  return page.getByRole("dialog", { name: labels.newGoalDialog });
}

// The header's "+ Goal" button (each column has its own "+ Goal in <quarter>").
function headerNewGoalButton(page: Page) {
  return page.getByRole("button", { name: labels.newGoalButton, exact: true });
}

// Opens a quarter column's menu and picks the given entry.
async function pickFromColumnMenu(page: Page, quarter: string, entry: string) {
  await page.getByRole("button", { name: `Column menu for ${quarter}` }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: entry, exact: true }).click();
}

// Lists the quarter codes in their saved board order, as settings returns them.
async function listQuarterOrder(request: APIRequestContext): Promise<string[]> {
  return (await listQuarters(request)).map((stored) => stored.id);
}

// Tells whether one board column is drawn to the left of another.
async function isColumnLeftOf(page: Page, leftName: string, rightName: string) {
  const left = await column(page, leftName).boundingBox();
  const right = await column(page, rightName).boundingBox();
  return left !== null && right !== null && left.x < right.x;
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

// Saves Manu's and Mira's prefs and removes their Goals view choices, so each test starts at the legacy default.
test.beforeEach(async ({ request }) => {
  createdQuarters = [];
  savedPrefs = [];
  for (const user of [manu, mira]) {
    const headers = await headersFor(request, user.userName);
    const prefs = (await (await request.get("/api/me/prefs", { headers })).json()).prefs;
    savedPrefs.push({ headers, prefs });
    const withoutGoalsView = { ...prefs };
    delete withoutGoalsView.glBy;
    delete withoutGoalsView.gShowHidden;
    await request.put("/api/me/prefs", { headers, data: { prefs: withoutGoalsView } });
  }
});

// Closes the page so no save is still waiting, puts back each user's prefs, and archives the quarters the test created
// and moves them to the end, so they never sit between the next test's columns.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
  const headers = await headersFor(request, manu.userName);
  for (const code of createdQuarters) {
    await request.put(`/api/settings/quarters/${code}`, { headers, data: { archived: true, order: lastPossibleOrder } });
  }
});

test.describe("Goals page (F15)", () => {
  test("Goals opens from the side menu with its title and help text", async ({ page }) => {
    await openGoals(page, manu.userName);
    await expect(page.getByText(messages.helpText)).toBeVisible();
    await expect(headerNewGoalButton(page)).toBeVisible();
  });

  test("a quarter column is labelled with its code and says when it is empty", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    await createGoalSoTheBoardShows(request);
    await openGoalsAndSearch(page, manu.userName, uniqueTitle("nothing matches"));
    await expect(column(page, quarter).getByText(messages.emptyQuarter)).toBeVisible();
  });
});

test.describe("New goal modal (F15)", () => {
  test("the header + Goal creates a goal that shows in its quarter column", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const title = uniqueTitle("create");
    const manuMember = await findOwnMember(request, manu.userName);
    await openGoalsAndSearch(page, manu.userName, title);

    await headerNewGoalButton(page).click();
    const dialog = newGoalDialog(page);
    await dialog.getByLabel(labels.goalField).fill(title);
    await dialog.getByLabel(labels.quarterField).selectOption({ label: quarter });
    await expect(dialog.getByLabel(labels.ownerField)).toHaveValue(String(manuMember.id));
    await dialog.getByRole("button", { name: labels.createButton }).click();

    await expect(column(page, quarter).getByText(title)).toBeVisible();
    expect(await findGoal(request, title)).toMatchObject({ quarter, owner: manuMember.id, gstatus: "not" });
  });

  test("a column's + Goal opens the modal with that quarter picked", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    await createGoalSoTheBoardShows(request);
    await openGoalsAndSearch(page, manu.userName, uniqueTitle("column add"));
    await column(page, quarter).getByRole("button", { name: `+ Goal in ${quarter}` }).click();
    await expect(newGoalDialog(page).getByLabel(labels.quarterField)).toHaveValue(quarter);
  });

  test("an empty goal name shows Name the goal first. and sends nothing", async ({ page }) => {
    const goalPosts: string[] = [];
    page.on("request", (sent) => {
      if (sent.method() === "POST" && sent.url().includes("/api/goals")) goalPosts.push(sent.url());
    });
    await openGoals(page, manu.userName);

    await headerNewGoalButton(page).click();
    await newGoalDialog(page).getByRole("button", { name: labels.createButton }).click();

    await expect(newGoalDialog(page).getByText(messages.emptyTitle)).toBeVisible();
    expect(goalPosts).toEqual([]);
  });

  test("a member without goals is refused when creating a goal", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const title = uniqueTitle("member refused");
    await openGoals(page, mira.userName);

    await headerNewGoalButton(page).click();
    const dialog = newGoalDialog(page);
    await dialog.getByLabel(labels.goalField).fill(title);
    await dialog.getByLabel(labels.quarterField).selectOption({ label: quarter });
    await dialog.getByRole("button", { name: labels.createButton }).click();

    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    expect(await findGoal(request, title)).toBeUndefined();
  });
});

test.describe("Goal cards (F15, decision 1)", () => {
  test("a card shows its status, metric and progress", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const goal = await createGoal(request, uniqueTitle("card"), quarter, {
      gstatus: "on",
      metric: { name: "Qualified leads", unit: "#", target: 100, current: 40 },
    });
    await openGoalsAndSearch(page, manu.userName, goal.title);

    const goalCard = card(page, goal.title);
    await expect(goalCard).toContainText("Qualified leads");
    await expect(goalCard).toContainText("40 / 100");
    await expect(goalCard).toContainText("On track · 40%");
  });
});

test.describe("Moving goals (F15)", () => {
  test("dragging a goal to another quarter saves it, and Undo puts it back", async ({ page, request }) => {
    const firstOrder = orderBeforeEveryColumn();
    const fromQuarter = await createQuarter(request, firstOrder);
    const toQuarter = await createQuarter(request, firstOrder + 1);
    const goal = await createGoal(request, uniqueTitle("drag quarter"), fromQuarter);
    await openGoalsAndSearch(page, manu.userName, goal.title);

    await dragToColumn(page, goal.title, toQuarter);
    const moved = toast(page, `${goal.title} · Quarter: ${fromQuarter} → ${toQuarter}`);
    await expect(moved).toBeVisible();
    await expect.poll(async () => (await findGoal(request, goal.title))?.quarter).toBe(toQuarter);

    await moved.getByRole("button", { name: labels.undoButton }).click();
    await expect.poll(async () => (await findGoal(request, goal.title))?.quarter).toBe(fromQuarter);
    await expect(column(page, fromQuarter).getByText(goal.title)).toBeVisible();
  });

  test("Group by Owner shows a No owner column and the owner's column", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const goal = await createGoal(request, uniqueTitle("by owner"), quarter);
    const manuMember = await findOwnMember(request, manu.userName);
    await openGoalsAndSearch(page, manu.userName, goal.title);

    await page.getByRole("combobox", { name: labels.groupBy }).selectOption({ label: "Owner" });

    await expect(column(page, "No owner")).toHaveCount(1);
    await expect(column(page, manuMember.name).getByText(goal.title)).toBeVisible();
  });

  test("dragging a goal to another owner's column saves the owner", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const goal = await createGoal(request, uniqueTitle("drag owner"), quarter);
    // Asha's column is next to Manu's, so the drop stays inside the window.
    const ashaMember = await findOwnMember(request, asha.userName);
    await openGoalsAndSearch(page, manu.userName, goal.title);
    await page.getByRole("combobox", { name: labels.groupBy }).selectOption({ label: "Owner" });

    await dragToColumn(page, goal.title, ashaMember.name);

    await expect(column(page, ashaMember.name).getByText(goal.title)).toBeVisible();
    await expect.poll(async () => (await findGoal(request, goal.title))?.owner).toBe(ashaMember.id);
  });

  test("Group by Status shows the five statuses and a move saves the status", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const goal = await createGoal(request, uniqueTitle("by status"), quarter);
    await openGoalsAndSearch(page, manu.userName, goal.title);
    await page.getByRole("combobox", { name: labels.groupBy }).selectOption({ label: "Status" });
    for (const status of ["Not started", "On track", "At risk", "Off track", "Achieved"]) await expect(column(page, status)).toHaveCount(1);

    await handle(page, goal.title).focus();
    await page.keyboard.press("ArrowRight");

    await expect(toast(page, `${goal.title} · Status: Not started → On track`)).toBeVisible();
    await expect(column(page, "On track").getByText(goal.title)).toBeVisible();
    await expect.poll(async () => (await findGoal(request, goal.title))?.gstatus).toBe("on");
  });

  test("a member without goals dragging a goal to another quarter is refused", async ({ page, request }) => {
    const firstOrder = orderBeforeEveryColumn();
    const fromQuarter = await createQuarter(request, firstOrder);
    const toQuarter = await createQuarter(request, firstOrder + 1);
    const goal = await createGoal(request, uniqueTitle("member drag"), fromQuarter);
    await openGoalsAndSearch(page, mira.userName, goal.title);

    await dragToColumn(page, goal.title, toQuarter);

    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    await expect(column(page, fromQuarter).getByText(goal.title)).toBeVisible();
    expect((await findGoal(request, goal.title))?.quarter).toBe(fromQuarter);
  });
});

test.describe("Quarter columns (F15, decisions 6 and 7)", () => {
  test("a member without goals choosing Hide column is refused", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    await createGoalSoTheBoardShows(request);
    const quartersBefore = await listQuarters(request);
    await openGoalsAndSearch(page, mira.userName, uniqueTitle("member hide"));

    await pickFromColumnMenu(page, quarter, labels.hideColumn);

    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    await expect(column(page, quarter)).toHaveCount(1);
    expect(await listQuarters(request)).toEqual(quartersBefore);
  });

  test("Move right swaps a quarter with its neighbour, and Undo puts the order back", async ({ page, request }) => {
    const firstOrder = orderBeforeEveryColumn();
    const first = await createQuarter(request, firstOrder);
    const second = await createQuarter(request, firstOrder + 1);
    await createGoalSoTheBoardShows(request);
    await openGoalsAndSearch(page, manu.userName, uniqueTitle("move right"));

    const orderBefore = await listQuarterOrder(request);
    const orderSwapped = [second, first, ...orderBefore.filter((code) => code !== first && code !== second)];
    expect(orderBefore.slice(0, 2)).toEqual([first, second]);

    await pickFromColumnMenu(page, first, "Move right");
    const moved = toast(page, `${first} moved`);
    await expect(moved).toBeVisible();
    await expect.poll(() => isColumnLeftOf(page, second, first)).toBe(true);
    await expect.poll(() => listQuarterOrder(request)).toEqual(orderSwapped);

    await moved.getByRole("button", { name: labels.undoButton }).click();
    await expect.poll(() => listQuarterOrder(request)).toEqual(orderBefore);
    await expect.poll(() => isColumnLeftOf(page, first, second)).toBe(true);
  });

  test("Archive quarter hides the column, and Restore column brings it back", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    await createGoalSoTheBoardShows(request);
    await openGoalsAndSearch(page, manu.userName, uniqueTitle("archive column"));

    await pickFromColumnMenu(page, quarter, "Archive quarter (finished)");
    await expect(toast(page, `${quarter} archived`)).toBeVisible();
    await expect(column(page, quarter)).toHaveCount(0);

    await page.getByRole("button", { name: labels.showHiddenChip }).click();
    await expect(column(page, `${quarter} · archived`)).toHaveCount(1);
    await pickFromColumnMenu(page, quarter, "Restore column");
    await expect(toast(page, `${quarter} restored`)).toBeVisible();
    await expect(column(page, quarter)).toHaveCount(1);
    await expect.poll(async () => (await listQuarters(request)).find((stored) => stored.id === quarter)?.archived).toBe(false);
  });

  test("Hide column hides a quarter, and the hidden quarters chip shows it again", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    await createGoalSoTheBoardShows(request);
    await openGoalsAndSearch(page, manu.userName, uniqueTitle("hide column"));

    await pickFromColumnMenu(page, quarter, labels.hideColumn);
    await expect(toast(page, `${quarter} hidden`)).toBeVisible();
    await expect(column(page, quarter)).toHaveCount(0);

    const hiddenOrArchived = (await listQuarters(request)).filter((stored) => stored.hidden || stored.archived).length;
    const chip = page.getByRole("button", { name: labels.showHiddenChip });
    await expect(chip).toHaveText(`Show hidden and archived quarters (${hiddenOrArchived})`);
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await expect(column(page, `${quarter} · hidden`)).toHaveCount(1);
  });

  test("+ Add <next quarter> adds the quarter after the highest one", async ({ page, request }) => {
    await createGoalSoTheBoardShows(request);
    const highest = (await listQuarters(request)).map((stored) => stored.id).sort().at(-1)!;
    const year = Number(highest.slice(0, 4));
    const number = Number(highest.slice(6));
    const expected = number === 4 ? `${year + 1}-Q1` : `${year}-Q${number + 1}`;
    await openGoals(page, manu.userName);

    const addButton = page.getByRole("button", { name: labels.addQuarterButton });
    await expect(addButton).toHaveText(`+ Add ${expected}`);
    await addButton.click();
    createdQuarters.push(expected);

    await expect(toast(page, `${expected} added`)).toBeVisible();
    await expect.poll(async () => (await listQuarters(request)).map((stored) => stored.id)).toContain(expected);
  });
});

test.describe("Goal filters (F15)", () => {
  test("the search shows only the goals whose title matches", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const shared = uniqueTitle("search");
    const wanted = await createGoal(request, `${shared} wanted`, quarter);
    const other = await createGoal(request, `${shared} other`, quarter);
    await openGoalsAndSearch(page, manu.userName, wanted.title);

    await expect(column(page, quarter).getByText(wanted.title)).toBeVisible();
    await expect(page.getByText(other.title)).toHaveCount(0);
  });

  test("the Status filter shows only goals with that status", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const shared = uniqueTitle("status filter");
    const atRisk = await createGoal(request, `${shared} at risk`, quarter, { gstatus: "risk" });
    const notStarted = await createGoal(request, `${shared} not started`, quarter);
    await openGoalsAndSearch(page, manu.userName, shared);
    await expect(column(page, quarter).getByText(notStarted.title)).toBeVisible();

    await page.getByRole("combobox", { name: labels.statusFilter, exact: true }).selectOption({ label: "At risk" });

    await expect(column(page, quarter).getByText(atRisk.title)).toBeVisible();
    await expect(page.getByText(notStarted.title)).toHaveCount(0);
  });
});
