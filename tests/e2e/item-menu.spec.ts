import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2e-1: the item drawer's ⋯ menu (SPEC F28; brief docs/briefs/2e-item-menu-and-undo.md, Decisions 1-14).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it) and recorded by running the
 * legacy page in a browser with an in-memory data stand-in on 2026-12-08.
 *
 * Menu (ACT.dmore line 1777, admin DEMO entry line 3799)
 * - Admin on a one-off task: Duplicate, Turn into a project, Copy link, Archive, separator, Delete (30-day trash),
 *   separator, Mark as DEMO / placeholder. A project shows "Turn into a one-off task"; a routine has no Turn into.
 *   A member sees the same entries without the DEMO separator and entry.
 *
 * Duplicate (ACT.dup line 1790)
 * - The copy is titled "<title> (copy)", status todo, no health, sub-tasks and milestones not done, links and
 *   dependsOn copied, history only "Duplicated from <title>". The copy's drawer opens; no toast.
 *   Legacy kept approvedAt, doneAt, cstage and publishedUrl on the copy; our copy resets them (brief Decision 8).
 *
 * Turn into (ACT.tokind line 1795): only kind changes. History "Changed to Project" / "Changed to One-off task". No toast.
 *
 * Archive (ACT.archive line 1787): history "Archived" / "Restored from archive", toast "Archived <title>" /
 * "Restored <title>" with Undo, the drawer stays open. Undo itself is tested in undo.spec.ts (2e-2).
 * A member: "Only Priyanka or Amit can archive work." (line 3670) and nothing changes.
 *
 * Delete (ACT.del line 1788, trashRec line 1371)
 * - Confirm "Delete this?" with "It goes to the trash for 30 days. You can restore it from Settings → Data & backups.",
 *   "Cancel" and "Delete". Our text drops the Settings sentence (brief Decision 6). Cancel keeps the item.
 * - Delete closes the drawer, toasts "Moved to trash: <title>" and puts a trash record (type items, title, by).
 *   Restore toasts "Restored <title>". Legacy writes no history; ours writes "Moved to trash" / "Restored from
 *   trash" (brief Decision 7). A member: "Only Priyanka or Amit can delete work." (line 3685).
 *
 * DEMO (ACT.demotog line 3804): admin only; history "Marked as DEMO / placeholder" / "DEMO label removed".
 * The menu then reads "Mark as real data (remove DEMO label)". Legacy shows the "DEMO" tag on cards (extraTags
 * line 3770); ours shows it in the Work plan row and the drawer header (brief Decision 11).
 *
 * Not tested yet:
 * - Copy link, Duplicate copying files and helpers, the purge job (server tests cover it), and restoring after
 *   30 days. Undo of these actions is slice 2e-2.
 *
 * Test data: every item gets a unique title. Items moved to the trash stay there until the purge job.
 */

// The screen labels these tests use. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  drawer: "Edit",
  title: "Title",
  moreActions: "More actions",
  closeButton: "Close",
  duplicate: "Duplicate",
  turnIntoProject: "Turn into a project",
  turnIntoTask: "Turn into a one-off task",
  copyLink: "Copy link",
  archive: "Archive",
  restoreFromArchive: "Restore from archive",
  delete: "Delete (30-day trash)",
  markDemo: "Mark as DEMO / placeholder",
  markReal: "Mark as real data (remove DEMO label)",
  deleteDialog: "Delete this?",
  cancelButton: "Cancel",
  deleteButton: "Delete",
  undoButton: "Undo",
  demoTag: "DEMO",
};

// The texts these tests expect (toasts, refusals, confirm text and history lines).
const messages = {
  deleteConfirm: "It goes to the trash for 30 days.",
  archiveRefused: "Only Priyanka or Amit can archive work.",
  deleteRefused: "Only Priyanka or Amit can delete work.",
  demoRefused: "Only Amit can change DEMO labels.",
  routineRefused: "kind: Only a one-off task and a project can be turned into each other.",
};

