import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 6-3: the goal drawer (SPEC F16; brief docs/briefs/6-goals.md decisions 1-5, 9 and section 7).
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so it cannot hold a goal and its drawer cannot be opened in a browser;
 * the behaviour is read from the code:
 * - Head (dHead L:1772-1776): kicker "Goal · <quarter or No quarter>[ · Archived]", "Saves as you go", "More actions",
 *   "Close", title field "Title". Our quarter label is the code itself, e.g. "2026-Q1" (decision 5).
 * - ⋯ menu (ACT.dmore L:1777-1786): "Copy link", "Archive" / "Restore from archive" (toast "Archived <title>" with Undo),
 *   "Delete (30-day trash)" → confirm "Delete this?" → "Delete".
 * - Goal form (goalForm L:1959-1974): Status buttons (GSTATUS), Quarter, Owner, Brand, "What success looks like",
 *   Measure (Metric, Unit, Better when, Starting value, Target, Current), Progress "<n>%" or "—" and exactly one help text:
 *   "Progress from the metric (starting value to target)." when target and current are set, "... until a current value
 *   is entered for the metric." with a target only, "Progress from linked projects and tasks. Add a target to measure it
 *   instead." without a target (progress then = average of linked work, done 100, not done 0; decision 1).
 * - Linked work: the items with this goalId, or "Nothing linked yet. Every project, routine and task should tie to a goal.";
 *   "+ Project", "+ Routine", "+ One-off task" open the create modal with this goal picked; "Link existing work…" sets the
 *   item's goalId (CHG.linkgoal L:1975, "Linked to goal: <title>"; the brief adds that text as a toast).
 * - History shows the goal's lines, e.g. "Status: Not started → On track".
 * - A member without `goals` is refused with "Your role can view goals but not change them. Ask Priyanka or Amit." (decision 9).
 *
 * Not tested here: Copy link, Brand, "+ Project" and "+ Routine" (same modal path as "+ One-off task"), Unit and Better when,
 * "Restore from archive" from the menu, Strategy and Linked KPIs (BLOCKED, decision 2).
 *
 * Test data: every goal gets a unique title in its own far-future quarter, so the tests pass on an empty database.
 */

// The screen labels from brief section 7.
const labels = {
  devUserPicker: "Dev user",
  goalsLink: /^Goals/,
  pageTitle: "Marketing goals by quarter",
  search: "Search goals",
  newGoalButton: "+ Goal",
  newGoalDialog: "New goal",
  goalField: "Goal",
  quarterField: "Quarter",
  ownerField: "Owner",
  createButton: "Create and open",
  title: "Title",
  statusGroup: "Status",
  successField: "What success looks like",
  targetField: "Target",
  currentField: "Current",
  linkExisting: /^Link existing work/,
  oneOffTask: "+ One-off task",
  newTaskDialog: "New one-off task",
  moreActions: "More actions",
  archive: "Archive",
  delete: "Delete (30-day trash)",
  deleteDialog: "Delete this?",
  deleteButton: "Delete",
  undoButton: "Undo",
  history: /^History( \(\d+\))?$/,
};

// The texts these tests expect on screen and from the server.
const messages = {
  metricHelp: "Progress from the metric (starting value to target).",
  targetOnlyHelp: "Progress from linked projects and tasks until a current value is entered for the metric.",
  linkedWorkHelp: "Progress from linked projects and tasks. Add a target to measure it instead.",
  nothingLinked: "Nothing linked yet. Every project, routine and task should tie to a goal.",
  noGoalsPermission: "Your role can view goals but not change them. Ask Priyanka or Amit.",
  goalNotFound: "Goal not found.",
};

// The seeded dev users: the admin, an ops user with `goals` and a member without it.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };
const mira = { userName: "Mira Member" };

type StoredMetric = { name: string | null; unit: string; dir: string; base: number | null; target: number | null; current: number | null };
type StoredGoal = {
  id: number;
  title: string;
  quarter: string | null;
  owner: number | null;
  gstatus: string;
  desc: string;
  archived: boolean;
  metric: StoredMetric;
};
type StoredItem = { id: number; title: string; goalId: number | string | null };

