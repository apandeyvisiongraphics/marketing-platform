import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-5: Projects Timeline, Scorecard and stats (SPEC F10; brief docs/briefs/4-work-plan-and-projects.md
 * sections 3.4 and 3.5, Decision 4).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it):
 * - Stats (L:2718): Active projects, On track, At risk, Blocked or late, No check-in today, Milestone passed,
 *   Needs review.
 * - Timeline rows (L:2789-2799) carry markers titled "Start <d>. Drag to move.", "<name> · <d>. Drag to move, click
 *   to edit." and "Due <d>. Drag to move.".
 * - Dragging a milestone dot past 5 px saves its date and toasts "<name> moved to <d>" (L:2823). Decision 4: no Undo.
 * - Dragging a set due date opens the reason modal (dueChange) and saves nothing until it is sent (L:2819).
 * - A click on an empty spot opens "Add a milestone · <title>" with the day filled; Add without a name toasts
 *   "Name the milestone." (L:2841-2847).
 * - Someone who may not edit cannot drag (S.canWrite, L:2812); the server refuses the change too.
 * - Scorecard (L:2746-2772): rows Person, columns Status light; a click on a box shows "<row> · <col>" with its projects.
 */

// The screen labels these tests use.
const labels = {
  devUserPicker: "Dev user",
  projectsLink: "Projects",
  search: "Search",
};

// The dev users and the first names their team members have in the seed.
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Today in India, "YYYY-MM-DD", the day the app counts from.
function indiaToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// Adds whole days to a "YYYY-MM-DD" day.
function addDays(day: string, days: number): string {
  return new Date(Date.parse(day) + days * 864e5).toISOString().slice(0, 10);
}

// Shows a day the way the app's toasts do: "Dec 9", with the year only when it is not this year.
function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  const showYear = year !== Number(indiaToday().slice(0, 4));
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(showYear && { year: "numeric" }) });
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Finds a dev member's team member id by first name.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers: await headersFor(request, manu.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Creates a Manu-owned project starting in 5 days and due in 40, with one milestone "Draft ready" in 20 days.
async function createProject(request: APIRequestContext, title: string): Promise<number> {
  const headers = await headersFor(request, manu.userName);
  const today = indiaToday();
  const response = await request.post("/api/items", {
    headers,
    data: { kind: "project", title, owner: await findMemberId(request, manu.memberName), goalId: "_adhoc", actType: "c_blog", start: addDays(today, 5), due: addDays(today, 40) },
  });
  expect(response.status(), await response.text()).toBe(201);
  const id = (await response.json()).id;
  const milestone = await request.post(`/api/items/${id}/milestones`, { headers, data: { name: "Draft ready", date: addDays(today, 20) } });
  expect(milestone.status(), await milestone.text()).toBeLessThan(300);
  return id;
}

// Reads a project from the server as Manu.
async function readProject(request: APIRequestContext, id: number): Promise<{ due: string; milestones: { id: number; name: string; date: string | null }[] }> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, manu.userName) })).json();
}

// Signs in as a seeded user, opens Projects in the given view and searches for the given text.
async function openProjects(page: Page, userName: string, view: string, search: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.projectsLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: view, exact: true }).click();
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// Drags a timeline marker sideways by the given number of pixels with the mouse.
async function dragSideways(page: Page, marker: ReturnType<Page["getByRole"]>, pixels: number) {
  const box = (await marker.boundingBox())!;
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + Math.sign(pixels) * 10, y, { steps: 3 });
  await page.mouse.move(x + pixels, y, { steps: 10 });
  await page.mouse.up();
}

