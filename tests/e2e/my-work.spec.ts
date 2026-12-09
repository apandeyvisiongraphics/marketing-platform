import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-7: My work, its menu badge and the weekly sheet (SPEC F24; brief docs/briefs/4-work-plan-and-projects.md
 * sections 3.6 and 3.7, decisions 11 and 13).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (VIEWR['my-work'] L:2193-2219, ACT.sheet L:3376-3395):
 * - Title "My work", "<name>'s work" or "Everyone's work"; "Show" select Me / Everyone / members (pref mwScope).
 * - Open non-routine work of the person in Overdue (always shown, empty text "Nothing overdue."), Due today,
 *   Next 7 days, Later and No due date.
 * - Each row has "✓ Done" (approver, closes the work) or "↑ Submit" (sends it to review).
 * - The menu badge counts my open non-routine work.
 * - "Weekly sheet" saves weekly-sheet-<name>-<monday>.html titled "Weekly sheet · <name> · <Monday>".
 * Our platform: the sheet is built on the server (Q43), so it is also checked through the API.
 */

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

type DevUser = { userName: string; memberName: string };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e mywork ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Gives today's date in India (the app's day), moved by the given number of days, as YYYY-MM-DD.
function indiaDay(offsetDays = 0) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
}

// Gives the Monday of this India week, the week the sheet shows by default.
function thisMonday() {
  const weekday = new Date(`${indiaDay()}T00:00:00Z`).getUTCDay();
  return indiaDay(-((weekday + 6) % 7));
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

// Creates an Ad hoc one-off task owned by the given user's own member, as the admin (so a past due date is allowed),
// and returns its id.
async function createTask(request: APIRequestContext, owner: DevUser, title: string, fields: object = {}): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, asha.userName),
    data: { kind: "task", title, owner: await findMemberId(request, owner.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Reads one item's status and close time, as the admin.
async function readItem(request: APIRequestContext, id: number): Promise<{ status: string; doneAt: string | null }> {
  const item = await (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
  return { status: item.status, doneAt: item.doneAt };
}

// Signs in as a seeded user and opens My work from the menu.
async function openMyWork(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel("Dev user").selectOption({ label: userName });
  await page.getByRole("link", { name: /^My work/ }).click();
  await expect(page.getByRole("heading", { name: "My work", exact: true })).toBeVisible();
}

// Reads the number on the My work menu badge from the menu link's text ("My work 12"); an empty badge is 0.
async function readBadge(page: Page): Promise<number> {
  const text = (await page.getByRole("link", { name: /^My work/ }).textContent()) ?? "";
  return Number(text.replace("My work", "").trim() || "0");
}

// The prefs of each user a test signs in as, put back afterwards. The page closes first, so a save still
// waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira, manu]) {
    const headers = await headersFor(request, user.userName);
    const prefs = (await (await request.get("/api/me/prefs", { headers })).json()).prefs;
    savedPrefs.push({ headers, prefs });
    await request.put("/api/me/prefs", { headers, data: { prefs: { ...prefs, mwScope: "me" } } });
  }
});
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("My work page (F24)", () => {
  test("Mira's overdue task and task due today show in Overdue and Due today", async ({ page, request }) => {
    const overdueTitle = uniqueTitle("overdue");
    const todayTitle = uniqueTitle("today");
    await createTask(request, mira, overdueTitle, { due: indiaDay(-3) });
    await createTask(request, mira, todayTitle, { due: indiaDay() });
    await openMyWork(page, mira.userName);
    await expect(page.getByRole("region", { name: "Overdue" }).getByText(overdueTitle)).toBeVisible();
    await expect(page.getByRole("region", { name: "Due today" }).getByText(todayTitle)).toBeVisible();
  });

  test("Overdue says Nothing overdue when the person has no overdue work", async ({ page }) => {
    // The shared local database always holds overdue work for the seeded users, so the item list is
    // answered with no items to see the empty Overdue group.
    await page.route(/\/api\/items\?/, (route) => route.fulfill({ json: [] }));
    await openMyWork(page, mira.userName);
    await expect(page.getByRole("region", { name: "Overdue" }).getByText("Nothing overdue.")).toBeVisible();
  });

  test("Submit as Mira sends her task to review", async ({ page, request }) => {
    const title = uniqueTitle("submit");
    const id = await createTask(request, mira, title, { due: indiaDay() });
    await openMyWork(page, mira.userName);
    await page.getByRole("button", { name: `Submit for review: ${title}` }).click();
    await expect.poll(async () => (await readItem(request, id)).status).toBe("review");
  });

  test("Done as Asha closes her task and sets doneAt", async ({ page, request }) => {
    const title = uniqueTitle("done");
    const id = await createTask(request, asha, title, { due: indiaDay() });
    await openMyWork(page, asha.userName);
    await page.getByRole("button", { name: `Approve and close: ${title}` }).click();
    await expect.poll(async () => (await readItem(request, id)).status).toBe("done");
    expect((await readItem(request, id)).doneAt).not.toBeNull();
  });

  test("Show set to Everyone shows Everyone's work", async ({ page }) => {
    await openMyWork(page, manu.userName);
    await page.getByLabel("Show", { exact: true }).selectOption({ label: "Everyone" });
    await expect(page.getByRole("heading", { name: "Everyone's work" })).toBeVisible();
  });

  test("the menu badge goes up by one when Mira gets a new open task", async ({ page, request }) => {
    // One task first, so the badge is never empty and "before" is read only after the menu has loaded.
    await createTask(request, mira, uniqueTitle("badge first"));
    await openMyWork(page, mira.userName);
    await expect.poll(() => readBadge(page), { timeout: 20_000 }).toBeGreaterThan(0);
    const before = await readBadge(page);
    await createTask(request, mira, uniqueTitle("badge"));
    await openMyWork(page, mira.userName);
    await expect.poll(() => readBadge(page), { timeout: 20_000 }).toBe(before + 1);
  });
});