// The dev users and the first names their team members have in the seed. Manu is ops: he may delete, not label DEMO.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredItem = {
  id: number; kind: string; title: string; status: string; health: string | null; archived: boolean; demo: boolean;
  approvedAt: string | null; approvedBy: number | null; doneAt: string | null; cstage: string | null;
  publishedUrl: string | null; publishedOn: string | null; dependsOn: number[];
  subtasks: { id: number; text: string; done: boolean }[]; milestones: { id: number; name: string; done: boolean }[];
  attachments: { label: string | null }[]; history: { t: string }[];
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

// Creates an Ad hoc item through the API, owned by the given user's own member, with any extra fields (kind, cadence).
async function createItem(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as StoredItem;
}

// Changes an item through the API as Asha (an admin) and checks the server accepted it.
async function updateItem(request: APIRequestContext, id: number, changes: object) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status()).toBe(200);
}

// Sends a request as Asha to one of the item's routes and checks the server accepted it.
async function postAsAsha(request: APIRequestContext, address: string, data: object = {}) {
  const response = await request.post(address, { headers: await headersFor(request, asha.userName), data });
  expect(response.status()).toBeLessThan(300);
  return response;
}

// Changes a sub-task or milestone through the API as Asha and checks the server accepted it.
async function patchAsAsha(request: APIRequestContext, address: string, data: object) {
  const response = await request.patch(address, { headers: await headersFor(request, asha.userName), data });
  expect(response.status()).toBe(200);
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// The history lines of one item, newest first, as the server stored them.
async function readHistory(request: APIRequestContext, id: number) {
  return (await readItem(request, id)).history.map((line) => line.t);
}

// Lists the trash as Asha.
async function readTrash(request: APIRequestContext): Promise<{ type: string; id: number; title: string; by: number }[]> {
  return (await request.get("/api/trash", { headers: await headersFor(request, asha.userName) })).json();
}

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// Opens the drawer's ⋯ menu and returns it.
async function openMenu(page: Page) {
  await drawer(page).getByRole("button", { name: labels.moreActions }).click();
  return page.getByRole("menu");
}

// Opens the ⋯ menu and picks one of its entries.
async function chooseFromMenu(page: Page, entry: string) {
  await (await openMenu(page)).getByRole("menuitem", { name: entry, exact: true }).click();
}

// Picks a menu entry and waits until the server accepted the request it sends.
async function chooseAndWaitForSave(page: Page, entry: string, method: string, addressPart: string) {
  const saved = page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart));
  await chooseFromMenu(page, entry);
  expect((await saved).status()).toBeLessThan(300);
}

// The Work plan list row of the item with the given title.
function workPlanRow(page: Page, title: string) {
  return page.getByRole("row").filter({ hasText: title });
}

test.describe("The ⋯ menu entries (F28)", () => {
  test("an admin sees every entry for a one-off task, in the legacy order", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("admin task menu"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const menu = await openMenu(page);

    await expect(menu.getByRole("menuitem")).toHaveText([
      labels.duplicate, labels.turnIntoProject, labels.copyLink, labels.archive, labels.delete, labels.markDemo,
    ]);
    await expect(menu.getByRole("separator")).toHaveCount(2);
  });

  test("a project offers Turn into a one-off task", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("admin project menu"), { kind: "project" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const menu = await openMenu(page);

    await expect(menu.getByRole("menuitem")).toHaveText([
      labels.duplicate, labels.turnIntoTask, labels.copyLink, labels.archive, labels.delete, labels.markDemo,
    ]);
  });

  test("a routine has no Turn into entry", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("admin routine menu"), { kind: "routine", cadence: "weekly" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const menu = await openMenu(page);

    await expect(menu.getByRole("menuitem")).toHaveText([labels.duplicate, labels.copyLink, labels.archive, labels.delete, labels.markDemo]);
  });

  test("a member sees every entry except the DEMO label", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("member task menu"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    const menu = await openMenu(page);

    await expect(menu.getByRole("menuitem")).toHaveText([labels.duplicate, labels.turnIntoProject, labels.copyLink, labels.archive, labels.delete]);
    await expect(menu.getByRole("separator")).toHaveCount(1);
  });
});

