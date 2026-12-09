import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 4-6: bulk edit in the List views (SPEC F30; brief docs/briefs/4-work-plan-and-projects.md, decisions 8-10).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (listView and ACT.bulk, L:2609-2645; bulkDenied L:3689-3695):
 * - Ticking rows shows a bar "<n> selected", "Bulk edit…", "Mark done" (only with approve) and "Clear selection".
 * - "Bulk edit…" opens "Bulk edit <n items>". Every select starts at "No change" and the preview line reads
 *   "Nothing will change yet." until a field is picked, then "Will change: Priority → Urgent".
 * - "Apply to <n items>" with nothing picked toasts "Pick at least one change." and saves nothing.
 * - Apply saves every item and toasts "Updated <n items>". "Mark done" toasts "<n items> marked done".
 * - A due date on items that already have one is refused: "Due dates move by request, one card at a time."
 * - A member's selection with someone else's work is refused for the whole batch. Legacy says "Your selection
 *   includes other people's work. You can bulk edit your own work only."; our server answers with its owner rule.
 * Our platform: one server transaction for the batch (all or nothing), at most 500 ids, no Undo on the toast
 * (brief decision 4).
 */

// The screen labels these tests assume, read from the frontend agent's selection bar and modal.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  search: "Search",
  bulkEditButton: "Bulk edit…",
  markDoneButton: "Mark done",
  priorityField: "Priority",
  dueField: "Due",
};

// The refusal texts of the server (packages/shared ItemBulkUpdateSchema and apps/server/src/items.ts refusals).
const messages = {
  moveDue: "Due dates move by request, one card at a time.",
  ownerRule: "You can change your own work only. This belongs to Asha. Ask Priyanka or Amit.",
  tooMany: "ids: Bulk edit at most 500 items at a time.",
  noChange: "Pick at least one change.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };
const manu = { userName: "Manu Manager", memberName: "Manu" };

type DevUser = { userName: string; memberName: string };
type ItemSnapshot = { priority: string; status: string; due: string | null; doneAt: string | null };

// Makes a title part no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e bulk ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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
async function createTask(request: APIRequestContext, user: DevUser, title: string, fields: object = {}): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Reads the fields these tests check from one item, as the admin.
async function readItem(request: APIRequestContext, id: number): Promise<ItemSnapshot> {
  const item = await (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
  return { priority: item.priority, status: item.status, due: item.due, doneAt: item.doneAt };
}

// Signs in as a seeded user, opens the Work plan in List view and searches, so only this test's rows show.
async function openWorkPlanList(page: Page, userName: string, search: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// Ticks the List row with the given title.
async function tickRow(page: Page, title: string) {
  await page.getByRole("row").filter({ hasText: title }).getByRole("checkbox").check();
}

// Opens the bulk edit modal from the selection bar and returns it.
async function openBulkEdit(page: Page, count: number) {
  await page.getByRole("button", { name: labels.bulkEditButton, exact: true }).click();
  return page.getByRole("dialog", { name: `Bulk edit ${count} items` });
}

// The prefs of each user a test signs in as, put back afterwards. The page closes first, so a save still
// waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira]) {
    const headers = await headersFor(request, user.userName);
    savedPrefs.push({ headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs });
  }
});
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Bulk edit in the List view (F30)", () => {
  test("an admin sets two tasks to Urgent and the preview shows the change", async ({ page, request }) => {
    const shared = uniqueTitle("urgent");
    const ids = [await createTask(request, asha, `${shared} one`), await createTask(request, asha, `${shared} two`)];
    await openWorkPlanList(page, asha.userName, shared);
    await tickRow(page, `${shared} one`);
    await tickRow(page, `${shared} two`);
    await expect(page.getByText("2 selected")).toBeVisible();
    const modal = await openBulkEdit(page, 2);
    await expect(modal.getByText("Nothing will change yet.")).toBeVisible();
    await modal.getByLabel(labels.priorityField).selectOption({ label: "Urgent" });
    await expect(modal.getByText("Will change: Priority → Urgent")).toBeVisible();
    await modal.getByRole("button", { name: "Apply to 2 items" }).click();
    await expect(page.getByText("Updated 2 items")).toBeVisible();
    for (const id of ids) expect((await readItem(request, id)).priority).toBe("urgent");
  });

  test("Mark done closes the selected tasks", async ({ page, request }) => {
    const shared = uniqueTitle("done");
    const ids = [await createTask(request, asha, `${shared} one`), await createTask(request, asha, `${shared} two`)];
    await openWorkPlanList(page, asha.userName, shared);
    await tickRow(page, `${shared} one`);
    await tickRow(page, `${shared} two`);
    await page.getByRole("button", { name: labels.markDoneButton, exact: true }).click();
    await expect(page.getByText("2 items marked done")).toBeVisible();
    for (const id of ids) {
      const item = await readItem(request, id);
      expect(item.status).toBe("done");
      expect(item.doneAt).not.toBeNull();
    }
  });

  test("a due date on items that already have one is refused and nothing changes", async ({ page, request }) => {
    const shared = uniqueTitle("due");
    const withDue = await createTask(request, asha, `${shared} dated`, { due: "2030-01-10" });
    const withoutDue = await createTask(request, asha, `${shared} undated`);
    await openWorkPlanList(page, asha.userName, shared);
    await tickRow(page, `${shared} dated`);
    await tickRow(page, `${shared} undated`);
    const modal = await openBulkEdit(page, 2);
    await modal.getByLabel(labels.dueField, { exact: true }).fill("2030-02-20");
    await modal.getByRole("button", { name: "Apply to 2 items" }).click();
    await expect(page.getByText(messages.moveDue)).toBeVisible();
    expect((await readItem(request, withDue)).due).toBe("2030-01-10");
    expect((await readItem(request, withoutDue)).due).toBeNull();
  });

  test("a member's selection with someone else's task is refused and nothing is saved", async ({ page, request }) => {
    const shared = uniqueTitle("owner");
    const own = await createTask(request, mira, `${shared} mira`);
    const others = await createTask(request, asha, `${shared} asha`);
    await openWorkPlanList(page, mira.userName, shared);
    await tickRow(page, `${shared} mira`);
    await tickRow(page, `${shared} asha`);
    const modal = await openBulkEdit(page, 2);
    await modal.getByLabel(labels.priorityField).selectOption({ label: "Urgent" });
    await modal.getByRole("button", { name: "Apply to 2 items" }).click();
    await expect(page.getByText(messages.ownerRule)).toBeVisible();
    expect((await readItem(request, own)).priority).toBe("medium");
    expect((await readItem(request, others)).priority).toBe("medium");
  });

  test("Apply with no change asks to pick one", async ({ page, request }) => {
    const shared = uniqueTitle("nochange");
    const ids = [await createTask(request, asha, `${shared} one`), await createTask(request, asha, `${shared} two`)];
    await openWorkPlanList(page, asha.userName, shared);
    await tickRow(page, `${shared} one`);
    await tickRow(page, `${shared} two`);
    const modal = await openBulkEdit(page, 2);
    await modal.getByRole("button", { name: "Apply to 2 items" }).click();
    await expect(page.getByText(messages.noChange)).toBeVisible();
    for (const id of ids) expect((await readItem(request, id)).priority).toBe("medium");
  });
});

test.describe("POST /api/items/bulk", () => {
  test("refuses more than 500 ids", async ({ request }) => {
    const ids = Array.from({ length: 501 }, (_, index) => index + 1);
    const response = await request.post("/api/items/bulk", {
      headers: await headersFor(request, manu.userName),
      data: { ids, changes: { priority: "low" } },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe(messages.tooMany);
  });
});
