import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 9-3: the Home dashboard (SPEC F22; brief docs/briefs/9-dashboards.md decisions 10, 11 and 12, section 5 "9-3").
 * The "Key updates this week" panel is tested in team-updates.spec.ts.
 *
 * Expected behaviour, read from legacy/marketing-desk.html (the legacy page refuses every write outside claude.ai, so
 * the data cannot be made there in a browser; the behaviour is read from the code):
 * - Header (VIEWR.home.head, L:2094-2106): kicker "<long day> · India time" (longDay L:1206, e.g. "Thursday, Dec 10"),
 *   title "Marketing Desk", buttons "+ Request", "+ Task", "+ Project" opening the create modals.
 * - Stat buttons (stat L:1516, a button with the number then the label): "Active projects", "Open tasks",
 *   "Due in 7 days", "Overdue", "Routines done" ("—" or "n%"), "New requests", "Needs review", "Checked in today"
 *   ("n/total"). Open tasks opens the Work plan with Kind set to one-off tasks (goTo, L:2090; legacy keeps that
 *   filter on later visits, our platform drops it when another page opens, as the main session asked), Overdue opens My work for everyone, New requests the Pipeline, Needs review the Review queue.
 * - Needs attention (L:2124-2137): blocked, late, at risk, overdue, passed milestone; the first 10 rows, then
 *   "See all N". Milestones in the next 14 days (L:2138-2143): undone milestones of open projects, the first 12.
 * - Goals · <quarter> with "All goals" (L:2144-2147): the goals of this quarter. Legacy writes "Q4 2026"; our platform
 *   shows the code "2026-Q4" (DECISIONS "Quarter label").
 * - Team workload (L:2148-2152): one row per member, "N open (M late) · K routines"; our platform leaves managers out
 *   (decision 10, DEC:252).
 * - Recent activity (L:2153-2160): the newest 14 history lines of items, goals and requests, each naming the record.
 * - Home is the same page for every signed-in member: it only reads.
 *
 * Test data: every test makes its own records with unique titles and names, and stat numbers are compared with
 * GET /api/dashboard/home or read before and after a change, so each test passes alone on an empty database.
 * Because rows of other tests can fill the first 10 (Needs attention) or 12 (Milestones) places, those tests check
 * the row when the server lists it within that many, and "See all N" or the count otherwise.
 */

// The screen names from brief section 5 "9-3" and decision 12.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  homeLink: /^Home/,
  title: "Marketing Desk",
  newRequestButton: "+ Request",
  newTaskButton: "+ Task",
  newProjectButton: "+ Project",
  newRequestDialog: "New marketing work request",
  newTaskDialog: "New one-off task",
  newProjectDialog: "New project",
  needsAttention: /^Needs attention/,
  milestones: /^Milestones in the next 14 days/,
  goals: /^Goals · /,
  allGoals: "All goals",
  workload: /^Team workload/,
  recentActivity: /^Recent activity/,
  everyonesWork: "Everyone's work",
  reviewQueue: "Review queue",
  pipeline: "Pipeline",
  workPlan: "Work plan",
  workPlanLink: /^Work plan/,
  kindFilter: "Kind",
};

// The values of the Work plan's Kind filter: "Routines + one-off" (no filter) and "One-off tasks only".
const kindValues = { everyKind: "", oneOffTasks: "task" };

// The eight stat buttons, in the header's order.
const statLabels = ["Active projects", "Open tasks", "Due in 7 days", "Overdue", "Routines done", "New requests", "Needs review", "Checked in today"] as const;
type StatLabel = (typeof statLabels)[number];

// The seeded dev users and their team members' first names. Asha is the admin, Manu ops, Mira a member.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type HomeDashboard = {
  stats: {
    activeProjects: number;
    openTasks: number;
    dueIn7Days: number;
    overdue: number;
    routinesDonePct: number | null;
    newRequests: number;
    needsReview: number;
    checkedInToday: number;
  };
  needsAttention: number[];
  milestonesNext14Days: { itemId: number; milestoneId: number }[];
  workload: { member: number; open: number; overdue: number }[];
};
type HistoryFeedEntry = { t: string; ref: { type: string; id: number } };

// The members the workload tests add, removed from the team after each test so other specs see the seeded team.
const addedMemberIds: number[] = [];