test.describe("Duplicate (F28)", () => {
  test("Duplicate opens the copy, titled (copy), with no toast", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("duplicate opens"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const answer = page.waitForResponse((response) => response.url().endsWith(`/api/items/${item.id}/duplicate`));
    await chooseFromMenu(page, labels.duplicate);
    const copy: StoredItem = await (await answer).json();

    await expect(drawer(page).getByRole("textbox", { name: labels.title, exact: true })).toHaveValue(`${item.title} (copy)`);
    await expect(page.getByRole("status").filter({ hasText: item.title })).toHaveCount(0);
    expect(await readHistory(request, copy.id)).toEqual([`Duplicated from ${item.title}`]);
  });

  test("the copy is a fresh to-do: done, approval and publishing are reset, parts are copied not done", async ({ request }) => {
    const waitedOn = await createItem(request, asha, uniqueTitle("duplicate waited on"));
    const item = await createItem(request, asha, uniqueTitle("duplicate resets"), { kind: "project", contentType: "blog" });
    await postAsAsha(request, `/api/items/${item.id}/subtasks`, { texts: ["Sub one"] });
    await postAsAsha(request, `/api/items/${item.id}/milestones`, { name: "Go-live", date: "2027-05-01" });
    await postAsAsha(request, `/api/items/${item.id}/links`, { url: "https://example.com/brief", label: "Brief" });
    const stored = await readItem(request, item.id);
    await patchAsAsha(request, `/api/items/${item.id}/subtasks/${stored.subtasks[0].id}`, { done: true });
    await patchAsAsha(request, `/api/items/${item.id}/milestones/${stored.milestones[0].id}`, { done: true });
    await updateItem(request, item.id, { dependsOn: [waitedOn.id], publishedUrl: "https://example.com/post", cstage: "published" });
    await updateItem(request, item.id, { status: "done" });

    const copy: StoredItem = await (await postAsAsha(request, `/api/items/${item.id}/duplicate`)).json();

    expect(copy).toMatchObject({
      title: `${item.title} (copy)`, kind: "project", status: "todo", health: null, approvedAt: null, approvedBy: null, doneAt: null,
      cstage: "planned", publishedUrl: null, publishedOn: null, dependsOn: [waitedOn.id],
      subtasks: [{ text: "Sub one", done: false }], milestones: [{ name: "Go-live", done: false }], attachments: [{ label: "Brief" }],
    });
  });
});

test.describe("Turn into (F28)", () => {
  test("Turn into a project changes only the kind and writes Changed to Project", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("turn into project"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseAndWaitForSave(page, labels.turnIntoProject, "PATCH", `/api/items/${item.id}`);

    expect(await readItem(request, item.id)).toMatchObject({ kind: "project", title: item.title });
    expect(await readHistory(request, item.id)).toContain("Changed to Project");
    await expect((await openMenu(page)).getByRole("menuitem", { name: labels.turnIntoTask })).toBeVisible();
  });

  test("Turn into a one-off task turns a project back and writes Changed to One-off task", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("turn into task"), { kind: "project" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseAndWaitForSave(page, labels.turnIntoTask, "PATCH", `/api/items/${item.id}`);

    expect((await readItem(request, item.id)).kind).toBe("task");
    expect(await readHistory(request, item.id)).toContain("Changed to One-off task");
  });

  test("the server refuses turning a routine into a one-off task", async ({ request }) => {
    const item = await createItem(request, asha, uniqueTitle("turn routine"), { kind: "routine", cadence: "weekly" });

    const response = await request.patch(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName), data: { kind: "task" } });

    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe(messages.routineRefused);
    expect((await readItem(request, item.id)).kind).toBe("routine");
  });
});