test.describe("Weekly sheet (F24)", () => {
  test("the API sends the sheet as an attachment with nosniff", async ({ request }) => {
    const miraId = await findMemberId(request, mira.memberName);
    const response = await request.get(`/api/members/${miraId}/weekly-sheet.html`, { headers: await headersFor(request, manu.userName) });
    expect(response.status()).toBe(200);
    expect(response.headers()["content-disposition"]).toContain("attachment");
    expect(response.headers()["content-disposition"]).toContain(`weekly-sheet-mira-${thisMonday()}.html`);
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
  });

  test("the sheet has the title, the section names and an escaped script title", async ({ request }) => {
    const title = `<script>alert(1)</script> ${uniqueTitle("sheet")}`;
    await createTask(request, mira, title, { due: indiaDay(-2) });
    const miraId = await findMemberId(request, mira.memberName);
    const body = await (await request.get(`/api/members/${miraId}/weekly-sheet.html`, { headers: await headersFor(request, mira.userName) })).text();
    expect(body).toContain("Weekly sheet · Mira");
    for (const section of ["Needs attention", "Open work by goal", "Routines this period", "Done in the last 7 days", "Check-in notes this week", "Discussion notes", "Agreed next steps"]) {
      expect(body).toContain(`<h2>${section}</h2>`);
    }
    expect(body).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(body).not.toContain("<script>alert(1)");
  });

  test("a week that is not a Monday gives 400", async ({ request }) => {
    const miraId = await findMemberId(request, mira.memberName);
    const response = await request.get(`/api/members/${miraId}/weekly-sheet.html?week=not-a-day`, { headers: await headersFor(request, mira.userName) });
    expect(response.status()).toBe(400);
  });

  test("an unknown member gives 404", async ({ request }) => {
    const response = await request.get("/api/members/999999/weekly-sheet.html", { headers: await headersFor(request, mira.userName) });
    expect(response.status()).toBe(404);
  });

  test("clicking Weekly sheet downloads the file", async ({ page }) => {
    await openMyWork(page, mira.userName);
    const downloadStarted = page.waitForEvent("download");
    await page.getByRole("link", { name: "Weekly sheet" }).click();
    expect((await downloadStarted).suggestedFilename()).toBe(`weekly-sheet-mira-${thisMonday()}.html`);
  });
});