// Makes a title no other test or run uses.
function uniqueTitle(what: string) {
  return `e2e home ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Makes a one-word first name no other test or run uses (the server keeps the first word only).
function uniqueFirstName(what: string) {
  return `${what}${Date.now()}${Math.floor(Math.random() * 10000)}`;
}

// Gives today's date in India as "YYYY-MM-DD", the team's calendar.
function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// Adds whole days to a "YYYY-MM-DD" date.
function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10);
}

// Shows a date the way the legacy longDay does, for example "Thursday, Dec 10".
function formatLongDay(day: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "long", month: "short", day: "numeric" }).format(new Date(Date.parse(day)));
}

// Gives the code of the quarter a date is in, for example "2026-Q4". Screens show the code, not legacy qLabel's
// "Q4 2026" (DECISIONS "Quarter label", the person's answer to Q48).
function quarterCode(day: string): string {
  return `${day.slice(0, 4)}-Q${Math.floor((Number(day.slice(5, 7)) - 1) / 3) + 1}`;
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Finds a team member's id by first name.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers: await headersFor(request, asha.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Reads the Home dashboard from the server as the given user.
async function readDashboard(request: APIRequestContext, userName = asha.userName): Promise<HomeDashboard> {
  const response = await request.get("/api/dashboard/home", { headers: await headersFor(request, userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Creates an Ad hoc task or project as Asha with the given fields, owned by Asha unless an owner is given, and
// returns its id.
async function createItem(request: APIRequestContext, fields: Record<string, unknown>): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, asha.userName),
    data: { kind: "task", owner: await findMemberId(request, asha.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Changes an item as Asha.
async function patchItem(request: APIRequestContext, itemId: number, changes: Record<string, unknown>) {
  const response = await request.patch(`/api/items/${itemId}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status(), await response.text()).toBe(200);
}