// The milestone marker of "Draft ready" on a row.
function milestoneMarker(page: Page) {
  return page.getByRole("button", { name: /^Draft ready · .*\. Drag to move, click to edit\.$/ });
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

test.describe("Projects Timeline (F10)", () => {
  test("the Timeline shows the project's start, milestone and due markers", async ({ page, request }) => {
    const title = uniqueTitle("timeline row");
    await createProject(request, title);
    const today = indiaToday();
    await openProjects(page, manu.userName, "Timeline", title);

    const timeline = page.getByRole("region", { name: "Timeline" });
    await expect(timeline.getByText(title, { exact: true })).toBeVisible();
    await expect(timeline.getByRole("button", { name: `Start ${formatDay(addDays(today, 5))}. Drag to move.`, exact: true })).toBeVisible();
    await expect(timeline.getByRole("button", { name: `Draft ready · ${formatDay(addDays(today, 20))}. Drag to move, click to edit.`, exact: true })).toBeVisible();
    await expect(timeline.getByRole("button", { name: `Due ${formatDay(addDays(today, 40))}. Drag to move.`, exact: true })).toBeVisible();
  });

  test("dragging a milestone dot saves its new date and toasts it", async ({ page, request }) => {
    const title = uniqueTitle("drag milestone");
    const id = await createProject(request, title);
    const oldDate = addDays(indiaToday(), 20);
    await openProjects(page, manu.userName, "Timeline", title);

    await dragSideways(page, milestoneMarker(page), 80);

    await expect.poll(async () => (await readProject(request, id)).milestones[0].date).not.toBe(oldDate);
    const newDate = (await readProject(request, id)).milestones[0].date!;
    expect(newDate > oldDate).toBe(true);
    await expect(page.getByText(`Draft ready moved to ${formatDay(newDate)}`, { exact: true })).toBeVisible();
  });

  test("dragging a set due date asks for a reason and saves only after it is given", async ({ page, request }) => {
    const title = uniqueTitle("drag due");
    const id = await createProject(request, title);
    const oldDue = addDays(indiaToday(), 40);
    await openProjects(page, manu.userName, "Timeline", title);

    await dragSideways(page, page.getByRole("button", { name: `Due ${formatDay(oldDue)}. Drag to move.`, exact: true }), 80);
    const modal = page.getByRole("dialog", { name: /due date/ });
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Change date" }).click();
    await expect(modal).toBeVisible();
    expect((await readProject(request, id)).due).toBe(oldDue);

    await modal.getByLabel("Reason (required)").fill("e2e launch slipped");
    await modal.getByRole("button", { name: "Change date" }).click();
    await expect(modal).toBeHidden();
    await expect.poll(async () => (await readProject(request, id)).due).not.toBe(oldDue);
  });

  test("clicking an empty spot and adding a named milestone saves it", async ({ page, request }) => {
    const title = uniqueTitle("add milestone");
    const id = await createProject(request, title);
    await openProjects(page, manu.userName, "Timeline", title);

    const row = page.getByRole("button", { name: `+ Milestone · ${title}`, exact: true }).locator("..");
    const rowBox = (await row.boundingBox())!;
    await row.click({ position: { x: 15, y: rowBox.height / 2 } });
    const popover = page.getByRole("dialog", { name: `Add a milestone · ${title}`, exact: true });
    await expect(popover.getByLabel("Date")).not.toHaveValue("");
    await popover.getByLabel("Milestone name").fill("Design approved");
    await popover.getByRole("button", { name: "Add", exact: true }).click();

    await expect.poll(async () => (await readProject(request, id)).milestones.map((milestone) => milestone.name)).toContain("Design approved");
  });

  test("adding a milestone without a name says Name the milestone.", async ({ page, request }) => {
    const title = uniqueTitle("unnamed milestone");
    const id = await createProject(request, title);
    await openProjects(page, manu.userName, "Timeline", title);

    const row = page.getByRole("button", { name: `+ Milestone · ${title}`, exact: true }).locator("..");
    const rowBox = (await row.boundingBox())!;
    await row.click({ position: { x: 15, y: rowBox.height / 2 } });
    await page.getByRole("dialog", { name: `Add a milestone · ${title}`, exact: true }).getByRole("button", { name: "Add", exact: true }).click();

    await expect(page.getByText("Name the milestone.", { exact: true })).toBeVisible();
    expect((await readProject(request, id)).milestones).toHaveLength(1);
  });

  test("a member cannot drag a milestone on someone else's project", async ({ page, request }) => {
    const title = uniqueTitle("member drag");
    const id = await createProject(request, title);
    const oldDate = addDays(indiaToday(), 20);
    await openProjects(page, mira.userName, "Timeline", title);

    await dragSideways(page, milestoneMarker(page), 80);

    await expect(milestoneMarker(page)).toHaveAccessibleName(`Draft ready · ${formatDay(oldDate)}. Drag to move, click to edit.`);
    expect((await readProject(request, id)).milestones[0].date).toBe(oldDate);
  });

  test("the server refuses a member moving dates on someone else's project", async ({ request }) => {
    const id = await createProject(request, uniqueTitle("member api"));
    const headers = await headersFor(request, mira.userName);
    const milestoneId = (await readProject(request, id)).milestones[0].id;

    const milestone = await request.patch(`/api/items/${id}/milestones/${milestoneId}`, { headers, data: { date: addDays(indiaToday(), 25) } });
    const start = await request.patch(`/api/items/${id}`, { headers, data: { start: addDays(indiaToday(), 6) } });

    expect(milestone.status()).toBe(403);
    expect(start.status()).toBe(403);
    expect((await readProject(request, id)).milestones[0].date).toBe(addDays(indiaToday(), 20));
  });
});

test.describe("Projects Scorecard and stats (F10)", () => {
  test("the Scorecard counts a project under its owner and light, and the box lists it", async ({ page, request }) => {
    const title = uniqueTitle("scorecard");
    const id = await createProject(request, title);
    const checkin = await request.post("/api/checkins", { headers: await headersFor(request, manu.userName), data: { entries: [{ itemId: id, h: "risk", note: "e2e start" }] } });
    expect(checkin.status(), await checkin.text()).toBe(200);
    await openProjects(page, manu.userName, "Scorecard", title);

    const cell = page.getByRole("region", { name: "Scorecard" }).getByRole("button", { name: `${manu.memberName} · At risk`, exact: true });
    await expect(cell).toHaveText("1");
    await cell.click();

    await expect(page.getByRole("region", { name: `${manu.memberName} · At risk`, exact: true }).getByText(title, { exact: true })).toBeVisible();
  });

  test("the stats row has the seven legacy labels", async ({ page, request }) => {
    const title = uniqueTitle("stats");
    await createProject(request, title);
    await openProjects(page, manu.userName, "Timeline", title);

    const stats = page.getByRole("list", { name: "Project stats" });
    for (const label of ["Active projects", "On track", "At risk", "Blocked or late", "No check-in today", "Milestone passed", "Needs review"]) {
      await expect(stats.getByText(label, { exact: true })).toBeVisible();
    }
  });
});