// The quarters a test created, archived after it so the board does not keep growing.
let createdQuarters: string[] = [];

// The largest order a quarter can have (PostgreSQL integer), where finished test quarters are put out of the way.
const lastPossibleOrder = 2147483647;

// Makes a title no other test or run uses, so a search shows only this test's cards.
function uniqueTitle(what: string) {
  return `e2e goal drawer ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Picks a far-future quarter code (years 3000-8999) that is not in the list yet.
async function pickUnusedQuarter(request: APIRequestContext): Promise<string> {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, manu.userName) })).json();
  const used: string[] = settings.quarters.map((quarter: { id: string }) => quarter.id);
  for (;;) {
    const code = `${3000 + Math.floor(Math.random() * 6000)}-Q${1 + Math.floor(Math.random() * 4)}`;
    if (!used.includes(code)) return code;
  }
}

// Creates a shown quarter column as Manu, first on the board so it stays in view, and returns its code.
async function createQuarter(request: APIRequestContext): Promise<string> {
  const code = await pickUnusedQuarter(request);
  const order = -Math.floor(Date.now() / 1000);
  const response = await request.put(`/api/settings/quarters/${code}`, { headers: await headersFor(request, manu.userName), data: { order } });
  expect(response.status(), await response.text()).toBe(200);
  createdQuarters.push(code);
  return code;
}

// Creates a goal as Manu, owned by Manu, in a new quarter of its own, then applies any extra changes, and returns it.
async function createGoal(request: APIRequestContext, title: string, changes?: object): Promise<StoredGoal> {
  const headers = await headersFor(request, manu.userName);
  const quarter = await createQuarter(request);
  const owner = (await findOwnMember(request, manu.userName)).id;
  const created = await request.post("/api/goals", { headers, data: { title, quarter, owner } });
  expect(created.status(), await created.text()).toBe(201);
  const goal: StoredGoal = await created.json();
  if (!changes) return goal;
  const changed = await request.patch(`/api/goals/${goal.id}`, { headers, data: changes });
  expect(changed.status(), await changed.text()).toBe(200);
  return changed.json();
}

// Reads one goal from the goals list, or undefined when it is not there (deleted).
async function readGoal(request: APIRequestContext, id: number): Promise<StoredGoal | undefined> {
  const goals: StoredGoal[] = await (await request.get("/api/goals", { headers: await headersFor(request, manu.userName) })).json();
  return goals.find((goal) => goal.id === id);
}

// Creates a one-off task as Manu, owned by Manu, linked to the given goal (or "_adhoc"), and returns it.
async function createTask(request: APIRequestContext, title: string, goalId: number | "_adhoc"): Promise<StoredItem> {
  const owner = (await findOwnMember(request, manu.userName)).id;
  const response = await request.post("/api/items", {
    headers: await headersFor(request, manu.userName),
    data: { kind: "task", title, owner, goalId, actType: "c_blog" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Closes an item as Asha (an admin may approve), so it counts as done work.
async function closeItem(request: APIRequestContext, id: number) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: { status: "done" } });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads one item as Manu, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, manu.userName) })).json();
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// Opens a goal's drawer straight from its `#goal-<id>` link, signed in as the given user.
async function openGoalByLink(page: Page, userName: string, goal: StoredGoal) {
  await signInAs(page, userName, `/#goal-${goal.id}`);
  await expect(drawer(page)).toBeVisible();
}

// Signs in, opens Goals from the side menu and searches, so only the given title's card shows.
async function openGoalsAndSearch(page: Page, userName: string, search: string) {
  await signInAs(page, userName);
  await page.getByRole("link", { name: labels.goalsLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle })).toBeVisible();
  await page.getByRole("searchbox", { name: labels.search }).fill(search);
}

// The goal drawer, told apart from the item drawer by its "Goal · " kicker.
function drawer(page: Page) {
  return page.getByRole("dialog").filter({ hasText: /Goal · / });
}

// The open control of a goal card: a button named by the goal title.
function cardTitle(page: Page, title: string) {
  return page.getByRole("button", { name: title, exact: true });
}