// Creates a request as Asha (it starts in the New stage) and returns its id.
async function createRequest(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Adds a team member as Asha (the admin) with a unique first name, optionally marks them a manager, and returns them.
async function createMember(request: APIRequestContext, what: string, isManager: boolean): Promise<{ id: number; name: string }> {
  const headers = await headersFor(request, asha.userName);
  const created = await request.post("/api/members", { headers, data: { name: uniqueFirstName(what) } });
  expect(created.status(), await created.text()).toBe(201);
  const member: { id: number; name: string } = await created.json();
  addedMemberIds.push(member.id);
  if (isManager) {
    const marked = await request.patch(`/api/members/${member.id}`, { headers, data: { mgr: true } });
    expect(marked.status(), await marked.text()).toBe(200);
  }
  return member;
}

// Reads the newest history line the server has for one record, written since the given moment.
async function readNewestHistory(request: APIRequestContext, type: "items" | "requests", id: number, since: string): Promise<HistoryFeedEntry> {
  const response = await request.get(`/api/history?since=${encodeURIComponent(since)}&type=${type}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  const entries: HistoryFeedEntry[] = await response.json();
  return entries.find((entry) => entry.ref.id === id)!;
}

// Opens the app, signs in with the dev login as a seeded user and opens Home from the main menu.
async function openHomeAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.homeLink }).click();
  await expect(page.getByRole("main").getByRole("heading", { name: labels.title, exact: true })).toBeVisible();
}

// The stat button with the given label: its name is the label, with or without the number before it.
function statButton(page: Page, label: StatLabel) {
  return page.getByRole("main").getByRole("button", { name: new RegExp(`^(\\S+?\\s*)?${label}$`) });
}

// Reads the number a stat button shows (the text before its label).
async function readStatNumber(page: Page, label: StatLabel): Promise<number> {
  const text = (await statButton(page, label).textContent()) ?? "";
  return Number(text.replace(label, "").trim());
}

// What a stat button shows for a server stat: the number, "n%" or "—" for Routines done, "n/" then the total for
// Checked in today.
function expectedStatText(dashboard: HomeDashboard, label: StatLabel): RegExp {
  const stats = dashboard.stats;
  const shown: Record<StatLabel, string> = {
    "Active projects": String(stats.activeProjects),
    "Open tasks": String(stats.openTasks),
    "Due in 7 days": String(stats.dueIn7Days),
    Overdue: String(stats.overdue),
    "Routines done": stats.routinesDonePct === null ? "—" : `${stats.routinesDonePct}%`,
    "New requests": String(stats.newRequests),
    "Needs review": String(stats.needsReview),
    "Checked in today": `${stats.checkedInToday}/\\d+`,
  };
  return new RegExp(`^\\s*${shown[label]}\\s*${label}\\s*$`);
}

// The Home panel that holds the heading with the given name.
function panel(page: Page, heading: RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) });
}

// A member's Team workload row: a button named "<first name> N open (M late) · K routines".
function workloadRow(page: Page, memberName: string) {
  return panel(page, labels.workload).getByRole("button", { name: new RegExp(`^${memberName} \\d+ open`) });
}

// Opens a page from the main menu by its link name.
async function openFromMenu(page: Page, linkName: RegExp) {
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: linkName }).click();
}

// The Work plan's Kind filter (routines, one-off tasks or both).
function kindFilter(page: Page) {
  return page.getByRole("main").getByRole("combobox", { name: labels.kindFilter, exact: true });
}

// The dialog with the given name.
function dialog(page: Page, name: string) {
  return page.getByRole("dialog", { name });
}

test.afterEach(async ({ page, request }) => {
  await page.close();
  const headers = await headersFor(request, asha.userName);
  for (const id of addedMemberIds.splice(0)) {
    const response = await request.patch(`/api/members/${id}`, { headers, data: { active: false } });
    expect(response.status(), await response.text()).toBe(200);
  }
});

test.describe("Home header (F22)", () => {
  test("the kicker shows today's long day in India time and the title is Marketing Desk", async ({ page }) => {
    await openHomeAs(page, asha.userName);

    await expect(page.getByRole("main").getByText(`${formatLongDay(todayInIndia())} · India time`, { exact: true })).toBeVisible();
  });

  const createButtons = [
    { button: labels.newRequestButton, dialogName: labels.newRequestDialog },
    { button: labels.newTaskButton, dialogName: labels.newTaskDialog },
    { button: labels.newProjectButton, dialogName: labels.newProjectDialog },
  ];
  for (const { button, dialogName } of createButtons) {
    test(`"${button}" opens the ${dialogName} modal`, async ({ page }) => {
      await openHomeAs(page, asha.userName);

      await page.getByRole("main").getByRole("button", { name: button, exact: true }).click();

      await expect(dialog(page, dialogName)).toBeVisible();
    });
  }
});

test.describe("Home stats (F22)", () => {
  test("each stat button shows the number the server computes", async ({ page, request }) => {
    const dashboard = await readDashboard(request);
    await openHomeAs(page, asha.userName);

    for (const label of statLabels) {
      await expect(statButton(page, label)).toHaveText(expectedStatText(dashboard, label));
    }
  });

  test("Overdue goes up by one when a task becomes overdue", async ({ page, request }) => {
    await openHomeAs(page, asha.userName);
    await expect(statButton(page, "Overdue")).toBeVisible();
    const before = await readStatNumber(page, "Overdue");

    await createItem(request, { title: uniqueTitle("overdue stat"), due: addDays(todayInIndia(), -2) });
    await openHomeAs(page, asha.userName);

    await expect(statButton(page, "Overdue")).toHaveText(new RegExp(`^\\s*${before + 1}\\s*Overdue\\s*$`));
  });

  test("clicking Overdue opens everyone's work", async ({ page }) => {
    await openHomeAs(page, asha.userName);

    await statButton(page, "Overdue").click();

    await expect(page.getByRole("main").getByRole("heading", { name: labels.everyonesWork, exact: true })).toBeVisible();
  });

  test("clicking Open tasks opens the Work plan showing one-off tasks only, and the menu's Work plan later shows every kind", async ({ page }) => {
    await openHomeAs(page, asha.userName);

    await statButton(page, "Open tasks").click();

    await expect(page.getByRole("main").getByRole("heading", { name: labels.workPlan, exact: true })).toBeVisible();
    await expect(kindFilter(page)).toHaveValue(kindValues.oneOffTasks);

    await openFromMenu(page, labels.homeLink);
    await openFromMenu(page, labels.workPlanLink);

    await expect(page.getByRole("main").getByRole("heading", { name: labels.workPlan, exact: true })).toBeVisible();
    await expect(kindFilter(page)).toHaveValue(kindValues.everyKind);
  });

  test("clicking Needs review opens the Review queue", async ({ page }) => {
    await openHomeAs(page, asha.userName);

    await statButton(page, "Needs review").click();

    await expect(page.getByRole("main").getByRole("heading", { name: labels.reviewQueue, exact: true })).toBeVisible();
  });

  test("clicking New requests opens the Pipeline", async ({ page }) => {
    await openHomeAs(page, asha.userName);

    await statButton(page, "New requests").click();

    await expect(page.getByRole("main").getByRole("heading", { name: labels.pipeline, exact: true })).toBeVisible();
  });
});

test.describe("Home panels (F22)", () => {
  test("an overdue task appears in Needs attention", async ({ page, request }) => {
    const title = uniqueTitle("needs attention");
    const itemId = await createItem(request, { title, due: addDays(todayInIndia(), -3) });
    const dashboard = await readDashboard(request);
    const position = dashboard.needsAttention.indexOf(itemId);
    expect(position).toBeGreaterThanOrEqual(0);

    await openHomeAs(page, asha.userName);

    const attention = panel(page, labels.needsAttention);
    if (position < 10) await expect(attention.getByText(title)).toBeVisible();
    else await expect(attention.getByRole("button", { name: `See all ${dashboard.needsAttention.length}` })).toBeVisible();
  });

  test("a project milestone due in 3 days appears in Milestones in the next 14 days", async ({ page, request }) => {
    const title = uniqueTitle("milestone project");
    const milestoneName = uniqueTitle("milestone");
    const today = todayInIndia();
    const projectId = await createItem(request, { kind: "project", title, start: today, due: addDays(today, 30) });
    const added = await request.post(`/api/items/${projectId}/milestones`, {
      headers: await headersFor(request, asha.userName),
      data: { name: milestoneName, date: addDays(today, 3) },
    });
    expect(added.status(), await added.text()).toBe(201);
    const dashboard = await readDashboard(request);
    const position = dashboard.milestonesNext14Days.findIndex((row) => row.itemId === projectId);
    expect(position).toBeGreaterThanOrEqual(0);

    await openHomeAs(page, asha.userName);

    const milestones = panel(page, labels.milestones);
    if (position < 12) await expect(milestones.getByText(milestoneName)).toBeVisible();
    else await expect(milestones.getByRole("heading", { name: labels.milestones })).toContainText(String(dashboard.milestonesNext14Days.length));
  });

  test("Team workload shows a member's open work count", async ({ page, request }) => {
    const member = await createMember(request, "Load", false);
    await createItem(request, { title: uniqueTitle("workload"), owner: member.id });
    const dashboard = await readDashboard(request);
    expect(dashboard.workload.find((row) => row.member === member.id)).toMatchObject({ open: 1, overdue: 0 });

    await openHomeAs(page, asha.userName);

    await expect(workloadRow(page, member.name)).toHaveAccessibleName(`${member.name} 1 open · 0 routines`);
  });

  test("Team workload leaves out a manager", async ({ page, request }) => {
    const manager = await createMember(request, "Boss", true);
    await createItem(request, { title: uniqueTitle("manager workload"), owner: manager.id });
    const dashboard = await readDashboard(request);
    expect(dashboard.workload.map((row) => row.member)).not.toContain(manager.id);

    await openHomeAs(page, asha.userName);

    await expect(workloadRow(page, mira.memberName)).toBeVisible();
    await expect(workloadRow(page, manager.name)).toHaveCount(0);
  });

  test("the Goals panel lists a goal of the current quarter", async ({ page, request }) => {
    const today = todayInIndia();
    const title = uniqueTitle("goal");
    const response = await request.post("/api/goals", {
      headers: await headersFor(request, manu.userName),
      data: { title, quarter: quarterCode(today), owner: await findMemberId(request, manu.memberName) },
    });
    expect(response.status(), await response.text()).toBe(201);

    await openHomeAs(page, asha.userName);

    const goals = panel(page, labels.goals);
    await expect(goals.getByRole("heading", { name: new RegExp(`^Goals · ${quarterCode(today)}`) })).toBeVisible();
    await expect(goals.getByRole("button", { name: labels.allGoals })).toBeVisible();
    await expect(goals.getByText(title)).toBeVisible();
  });

  test("Recent activity shows a change made to an item", async ({ page, request }) => {
    const since = new Date().toISOString();
    const title = uniqueTitle("activity item");
    const itemId = await createItem(request, { title });
    await patchItem(request, itemId, { priority: "urgent" });
    const change = await readNewestHistory(request, "items", itemId, since);

    await openHomeAs(page, asha.userName);

    const row = panel(page, labels.recentActivity).getByRole("listitem").filter({ hasText: title });
    await expect(row.filter({ hasText: change.t })).toBeVisible();
  });

  test("Recent activity shows a change made to a request", async ({ page, request }) => {
    const since = new Date().toISOString();
    const title = uniqueTitle("activity request");
    const requestId = await createRequest(request, title);
    const response = await request.patch(`/api/requests/${requestId}`, { headers: await headersFor(request, asha.userName), data: { stage: "review" } });
    expect(response.status(), await response.text()).toBe(200);
    const change = await readNewestHistory(request, "requests", requestId, since);

    await openHomeAs(page, asha.userName);

    const row = panel(page, labels.recentActivity).getByRole("listitem").filter({ hasText: title });
    await expect(row.filter({ hasText: change.t })).toBeVisible();
  });
});

test.describe("Home for a member (F22)", () => {
  test("a member sees the same stats and panels as the admin", async ({ page, request }) => {
    const dashboard = await readDashboard(request, mira.userName);
    expect(dashboard).toEqual(await readDashboard(request, asha.userName));

    await openHomeAs(page, mira.userName);

    for (const label of statLabels) {
      await expect(statButton(page, label)).toHaveText(expectedStatText(dashboard, label));
    }
    for (const heading of [labels.needsAttention, labels.milestones, labels.goals, labels.workload, labels.recentActivity]) {
      await expect(page.getByRole("heading", { name: heading })).toBeVisible();
    }
  });
});
