import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2e-2: guarded undo (SPEC F48, Q44; brief docs/briefs/2e-item-menu-and-undo.md, Decision 15).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it) and recorded by running the
 * legacy page in a browser with an in-memory data stand-in on 2026-12-08.
 *
 * Toast (line 4962): the message and an "Undo" button; it hides 10 s after it shows (measured 10.4 s).
 *
 * Status (moveField line 1565): toast "<title> · Status: In progress → Submitted for review"; Undo writes the old
 * status back with history "Status undone" and hides the toast.
 *
 * Content stage (setf line 1825): legacy calls it "Status" too: toast "<title> · Status: Approved → In progress",
 * history "Status undone". Ours names it "Content stage" (brief Decision 15).
 *
 * Review queue Approve (ACT.rvok line 2962): toast "Approved <title>"; Undo sets status review with history
 * "Approval undone" but leaves approvedAt, approvedBy and doneAt set (a bug). Ours clears them (brief Decision 15).
 *
 * Archive (ACT.archive line 1789): toast "Archived <title>" / "Restored <title>"; Undo flips it back with history
 * "Archive undone".
 *
 * Delete (trashRec line 1371, restoreTrash line 1382): toast "Moved to trash: <title>"; Undo restores the item and
 * shows "Restored <title>" with no Undo. Legacy writes no history; ours writes "Restored from trash" (Decision 7).
 *
 * Someone else changed the item before Undo: legacy writes the old value over their change anyway (a status changed
 * by someone else to "waiting" went back to "doing"). Ours refuses with 409 and the toast shows
 * "This was changed by someone else after your change, so it cannot be undone." (Q44).
 *
 * Not tested yet:
 * - The 10-second toast length, undo of removed sub-tasks, milestones and attachments (2c/2d tests cover them),
 *   and that Duplicate, Turn into, DEMO and field edits offer no Undo.
 *
 * Test data: every item gets a unique title.
 */

// The screen labels these tests use. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  workPlanLink: "Work plan",
  reviewQueueLink: "Review queue",
  drawer: "Edit",
  statusGroup: "Status",
  contentStageGroup: "Content stage",
  contentSection: /^Content/,
  moreActions: "More actions",
  archive: "Archive",
  restoreFromArchive: "Restore from archive",
  delete: "Delete (30-day trash)",
  deleteDialog: "Delete this?",
  deleteButton: "Delete",
  approveButton: "Approve & close",
  openButton: "Open",
  recentlyReviewed: "Reviewed in the last 14 days",
  undoButton: "Undo",
};

// The server's refusal when the item changed between the change and its Undo.
const changedBySomeoneElse = "This was changed by someone else after your change, so it cannot be undone.";

// The dev users and the first names their team members have in the seed. Manu is ops: he may approve and delete.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredItem = {
  id: number; title: string; status: string; cstage: string | null; archived: boolean;
  approvedAt: string | null; approvedBy: number | null; doneAt: string | null; history: { t: string }[];
};

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Opens the Work plan and switches it to the List view, as a user would; the Work plan opens on Kanban (legacy L:2670).
async function openWorkPlanList(page: Page) {
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "List", exact: true }).click();
}

// Asha's view choices, put back after each test, because opening the List saves wpView. The page closes first, so a
// save still waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown } | null = null;
test.beforeEach(async ({ request }) => {
  const headers = await headersFor(request, asha.userName);
  savedPrefs = { headers, prefs: (await (await request.get("/api/me/prefs", { headers })).json()).prefs };
});
test.afterEach(async ({ page, request }) => {
  await page.close();
  await request.put("/api/me/prefs", { headers: savedPrefs!.headers, data: { prefs: savedPrefs!.prefs } });
});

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
  expect(response.status()).toBe(201);
  return (await response.json()) as StoredItem;
}

// Changes an item through the API as the given user and returns the answer, so a test can check it.
async function patchItemAs(request: APIRequestContext, userName: string, id: number, changes: object) {
  return request.patch(`/api/items/${id}`, { headers: await headersFor(request, userName), data: changes });
}

// Creates one of Mira's tasks and submits it for review as Mira, so it waits in the Review queue.
async function createTaskWaitingForReview(request: APIRequestContext, title: string) {
  const item = await createItem(request, mira, title);
  const response = await request.post(`/api/items/${item.id}/submit-review`, { headers: await headersFor(request, mira.userName), data: { ask: "" } });
  expect(response.status()).toBe(200);
  return item;
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// The history lines of one item, newest first, as the server stored them.
async function readHistory(request: APIRequestContext, id: number) {
  return (await readItem(request, id)).history.map((line) => line.t);
}

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// Clicks a button and waits until the server answered the request it sends; returns the answer.
async function clickAndWaitForAnswer(page: Page, button: ReturnType<Page["getByRole"]>, method: string, addressPart: string) {
  const answer = page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart));
  await button.click();
  return answer;
}