// A toast that holds the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// One of the drawer's Status buttons.
function statusButton(page: Page, label: string) {
  return drawer(page).getByRole("group", { name: labels.statusGroup }).getByRole("button", { name: label, exact: true });
}

// Does an action and waits for the PATCH of the goal it sends, then returns the sent body and the answer's status.
async function doAndWaitForGoalSave(page: Page, goalId: number, action: () => Promise<void>) {
  const saved = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/goals/${goalId}`),
  );
  await action();
  const response = await saved;
  return { body: response.request().postDataJSON(), status: response.status() };
}

// Types a value in a drawer field, leaves the field so it saves, and returns the sent body once the server answered.
async function fillAndSave(page: Page, goalId: number, label: string, value: string) {
  return doAndWaitForGoalSave(page, goalId, async () => {
    await drawer(page).getByLabel(label, { exact: true }).fill(value);
    await drawer(page).getByLabel(label, { exact: true }).press("Tab");
  });
}

// Opens the drawer's ⋯ menu and picks one of its entries.
async function chooseFromMenu(page: Page, entry: string) {
  await drawer(page).getByRole("button", { name: labels.moreActions }).click();
  await page.getByRole("menu").getByRole("menuitem", { name: entry, exact: true }).click();
}

// Unfolds the drawer's History section.
async function openHistory(page: Page) {
  await drawer(page).getByText(labels.history).click();
}

test.beforeEach(() => {
  createdQuarters = [];
});

// Closes the page so no save is still waiting, then archives the quarters the test created and moves them to the end.
test.afterEach(async ({ page, request }) => {
  await page.close();
  const headers = await headersFor(request, manu.userName);
  for (const code of createdQuarters) {
    await request.put(`/api/settings/quarters/${code}`, { headers, data: { archived: true, order: lastPossibleOrder } });
  }
});

test.describe("Opening the goal drawer (F16)", () => {
  test("clicking a goal card title opens its drawer", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("card click"));
    await openGoalsAndSearch(page, manu.userName, goal.title);

    await cardTitle(page, goal.title).click();

    await expect(drawer(page)).toContainText(`Goal · ${goal.quarter}`);
    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(goal.title);
    await expect(page).toHaveURL(new RegExp(`#goal-${goal.id}$`));
  });

  test("opening the #goal-<id> link opens that goal's drawer", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("deep link"));

    await openGoalByLink(page, manu.userName, goal);

    await expect(drawer(page)).toContainText(`Goal · ${goal.quarter}`);
    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(goal.title);
  });

  test("+ Goal and Create and open opens the new goal's drawer", async ({ page, request }) => {
    const quarter = await createQuarter(request);
    const title = uniqueTitle("create and open");
    await openGoalsAndSearch(page, manu.userName, title);

    await page.getByRole("button", { name: labels.newGoalButton, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: labels.newGoalDialog });
    await dialog.getByLabel(labels.goalField).fill(title);
    await dialog.getByLabel(labels.quarterField).selectOption({ label: quarter });
    await dialog.getByRole("button", { name: labels.createButton }).click();

    await expect(drawer(page)).toContainText(`Goal · ${quarter}`);
    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(title);
  });
});

