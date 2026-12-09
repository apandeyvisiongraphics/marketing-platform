import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-4: card and Kanban check-in (SPEC F7; brief docs/briefs/4-work-plan-and-projects.md, Decision 12 and the
 * lines citing legacy L:207, L:210 and L:211).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it):
 * - Group by "Status light" has the columns Blocked, Late, At risk, On track and "No status yet".
 * - Dropping on On track checks in at once: toast "<title>: checked in as On track" (boardCheckin L:2359-2364).
 * - Dropping on another light opens "Check in: <light>"; an empty comment gives "Add a comment for <light>."
 *   (ckdgo L:2366-2371).
 * - A routine gives "Routines are ticked in the Work plan checklist, not checked in." (L:2361).
 * - The card button "Post today's update" opens a box with a "Status light" segment and "Post update"; posting toasts
 *   "<title>: update posted" (L:4887-4897). Decision 12: the note is optional for On track.
 */

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

type LastCheck = { date: string; h: string; note: string; blocker: string } | null;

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

// Creates an Ad hoc item through the API, owned by the given user's own member, and returns its id.
async function createItem(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Reads an item's latest check-in from the server, or null when it has none.
async function readLastCheck(request: APIRequestContext, id: number): Promise<LastCheck> {
  const item = await (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
  return item.lastCheck;
}

// Checks an item in through the API, as its owner, so it starts in the given light's column. Lights other than
// On track need a note.
async function checkInAs(request: APIRequestContext, userName: string, id: number, h = "on") {
  const entry = { itemId: id, h, note: h === "on" ? "" : "e2e start" };
  const response = await request.post("/api/checkins", { headers: await headersFor(request, userName), data: { entries: [entry] } });
  expect(response.status(), await response.text()).toBe(200);
}

// Signs in as a seeded user, opens the Work plan Kanban grouped by Status light and searches for the given text.
async function openLightBoard(page: Page, userName: string, search: string) {
  await page.goto("/");
  await page.getByLabel("Dev user").selectOption({ label: userName });
  await page.getByRole("link", { name: "Work plan" }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "Kanban", exact: true }).click();
  await page.getByLabel("Group by").selectOption({ label: "Status light" });
  await page.getByLabel("Search", { exact: true }).fill(search);
}

// The drag handle of the card with the given title.
function handle(page: Page, title: string) {
  return page.getByRole("button", { name: `Move ${title}. Drag, or use the arrow keys.`, exact: true });
}

// A board column, found by its title.
function column(page: Page, name: string) {
  return page.getByRole("region", { name, exact: true });
}

// Moves a card one column to the left with the keyboard.
async function moveLeft(page: Page, title: string) {
  await handle(page, title).focus();
  await page.keyboard.press("ArrowLeft");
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

test.describe("Kanban check-in by Status light (F7)", () => {
  test("Status light grouping shows the five light columns", async ({ page, request }) => {
    const title = uniqueTitle("light columns");
    await createItem(request, manu, title);
    await openLightBoard(page, manu.userName, title);
    for (const name of ["Blocked", "Late", "At risk", "On track", "No status yet"]) await expect(column(page, name)).toBeVisible();
    await expect(column(page, "No status yet").getByText(title, { exact: true })).toBeVisible();
  });

  test("dropping on On track checks the item in at once", async ({ page, request }) => {
    const title = uniqueTitle("drop on track");
    const id = await createItem(request, manu, title);
    await openLightBoard(page, manu.userName, title);
    await moveLeft(page, title);
    await expect(page.getByText(`${title}: checked in as On track`)).toBeVisible();
    await expect.poll(async () => (await readLastCheck(request, id))?.h).toBe("on");
  });

  test("dropping on At risk asks for a comment before it checks in", async ({ page, request }) => {
    const title = uniqueTitle("drop at risk");
    const id = await createItem(request, manu, title);
    await checkInAs(request, manu.userName, id);
    await openLightBoard(page, manu.userName, title);
    await moveLeft(page, title);
    const dialog = page.getByRole("dialog", { name: "Check in: At risk" });
    await dialog.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(dialog.getByText("Add a comment for At risk.")).toBeVisible();
    await expect.poll(async () => (await readLastCheck(request, id))?.h).toBe("on");

    await dialog.getByRole("textbox").fill("Printer is late");
    await dialog.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect.poll(async () => (await readLastCheck(request, id))?.note).toBe("Printer is late");
    expect((await readLastCheck(request, id))?.h).toBe("risk");
  });

  test("a Blocked check-in from the drop dialog saves the note as the blocker", async ({ page, request }) => {
    const title = uniqueTitle("drop blocked");
    const id = await createItem(request, manu, title);
    await checkInAs(request, manu.userName, id, "late");
    await openLightBoard(page, manu.userName, title);
    await moveLeft(page, title);
    const dialog = page.getByRole("dialog", { name: "Check in: Blocked" });
    await dialog.getByRole("textbox").fill("Waiting on legal, Asha can clear it");
    await dialog.getByRole("button", { name: "Check in", exact: true }).click();
    await expect(page.getByText(`${title}: checked in as Blocked`)).toBeVisible();
    await expect.poll(async () => (await readLastCheck(request, id))?.h).toBe("blocked");
    expect((await readLastCheck(request, id))?.blocker).toBe("Waiting on legal, Asha can clear it");
  });

  test("Cancel in the drop dialog saves nothing", async ({ page, request }) => {
    const title = uniqueTitle("drop cancel");
    const id = await createItem(request, manu, title);
    await checkInAs(request, manu.userName, id);
    await openLightBoard(page, manu.userName, title);
    await moveLeft(page, title);
    const dialog = page.getByRole("dialog", { name: "Check in: At risk" });
    await dialog.getByRole("textbox").fill("Not sent");
    await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(dialog).toHaveCount(0);
    await expect(column(page, "On track").getByText(title, { exact: true })).toBeVisible();
    expect((await readLastCheck(request, id))?.h).toBe("on");
  });

  test("a routine dropped on a light column is not checked in", async ({ page, request }) => {
    const title = uniqueTitle("routine light");
    const id = await createItem(request, manu, title, { kind: "routine", cadence: "weekly" });
    await openLightBoard(page, manu.userName, title);
    await moveLeft(page, title);
    await expect(page.getByText("Routines are ticked in the Work plan checklist, not checked in.")).toBeVisible();
    expect(await readLastCheck(request, id)).toBeNull();
  });
});

test.describe("Card Post today's update (F7)", () => {
  test("posting On track with no note saves and the button reads Updated today", async ({ page, request }) => {
    const title = uniqueTitle("card post");
    const id = await createItem(request, mira, title);
    await openLightBoard(page, mira.userName, title);
    const card = column(page, "No status yet");
    await card.getByRole("button", { name: "Post today's update" }).click();
    await expect(card.getByRole("group", { name: "Status light" })).toBeVisible();
    await card.getByRole("button", { name: "Post update", exact: true }).click();

    await expect(page.getByText(`${title}: update posted`)).toBeVisible();
    await expect.poll(async () => (await readLastCheck(request, id))?.h).toBe("on");
    // The card has no role of its own; after the post it sits in On track, the only card the search leaves there.
    await expect(column(page, "On track").getByRole("button", { name: "Updated today" })).toBeVisible();
  });

  test("At risk with no note in the card box is refused and saves nothing", async ({ page, request }) => {
    const title = uniqueTitle("card risk empty");
    const id = await createItem(request, mira, title);
    await openLightBoard(page, mira.userName, title);
    const card = column(page, "No status yet");
    await card.getByRole("button", { name: "Post today's update" }).click();
    await card.getByRole("group", { name: "Status light" }).getByRole("button", { name: "At risk", exact: true }).click();
    await card.getByRole("button", { name: "Post update", exact: true }).click();
    await expect(page.getByText("Say what is wrong for At risk.")).toBeVisible();
    expect(await readLastCheck(request, id)).toBeNull();
  });

  test("a manager can post today's update on a member's item", async ({ page, request }) => {
    const title = uniqueTitle("card manager");
    const id = await createItem(request, mira, title);
    await openLightBoard(page, manu.userName, title);
    const card = column(page, "No status yet");
    await card.getByRole("button", { name: "Post today's update" }).click();
    await card.getByRole("button", { name: "Post update", exact: true }).click();
    await expect(page.getByText(`${title}: update posted`)).toBeVisible();
    await expect.poll(async () => (await readLastCheck(request, id))?.h).toBe("on");
  });

  test("a member sees no post button on someone else's item and the server refuses", async ({ page, request }) => {
    const title = uniqueTitle("card other");
    const id = await createItem(request, manu, title);
    await openLightBoard(page, mira.userName, title);
    await expect(column(page, "No status yet").getByText(title, { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Post today's update" })).toHaveCount(0);

    const response = await request.post("/api/checkins", { headers: await headersFor(request, mira.userName), data: { entries: [{ itemId: id, h: "on" }] } });
    expect(response.status()).toBe(403);
    expect(await readLastCheck(request, id)).toBeNull();
  });
});