// Clicks Undo in the toast showing the given text and returns the server's answer to the undo request.
async function clickUndo(page: Page, toastText: string, method: string, addressPart: string) {
  return clickAndWaitForAnswer(page, toast(page, toastText).getByRole("button", { name: labels.undoButton }), method, addressPart);
}

// Clicks a drawer Status button and waits until the server saved it.
async function clickStatus(page: Page, id: number, status: string) {
  const button = drawer(page).getByRole("group", { name: labels.statusGroup, exact: true }).getByRole("button", { name: status, exact: true });
  expect((await clickAndWaitForAnswer(page, button, "PATCH", `/api/items/${id}`)).status()).toBe(200);
}

// Opens the drawer's ⋯ menu, picks an entry and waits until the server answered the request it sends.
async function chooseFromMenu(page: Page, entry: string, method: string, addressPart: string) {
  await drawer(page).getByRole("button", { name: labels.moreActions }).click();
  const answer = await clickAndWaitForAnswer(page, page.getByRole("menu").getByRole("menuitem", { name: entry, exact: true }), method, addressPart);
  expect(answer.status()).toBe(200);
}

// Opens the Review queue page from the main menu.
async function openReviewQueue(page: Page) {
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: new RegExp(`^${labels.reviewQueueLink}`) }).click();
}

// Approves a waiting item from its Review queue card and waits until the server saved it.
async function approveFromQueue(page: Page, item: StoredItem) {
  const button = page.getByRole("article", { name: item.title }).getByRole("button", { name: labels.approveButton });
  expect((await clickAndWaitForAnswer(page, button, "POST", `/api/items/${item.id}/approve`)).status()).toBe(200);
}

test.describe("Undo a Status change (F48)", () => {
  test("Undo puts the old status back and writes Status undone", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo status"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await clickStatus(page, item.id, "In progress");
    const message = `${item.title} · Status: Assigned → In progress`;

    expect((await clickUndo(page, message, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    await expect(toast(page, message)).toHaveCount(0);
    expect((await readItem(request, item.id)).status).toBe("todo");
    expect((await readHistory(request, item.id))[0]).toBe("Status undone");
  });

  test("Undo is refused when someone else changed the item in between, and nothing changes", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo status conflict"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await clickStatus(page, item.id, "In progress");
    const changedTitle = `${item.title} renamed by Manu`;
    expect((await patchItemAs(request, manu.userName, item.id, { title: changedTitle })).status()).toBe(200);

    const answer = await clickUndo(page, `${item.title} · Status: Assigned → In progress`, "PATCH", `/api/items/${item.id}`);

    expect(answer.status()).toBe(409);
    await expect(toast(page, changedBySomeoneElse)).toBeVisible();
    expect(await readItem(request, item.id)).toMatchObject({ status: "doing", title: changedTitle });
    expect(await readHistory(request, item.id)).not.toContain("Status undone");
  });
});

test.describe("Undo a Content stage change (F48)", () => {
  test("Undo puts the old content stage back and writes Content stage undone", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo content stage"), { contentType: "blog" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    const stages = drawer(page).getByRole("region", { name: labels.contentSection }).getByRole("group", { name: labels.contentStageGroup });
    await clickAndWaitForAnswer(page, stages.getByRole("button", { name: "In progress" }), "PATCH", `/api/items/${item.id}`);
    const message = `${item.title} · Content stage: Planned → In progress`;

    expect((await clickUndo(page, message, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    expect((await readItem(request, item.id)).cstage).toBeNull();
    expect((await readHistory(request, item.id))[0]).toBe("Content stage undone");
  });
});

test.describe("Undo an approval on the Review queue (F48)", () => {
  test("Undo sends the work back to review and clears approvedAt, approvedBy and doneAt", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("undo approve"));
    await signInAs(page, manu.userName);
    await openReviewQueue(page);
    await approveFromQueue(page, item);

    expect((await clickUndo(page, `Approved ${item.title}`, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    expect(await readItem(request, item.id)).toMatchObject({ status: "review", approvedAt: null, approvedBy: null, doneAt: null });
    expect((await readHistory(request, item.id))[0]).toBe("Approval undone");
    await expect(page.getByRole("article", { name: item.title })).toBeVisible();
  });

  test("Undo of an approval is refused when someone else changed the item in between", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("undo approve conflict"));
    await signInAs(page, manu.userName);
    await openReviewQueue(page);
    await approveFromQueue(page, item);
    expect((await patchItemAs(request, asha.userName, item.id, { priority: "high" })).status()).toBe(200);

    const answer = await clickUndo(page, `Approved ${item.title}`, "PATCH", `/api/items/${item.id}`);

    expect(answer.status()).toBe(409);
    await expect(toast(page, changedBySomeoneElse)).toBeVisible();
    const stored = await readItem(request, item.id);
    expect(stored.status).toBe("done");
    expect(stored.approvedAt).not.toBeNull();
  });
});

test.describe("Undo on the Review queue page keeps the queue right (F48)", () => {
  test("after Undo of an approval the item leaves Reviewed in the last 14 days and is waiting again", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("undo approve recent"));
    await signInAs(page, manu.userName);
    await openReviewQueue(page);
    await approveFromQueue(page, item);
    const recentlyReviewed = page.getByRole("region", { name: labels.recentlyReviewed });
    await expect(recentlyReviewed).toContainText(item.title);

    expect((await clickUndo(page, `Approved ${item.title}`, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    await expect(recentlyReviewed).not.toContainText(item.title);
    await expect(page.getByRole("article", { name: item.title })).toBeVisible();
  });

  test("after Undo of a Delete made from the Review queue drawer the item is waiting again", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("undo delete queue"));
    await signInAs(page, manu.userName);
    await openReviewQueue(page);
    await page.getByRole("article", { name: item.title }).getByRole("button", { name: labels.openButton }).click();
    await drawer(page).getByRole("button", { name: labels.moreActions }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: labels.delete }).click();
    const deleteButton = page.getByRole("dialog", { name: labels.deleteDialog }).getByRole("button", { name: labels.deleteButton, exact: true });
    expect((await clickAndWaitForAnswer(page, deleteButton, "DELETE", `/api/items/${item.id}`)).status()).toBe(200);
    await expect(page.getByRole("article", { name: item.title })).toHaveCount(0);

    expect((await clickUndo(page, `Moved to trash: ${item.title}`, "POST", `/api/trash/items/${item.id}/restore`)).status()).toBe(200);

    await expect(page.getByRole("article", { name: item.title })).toBeVisible();
  });
});