test.describe("Archive (F28)", () => {
  test("Archive keeps the drawer open, marks it Archived and toasts with Undo", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("archive"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseAndWaitForSave(page, labels.archive, "PATCH", `/api/items/${item.id}`);

    await expect(toast(page, `Archived ${item.title}`)).toBeVisible();
    await expect(toast(page, `Archived ${item.title}`).getByRole("button", { name: labels.undoButton })).toBeVisible();
    await expect(drawer(page).getByText("One-off task · Archived", { exact: true })).toBeVisible();
    expect(await readItem(request, item.id)).toMatchObject({ archived: true });
    expect(await readHistory(request, item.id)).toContain("Archived");
  });

  test("an archived task leaves the Work plan list", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("archive list"));
    await signInAs(page, asha.userName);
    await openWorkPlanList(page);
    await workPlanRow(page, item.title).click();

    await chooseAndWaitForSave(page, labels.archive, "PATCH", `/api/items/${item.id}`);
    await drawer(page).getByRole("button", { name: labels.closeButton, exact: true }).click();

    await expect(workPlanRow(page, item.title)).toHaveCount(0);
  });

  test("Restore from archive brings it back, toasts Restored and writes the history", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("restore archive"));
    await updateItem(request, item.id, { archived: true });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseAndWaitForSave(page, labels.restoreFromArchive, "PATCH", `/api/items/${item.id}`);

    await expect(toast(page, `Restored ${item.title}`)).toBeVisible();
    await expect(drawer(page).getByText("One-off task", { exact: true })).toBeVisible();
    expect(await readItem(request, item.id)).toMatchObject({ archived: false });
    expect(await readHistory(request, item.id)).toContain("Restored from archive");
  });

  test("a member is refused Archive on her own task", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("member archive"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await chooseFromMenu(page, labels.archive);

    await expect(toast(page, messages.archiveRefused)).toBeVisible();
    expect((await readItem(request, item.id)).archived).toBe(false);
  });
});

test.describe("Delete (F28)", () => {
  test("Delete asks first, and Cancel keeps the item", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("delete cancel"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseFromMenu(page, labels.delete);
    const confirm = page.getByRole("dialog", { name: labels.deleteDialog });
    await expect(confirm).toContainText(messages.deleteConfirm);
    await confirm.getByRole("button", { name: labels.cancelButton }).click();

    await expect(confirm).toHaveCount(0);
    await expect(drawer(page)).toBeVisible();
    expect((await request.get(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName) })).status()).toBe(200);
  });

  test("Delete closes the drawer, toasts Moved to trash and the item leaves the list", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("delete"));
    await signInAs(page, asha.userName);
    await openWorkPlanList(page);
    await workPlanRow(page, item.title).click();

    await chooseFromMenu(page, labels.delete);
    const deleted = page.waitForResponse((response) => response.request().method() === "DELETE" && response.url().includes(`/api/items/${item.id}`));
    await page.getByRole("dialog", { name: labels.deleteDialog }).getByRole("button", { name: labels.deleteButton, exact: true }).click();
    expect((await deleted).status()).toBe(200);

    await expect(drawer(page)).toHaveCount(0);
    await expect(toast(page, `Moved to trash: ${item.title}`)).toBeVisible();
    await expect(workPlanRow(page, item.title)).toHaveCount(0);
    expect((await request.get(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName) })).status()).toBe(404);
  });

  test("a member is refused Delete on her own task", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("member delete"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await chooseFromMenu(page, labels.delete);
    await page.getByRole("dialog", { name: labels.deleteDialog }).getByRole("button", { name: labels.deleteButton, exact: true }).click();

    await expect(toast(page, messages.deleteRefused)).toBeVisible();
    expect((await request.get(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName) })).status()).toBe(200);
  });
});