test.describe("Goal fields (F16)", () => {
  test("a Status button saves the status and shows it in History", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("status"));
    await openGoalByLink(page, manu.userName, goal);

    const save = await doAndWaitForGoalSave(page, goal.id, () => statusButton(page, "On track").click());

    expect(save).toEqual({ body: { gstatus: "on" }, status: 200 });
    await expect(statusButton(page, "On track")).toHaveAttribute("aria-pressed", "true");
    expect((await readGoal(request, goal.id))?.gstatus).toBe("on");
    await openHistory(page);
    await expect(drawer(page).getByText("Status: Not started → On track")).toBeVisible();
  });

  test("a new owner is saved", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("owner"));
    const ashaMember = await findOwnMember(request, asha.userName);
    await openGoalByLink(page, manu.userName, goal);

    const save = await doAndWaitForGoalSave(page, goal.id, () =>
      drawer(page).getByRole("combobox", { name: labels.ownerField, exact: true }).selectOption({ label: ashaMember.name }).then(() => undefined),
    );

    expect(save).toEqual({ body: { owner: ashaMember.id }, status: 200 });
    expect((await readGoal(request, goal.id))?.owner).toBe(ashaMember.id);
  });

  test("a new quarter is saved and shows in the kicker", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("quarter"));
    const otherQuarter = await createQuarter(request);
    await openGoalByLink(page, manu.userName, goal);

    const save = await doAndWaitForGoalSave(page, goal.id, () =>
      drawer(page).getByRole("combobox", { name: labels.quarterField, exact: true }).selectOption({ label: otherQuarter }).then(() => undefined),
    );

    expect(save).toEqual({ body: { quarter: otherQuarter }, status: 200 });
    expect((await readGoal(request, goal.id))?.quarter).toBe(otherQuarter);
    await expect(drawer(page)).toContainText(`Goal · ${otherQuarter}`);
  });

  test("What success looks like is saved as the description", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("success"));
    const description = "We win when 2,500 qualified leads come in.";
    await openGoalByLink(page, manu.userName, goal);

    const save = await fillAndSave(page, goal.id, labels.successField, description);

    expect(save).toEqual({ body: { desc: description }, status: 200 });
    expect((await readGoal(request, goal.id))?.desc).toBe(description);
  });

  test("a member without goals changing the status is refused and the status stays", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("member refused"));
    await openGoalByLink(page, mira.userName, goal);

    const save = await doAndWaitForGoalSave(page, goal.id, () => statusButton(page, "On track").click());

    expect(save.status).toBe(403);
    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    await expect(statusButton(page, "Not started")).toHaveAttribute("aria-pressed", "true");
    expect((await readGoal(request, goal.id))?.gstatus).toBe("not");
  });

  test("a member without goals changing the title is refused and the title goes back", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("member title"));
    await openGoalByLink(page, mira.userName, goal);

    const save = await fillAndSave(page, goal.id, labels.title, `${goal.title} changed`);

    expect(save.status).toBe(403);
    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    await expect(drawer(page).getByLabel(labels.title, { exact: true })).toHaveValue(goal.title);
    expect((await readGoal(request, goal.id))?.title).toBe(goal.title);
  });

  test("a member without goals changing the owner is refused and the owner goes back", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("member owner"));
    const ashaMember = await findOwnMember(request, asha.userName);
    await openGoalByLink(page, mira.userName, goal);
    const ownerSelect = drawer(page).getByRole("combobox", { name: labels.ownerField, exact: true });

    const save = await doAndWaitForGoalSave(page, goal.id, () => ownerSelect.selectOption({ label: ashaMember.name }).then(() => undefined));

    expect(save.status).toBe(403);
    await expect(toast(page, messages.noGoalsPermission)).toBeVisible();
    await expect(ownerSelect).toHaveValue(String(goal.owner));
    expect((await readGoal(request, goal.id))?.owner).toBe(goal.owner);
  });
});

test.describe("Measure and progress (F16, decision 1)", () => {
  test("a target then a current value give metric progress and save only those metric fields", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("measure"), { metric: { name: "Qualified leads" } });
    await openGoalByLink(page, manu.userName, goal);

    const targetSave = await fillAndSave(page, goal.id, labels.targetField, "200");
    expect(targetSave).toEqual({ body: { metric: { target: 200 } }, status: 200 });
    await expect(drawer(page).getByText(messages.targetOnlyHelp)).toBeVisible();

    const currentSave = await fillAndSave(page, goal.id, labels.currentField, "50");
    expect(currentSave).toEqual({ body: { metric: { current: 50 } }, status: 200 });
    await expect(drawer(page).getByText(messages.metricHelp)).toBeVisible();
    await expect(drawer(page).getByText("25%", { exact: true })).toBeVisible();

    expect((await readGoal(request, goal.id))?.metric).toEqual({ ...goal.metric, target: 200, current: 50 });
  });

  test("without a target, linked work gives the progress", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("work progress"));
    const done = await createTask(request, uniqueTitle("done task"), goal.id);
    await createTask(request, uniqueTitle("open task"), goal.id);
    await closeItem(request, done.id);

    await openGoalByLink(page, manu.userName, goal);

    await expect(drawer(page).getByText(messages.linkedWorkHelp)).toBeVisible();
    await expect(drawer(page).getByText("50%", { exact: true })).toBeVisible();
  });
});