test.describe("Undo Archive and Restore from archive (F48)", () => {
  test("Undo of Archive brings the item back and writes Archive undone", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo archive"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await chooseFromMenu(page, labels.archive, "PATCH", `/api/items/${item.id}`);

    expect((await clickUndo(page, `Archived ${item.title}`, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    expect((await readItem(request, item.id)).archived).toBe(false);
    expect((await readHistory(request, item.id))[0]).toBe("Archive undone");
  });

  test("Undo of Restore from archive archives the item again", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo restore archive"));
    expect((await patchItemAs(request, asha.userName, item.id, { archived: true })).status()).toBe(200);
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await chooseFromMenu(page, labels.restoreFromArchive, "PATCH", `/api/items/${item.id}`);

    expect((await clickUndo(page, `Restored ${item.title}`, "PATCH", `/api/items/${item.id}`)).status()).toBe(200);

    expect((await readItem(request, item.id)).archived).toBe(true);
    expect((await readHistory(request, item.id))[0]).toBe("Archive undone");
  });
});

test.describe("Undo Delete (F48)", () => {
  test("Undo takes the item out of the trash, toasts Restored without Undo, and it is back in the list", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo delete"));
    await signInAs(page, asha.userName);
    await openWorkPlanList(page);
    await page.getByRole("row").filter({ hasText: item.title }).click();
    await drawer(page).getByRole("button", { name: labels.moreActions }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: labels.delete }).click();
    const deleteButton = page.getByRole("dialog", { name: labels.deleteDialog }).getByRole("button", { name: labels.deleteButton, exact: true });
    expect((await clickAndWaitForAnswer(page, deleteButton, "DELETE", `/api/items/${item.id}`)).status()).toBe(200);

    expect((await clickUndo(page, `Moved to trash: ${item.title}`, "POST", `/api/trash/items/${item.id}/restore`)).status()).toBe(200);

    await expect(toast(page, `Restored ${item.title}`)).toBeVisible();
    await expect(toast(page, `Restored ${item.title}`).getByRole("button", { name: labels.undoButton })).toHaveCount(0);
    await expect(page.getByRole("row").filter({ hasText: item.title })).toBeVisible();
    expect((await readHistory(request, item.id))[0]).toBe("Restored from trash");
  });
});

test.describe("The server guards every undo (F48, Q44)", () => {
  test("a PATCH with an old expectedUpdatedAt is refused with 409 and changes nothing", async ({ request }) => {
    const item = await createItem(request, asha, uniqueTitle("undo api conflict"));
    const changed = await (await patchItemAs(request, asha.userName, item.id, { status: "doing" })).json();
    expect((await patchItemAs(request, manu.userName, item.id, { priority: "high" })).status()).toBe(200);

    const response = await patchItemAs(request, asha.userName, item.id, { status: "todo", expectedUpdatedAt: changed.updatedAt });

    expect(response.status()).toBe(409);
    expect(await response.json()).toEqual({ error: changedBySomeoneElse });
    expect((await readItem(request, item.id)).status).toBe("doing");
  });
});