test.describe("Trash (F28)", () => {
  test("a deleted item is listed in the trash, and restoring it brings it back", async ({ request }) => {
    const item = await createItem(request, asha, uniqueTitle("trash restore"));
    const deleted = await request.delete(`/api/items/${item.id}`, { headers: await headersFor(request, manu.userName) });
    expect(deleted.status()).toBe(200);
    expect(await deleted.json()).toEqual({ ok: true });

    expect(await readTrash(request)).toContainEqual(expect.objectContaining({ type: "items", id: item.id, title: item.title, by: await findMemberId(request, manu.memberName) }));
    const restored = await postAsAsha(request, `/api/trash/items/${item.id}/restore`);

    expect(await restored.json()).toEqual({ ok: true });
    expect((await readTrash(request)).map((entry) => entry.id)).not.toContain(item.id);
    expect((await readHistory(request, item.id)).slice(0, 2)).toEqual(["Restored from trash", "Moved to trash"]);
  });

  test("a deleted item is not waited on, and is waited on again once restored", async ({ request }) => {
    const main = await createItem(request, asha, uniqueTitle("trash waits main"));
    const other = await createItem(request, asha, uniqueTitle("trash waits other"));
    await updateItem(request, main.id, { dependsOn: [other.id] });

    await request.delete(`/api/items/${other.id}`, { headers: await headersFor(request, asha.userName) });
    expect((await readItem(request, main.id)).dependsOn).toEqual([]);
    await postAsAsha(request, `/api/trash/items/${other.id}/restore`);

    expect((await readItem(request, main.id)).dependsOn).toEqual([other.id]);
  });

  test("a member cannot delete or restore through the API", async ({ request }) => {
    const item = await createItem(request, mira, uniqueTitle("member trash api"));

    const refusedDelete = await request.delete(`/api/items/${item.id}`, { headers: await headersFor(request, mira.userName) });
    await request.delete(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName) });
    const refusedRestore = await request.post(`/api/trash/items/${item.id}/restore`, { headers: await headersFor(request, mira.userName), data: {} });

    expect(refusedDelete.status()).toBe(403);
    expect((await refusedDelete.json()).error).toBe(messages.deleteRefused);
    expect(refusedRestore.status()).toBe(403);
    expect((await readTrash(request)).map((entry) => entry.id)).toContain(item.id);
  });
});

test.describe("DEMO label (F28)", () => {
  test("an admin marks an item as DEMO and the tag shows in the drawer and the Work plan", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("label tag"));
    await signInAs(page, asha.userName);
    await openWorkPlanList(page);
    await workPlanRow(page, item.title).click();

    await chooseAndWaitForSave(page, labels.markDemo, "PATCH", `/api/items/${item.id}`);

    await expect(drawer(page).getByText(labels.demoTag, { exact: true })).toBeVisible();
    await expect(workPlanRow(page, item.title).getByText(labels.demoTag, { exact: true })).toBeVisible();
    expect(await readHistory(request, item.id)).toContain("Marked as DEMO / placeholder");
  });

  test("an admin removes the DEMO label with Mark as real data", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("label removed"));
    await updateItem(request, item.id, { demo: true });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await chooseAndWaitForSave(page, labels.markReal, "PATCH", `/api/items/${item.id}`);

    await expect(drawer(page).getByText(labels.demoTag, { exact: true })).toHaveCount(0);
    expect((await readItem(request, item.id)).demo).toBe(false);
    expect(await readHistory(request, item.id)).toContain("DEMO label removed");
  });

  test("the server refuses the DEMO label from anyone but an admin", async ({ request }) => {
    const item = await createItem(request, manu, uniqueTitle("label refused"));

    const response = await request.patch(`/api/items/${item.id}`, { headers: await headersFor(request, manu.userName), data: { demo: true } });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.demoRefused);
    expect((await readItem(request, item.id)).demo).toBe(false);
  });
});