test.describe("Linked work (F16)", () => {
  test("an item with this goal shows under Linked work", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("linked"));
    const task = await createTask(request, uniqueTitle("linked task"), goal.id);

    await openGoalByLink(page, manu.userName, goal);

    await expect(drawer(page).getByText(task.title, { exact: true })).toBeVisible();
    await expect(drawer(page).getByText(messages.nothingLinked)).toHaveCount(0);
  });

  test("a goal with no linked work says Nothing linked yet", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("nothing linked"));

    await openGoalByLink(page, manu.userName, goal);

    await expect(drawer(page).getByText(messages.nothingLinked)).toBeVisible();
  });

  test("Link existing work links the chosen item to the goal", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("link existing"));
    const task = await createTask(request, uniqueTitle("existing task"), "_adhoc");
    await openGoalByLink(page, manu.userName, goal);

    const linked = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/items/${task.id}`));
    await drawer(page).getByRole("combobox", { name: labels.linkExisting }).selectOption({ label: `${task.title} (One-off task)` });
    expect((await linked).request().postDataJSON()).toEqual({ goalId: goal.id });

    await expect(toast(page, `Linked to goal: ${goal.title}`)).toBeVisible();
    expect((await readItem(request, task.id)).goalId).toBe(goal.id);
    await expect(drawer(page).getByText(task.title, { exact: true })).toBeVisible();
  });

  test("+ One-off task creates a task for this goal that shows under Linked work", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("one-off"));
    const taskTitle = uniqueTitle("new task");
    await openGoalByLink(page, manu.userName, goal);

    await drawer(page).getByRole("button", { name: labels.oneOffTask, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: labels.newTaskDialog });
    await expect(dialog.getByRole("combobox", { name: labels.goalField, exact: true })).toHaveValue(String(goal.id));
    await dialog.getByLabel(labels.title, { exact: true }).fill(taskTitle);
    await dialog.getByLabel(/^Activity type/).selectOption({ value: "c_blog" });
    await dialog.getByRole("button", { name: labels.createButton }).click();
    await expect(dialog).toHaveCount(0);

    await page.goto(`/#goal-${goal.id}`);
    await expect(drawer(page).getByText(taskTitle, { exact: true })).toBeVisible();
  });
});

test.describe("Goal ⋯ menu (F16, decision 3)", () => {
  test("Archive archives the goal, and Undo restores it", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("archive"));
    await openGoalByLink(page, manu.userName, goal);

    await chooseFromMenu(page, labels.archive);

    const archived = toast(page, `Archived ${goal.title}`);
    await expect(archived).toBeVisible();
    await expect(drawer(page)).toContainText(`Goal · ${goal.quarter} · Archived`);
    await expect.poll(async () => (await readGoal(request, goal.id))?.archived).toBe(true);

    await archived.getByRole("button", { name: labels.undoButton }).click();
    await expect.poll(async () => (await readGoal(request, goal.id))?.archived).toBe(false);
  });

  test("Delete asks Delete this? and removes the goal from the board and the API", async ({ page, request }) => {
    const goal = await createGoal(request, uniqueTitle("delete"));
    await openGoalsAndSearch(page, manu.userName, goal.title);
    await cardTitle(page, goal.title).click();

    await chooseFromMenu(page, labels.delete);
    await page.getByRole("dialog", { name: labels.deleteDialog }).getByRole("button", { name: labels.deleteButton, exact: true }).click();

    await expect(drawer(page)).toHaveCount(0);
    await expect(cardTitle(page, goal.title)).toHaveCount(0);
    expect(await readGoal(request, goal.id)).toBeUndefined();
    const changed = await request.patch(`/api/goals/${goal.id}`, { headers: await headersFor(request, manu.userName), data: { gstatus: "on" } });
    expect(changed.status()).toBe(404);
    expect((await changed.json()).error).toBe(messages.goalNotFound);
  });
});
