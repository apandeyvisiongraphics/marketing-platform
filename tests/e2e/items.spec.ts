import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2a: Items core (SPEC F2, F3, F4, F49, F52, part of F9; section 2.1 row 2a; Q54).
 *
 * Expected behaviour, recorded from legacy/marketing-desk.html run with an in-memory stand-in for
 * Claude's runtime (window.claude); line numbers refer to the legacy file.
 *
 * Create modal (F2; newItem line 1997, "nk-go" line 2013, activity type added at lines 4307-4327)
 * - "+ Task" opens "New one-off task" with a Kind switch (Routine / One-off task / Project), Title, Owner
 *   (defaults to you), Goal ("Choose a goal (required)" or "Ad hoc / business as usual"), Work type, Brand,
 *   Due, Content type, Publish date, Activity type (required) and Quantity, then "Cancel" and "Create and open".
 * - Missing fields are refused one at a time with toasts: "Give it a title first.", "Pick a goal, or Ad hoc /
 *   business as usual.", "Pick an activity type. It is what the Output dashboard counts."
 * - Saved with status todo, priority medium, source manual and a "Created" history line; the modal closes,
 *   the drawer opens and the address becomes #item-<id>.
 *   Our platform: the goal is "Ad hoc / business as usual" only until slice 6; no project templates in 2a.
 *
 * Drawer and save-as-you-go (F3; CHG.fld line 1803, flash lines 1410 and 4968, histSec line 1906)
 * - Each field saves on change. The header shows "Saves as you go"; after a save it shows "✓ Saved". The
 *   code keeps it for two seconds (line 4968), but the data refresh after the save redraws the drawer and
 *   puts back "Saves as you go": with the refresh delayed by 5 ms, 300 ms and 1.5 s, "✓ Saved" showed every
 *   time and lasted 14 ms, 316 ms and 1.5 s.
 *   Our platform: "✓ Saved" stays the full two seconds, as the legacy code intends.
 * - History lines read "<name> · <change> · <time>" in a folded "History (n)" section, for example
 *   "Priority: high", "Owner: Manu", "Title: Asha landing page v2", "Details edited". A new owner is notified.
 *   Changing the owner in the drawer writes only the new name ("Owner: Manu"); board moves write
 *   "Status: Assigned → Approved & closed" (moveField line 1574).
 *   Our platform: F3 asks for structured history shown as "Owner: Asha → Mira" for every field change.
 *
 * Status row (F4; statusRow line 3729, moveField line 1565, submitReview line 3702)
 * - Buttons: Assigned, In progress, Waiting / blocked, Submitted for review, Revision required,
 *   Approved & closed, and Dropped (Dropped only for people with `approve`).
 * - An admin closing: toast "Asha landing page · Status: Assigned → Approved & closed" with Undo;
 *   saves doneAt, approvedAt and approvedBy.
 * - A member on her own item: "Revision required" and "Approved & closed" are disabled with the title
 *   "Priyanka or Amit approves, closes or sends back work", plus the hint "When it is ready, use Submit for
 *   review at the bottom. Priyanka or Amit approves and closes it." "Submit for review" set status review,
 *   showed "Sent for review" and notified the admin and ops reviewers. Closing from a card or board
 *   (moveField, line 1567) sends the item for review instead.
 *   Our platform: the server does the same (a member's done or dropped becomes review).
 * - Someone else's item opens view-only: banner "View only. This is Asha's work. You can comment below. Ask
 *   Priyanka or Amit."; the title is read-only and fields are disabled (line 3796).
 *
 * Links and arrows (F49; route line 1632, navRefs and dHead lines 5262-5270)
 * - #item-<id> opens the drawer on load and on hashchange; opening an item sets the address to #item-<id>.
 *   A malformed address such as #%E0 caused no error: the menu showed and the page fell back to Plan.
 * - Escape closes the drawer; closeDrawer blurs the focused field first (line 1748), so text typed just
 *   before Escape is saved. Seen: typed in Details, pressed Escape, the details were saved.
 * - The drawer header has a breadcrumb "Marketing Desk › One-off task › <title>", "Previous" and "Next"
 *   arrows that step through the items on the page in row order (Previous is disabled on the first row;
 *   Next opened the next row and set the address to its #item-<id>), "Saves as you go",
 *   "More actions" (Duplicate, Turn into a project, Copy link, Archive, Delete, Mark as DEMO) and "Close".
 *   Our platform: the "More actions" menu is slice 2e.
 *
 * Formatting and @mentions (F52; vg-kit bar lines 47-48, pkShow line 1432, toTokens line 1293)
 * - Details, comment and update boxes have a "Formatting" toolbar: Bold, Bullet list, Numbered list and
 *   six colours. In these boxes the text stays plain with marks (**bold**).
 * - Typing "@Mi" lists matching active members ("Mira"); Enter or a click inserts "@Mira ". It is stored
 *   as @{memberId} and the new mention is notified.
 * - The buttons keep the focus in the box and change nothing on the server until the box is left
 *   (marks mode, lines 151-171). Bold with nothing selected inserts "****" with the caret between.
 *   Bullet list on two selected lines gives "• one\n• two" with both lines still selected; pressing it
 *   again gives "one\ntwo" (list, line 157). Numbered list gives "1. one\n2. two".
 *
 * Work plan List view (part of F9; listView line 2606, LCOL line 2645, work-plan body line 2677)
 * - Kanban / Checklist / List switch; List columns: Title, Kind, Owner, Status, Cadence / due, Light,
 *   Work type, Brand, Goal. Clicking a row opens the drawer.
 *   Our platform: 2a shows only Title, Owner, Status and Due, plus "+ Task"; Kanban and Checklist are slice 4.
 *
 * Not tested yet:
 * - A manager's new work starts with no owner (legacy newItem override, lines 4583-4588; Q56). The API offers
 *   no way to set the manager flag (PATCH /api/members takes only email and active).
 * - Old links #item-<legacy id>: no route or seed gives an item a legacy_id; only the import will.
 *
 * Test data: slice 2a has no delete or archive route, so these tests cannot remove the items they make.
 * Every item gets a unique title and is owned by a dev member (Asha or Mira). One test opens the first row
 * of the Work plan list, whoever owns it, only to check that Previous is disabled; it changes nothing.
 */

// The screen labels these tests assume. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  workPlanLink: "Work plan",
  newTaskButton: "+ Task",
  createDialog: "New one-off task",
  titleField: "Title",
  ownerField: "Owner",
  goalField: "Goal",
  adHocGoal: "Ad hoc / business as usual",
  activityTypeField: "Activity type",
  createButton: "Create and open",
  drawer: "Edit",
  priorityField: "Priority",
  highPriority: "High",
  statusGroup: "Status",
  approvedStatus: "Approved & closed",
  detailsField: "Details",
  formattingToolbar: "Formatting",
  boldButton: "Bold",
  mentionPicker: "Mention someone",
  viewOnlyBanner: "View only. This is Asha's work.",
  previousButton: "Previous",
  nextButton: "Next",
  savingHint: "Saves as you go",
  savedIndicator: "✓ Saved",
  historySection: "History",
  bulletListButton: "Bullet list",
  mainMenu: "Main menu",
};

// The legacy toasts of the create form, in the order the form checks them (lines 2014-2015 and 4310).
const createRefusals = {
  noTitle: "Give it a title first.",
  noGoal: "Pick a goal, or Ad hoc / business as usual.",
  noActivityType: "Pick an activity type. It is what the Output dashboard counts.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// Finds the dev user id the server uses for a seeded user, to call the API as that user.
async function findDevUserId(request: APIRequestContext, userName: string): Promise<number> {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return users.find((user) => user.name === userName)!.id;
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  return { "x-dev-user-id": String(await findDevUserId(request, userName)) };
}

// Finds a dev member's team member id by first name.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers: await headersFor(request, asha.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Creates an Ad hoc one-off task through the API as a seeded user, owned by that user's own member.
async function createOwnTask(request: APIRequestContext, userName: string, memberName: string, title: string) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, userName),
    data: { kind: "task", title, owner: await findMemberId(request, memberName), goalId: "_adhoc", actType: "c_blog" },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: number };
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number) {
  const response = await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) });
  return (await response.json()) as { title: string; status: string; priority: string; desc: string };
}

// Opens the Work plan and switches it to the List view, as a user would; the Work plan opens on Kanban (legacy L:2670).
async function openWorkPlanList(page: Page) {
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("group", { name: "View" }).getByRole("button", { name: "List", exact: true }).click();
}

// The view choices each test may save for Asha and Mira, put back afterwards. The page closes first, so a save
// still waiting in it is dropped.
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

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// Starts counting the item saves (PATCH /api/items/…) the page sends from now on.
function countItemSaves(page: Page) {
  let saves = 0;
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/api/items/")) saves += 1;
  });
  return () => saves;
}

// Waits for the next save of an item field and checks the server accepted it.
async function waitForItemSave(page: Page) {
  const saved = await page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/api/items/"));
  expect(saved.status()).toBe(200);
}

test("an admin creates a task from the Work plan and its drawer opens", async ({ page }) => {
  const title = uniqueTitle("created task");
  await signInAs(page, asha.userName);
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("button", { name: labels.newTaskButton, exact: true }).click();

  const dialog = page.getByRole("dialog", { name: labels.createDialog });
  await dialog.getByLabel(labels.titleField).fill(title);
  await dialog.getByLabel(labels.goalField).selectOption({ label: labels.adHocGoal });
  await dialog.getByLabel(labels.activityTypeField).selectOption({ label: "Blog" });
  await dialog.getByRole("button", { name: labels.createButton }).click();

  await expect(drawer(page).getByLabel(labels.titleField)).toHaveValue(title);
  await expect(page).toHaveURL(/#item-\d+$/);
});

test("the Work plan list has Title, Owner, Status and Due columns and shows an item's owner and status", async ({ page, request }) => {
  const title = uniqueTitle("listed task");
  await createOwnTask(request, asha.userName, asha.memberName, title);
  await signInAs(page, asha.userName);
  await openWorkPlanList(page);

  for (const column of ["Title", "Owner", "Status", "Due"]) {
    await expect(page.getByRole("columnheader", { name: column })).toBeVisible();
  }
  await expect(page.getByRole("row").filter({ hasText: title })).toContainText(asha.memberName);
  await expect(page.getByRole("row").filter({ hasText: title })).toContainText("Assigned");
});

test("clicking a Work plan row opens that item's drawer", async ({ page, request }) => {
  const title = uniqueTitle("row click");
  const item = await createOwnTask(request, asha.userName, asha.memberName, title);
  await signInAs(page, asha.userName);
  await openWorkPlanList(page);
  await page.getByRole("row").filter({ hasText: title }).click();

  await expect(drawer(page).getByLabel(labels.titleField)).toHaveValue(title);
  await expect(page).toHaveURL(new RegExp(`#item-${item.id}$`));
});

test("a direct #item link opens the drawer", async ({ page, request }) => {
  const title = uniqueTitle("direct link");
  const item = await createOwnTask(request, asha.userName, asha.memberName, title);

  await signInAs(page, asha.userName, `/#item-${item.id}`);

  await expect(drawer(page).getByLabel(labels.titleField)).toHaveValue(title);
});

test("a field edit saves as you go and is still there after a reload", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("priority edit"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  const saved = waitForItemSave(page);
  await drawer(page).getByLabel(labels.priorityField).selectOption({ label: labels.highPriority });
  await saved;

  await signInAs(page, asha.userName, `/#item-${item.id}`);
  await expect(drawer(page).getByLabel(labels.priorityField)).toHaveValue("high");
  expect((await readItem(request, item.id)).priority).toBe("high");
});

test("the create form refuses a missing title, goal and activity type in that order", async ({ page, request }) => {
  const title = uniqueTitle("refused create");
  await signInAs(page, asha.userName);
  await page.getByRole("link", { name: labels.workPlanLink }).click();
  await page.getByRole("button", { name: labels.newTaskButton, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: labels.createDialog });
  const create = dialog.getByRole("button", { name: labels.createButton });

  await create.click();
  await expect(page.getByRole("status")).toHaveText(createRefusals.noTitle);
  await dialog.getByLabel(labels.titleField).fill(title);
  await create.click();
  await expect(page.getByRole("status")).toHaveText(createRefusals.noGoal);
  await dialog.getByLabel(labels.goalField).selectOption({ label: labels.adHocGoal });
  await create.click();
  await expect(page.getByRole("status")).toHaveText(createRefusals.noActivityType);

  await expect(dialog).toBeVisible();
  const items: { title: string }[] = await (await request.get("/api/items", { headers: await headersFor(request, asha.userName) })).json();
  expect(items.map((item) => item.title)).not.toContain(title);
});

test("Previous is disabled on the first row of the Work plan", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openWorkPlanList(page);
  await page.getByRole("row").filter({ has: page.getByRole("cell") }).first().click();

  await expect(drawer(page).getByRole("button", { name: labels.previousButton, exact: true })).toBeDisabled();
});

test("Next opens the next row and updates the address", async ({ page, request }) => {
  const firstTitle = uniqueTitle("step first");
  const secondTitle = uniqueTitle("step second");
  await createOwnTask(request, asha.userName, asha.memberName, firstTitle);
  const second = await createOwnTask(request, asha.userName, asha.memberName, secondTitle);
  await signInAs(page, asha.userName);
  await openWorkPlanList(page);
  await page.getByRole("row").filter({ hasText: firstTitle }).click();

  await drawer(page).getByRole("button", { name: labels.nextButton, exact: true }).click();

  await expect(drawer(page).getByLabel(labels.titleField)).toHaveValue(secondTitle);
  await expect(page).toHaveURL(new RegExp(`#item-${second.id}$`));
});

test("the drawer shows Saved after a field save, then Saves as you go again", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("saved flash"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  await expect(drawer(page).getByText(labels.savingHint)).toBeVisible();
  const saved = waitForItemSave(page);
  await drawer(page).getByLabel(labels.priorityField).selectOption({ label: labels.highPriority });
  await saved;

  await expect(drawer(page).getByText(labels.savedIndicator)).toBeVisible();
  await expect(drawer(page).getByText(labels.savingHint)).toBeVisible();
});

test("an owner change adds the history line Owner: Asha → Mira", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("owner history"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  const saved = waitForItemSave(page);
  await drawer(page).getByLabel(labels.ownerField).selectOption({ label: mira.memberName });
  await saved;

  await drawer(page).getByText(new RegExp(`^${labels.historySection} \\(\\d+\\)$`)).click();
  await expect(drawer(page).getByRole("listitem").filter({ hasText: "Owner: Asha → Mira" })).toBeVisible();
});

test("a member cannot use the close button on her own item", async ({ page, request }) => {
  const item = await createOwnTask(request, mira.userName, mira.memberName, uniqueTitle("member close button"));
  await signInAs(page, mira.userName, `/#item-${item.id}`);

  const statusRow = drawer(page).getByRole("group", { name: labels.statusGroup, exact: true });
  await expect(statusRow.getByRole("button", { name: labels.approvedStatus })).toBeDisabled();
});

test("a member who tries to close her item sends it for review instead", async ({ request }) => {
  const item = await createOwnTask(request, mira.userName, mira.memberName, uniqueTitle("member close"));

  const response = await request.patch(`/api/items/${item.id}`, {
    headers: await headersFor(request, mira.userName),
    data: { status: "done" },
  });

  expect(response.status()).toBe(200);
  expect((await readItem(request, item.id)).status).toBe("review");
});

test("someone else's item opens view-only", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("view only"));
  await signInAs(page, mira.userName, `/#item-${item.id}`);

  await expect(drawer(page).getByText(labels.viewOnlyBanner)).toBeVisible();
  await expect(drawer(page).getByLabel(labels.priorityField)).toBeDisabled();
});

// Types "Ready: ", presses Bold with nothing selected and types "Launch" with the keyboard only,
// the way a person writes bold text; the test never puts the focus back itself.
// Like legacy, Bold must keep the focus in the box and send no save until the box is left.
async function typeBoldLaunch(page: Page) {
  const details = drawer(page).getByLabel(labels.detailsField);
  await details.fill("Ready: ");
  const itemSaves = countItemSaves(page);
  await drawer(page).getByRole("toolbar", { name: labels.formattingToolbar }).getByRole("button", { name: labels.boldButton }).click();
  await expect(details).toBeFocused();
  await expect(details).toHaveValue("Ready: ****");
  expect(itemSaves()).toBe(0);
  await page.keyboard.type("Launch");
}

test("typing after the Bold button goes between the bold marks", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("bold keeps typing"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);

  await typeBoldLaunch(page);

  await expect(drawer(page).getByLabel(labels.detailsField)).toHaveValue("Ready: **Launch**");
});

test("bold text and an @mention in the details are kept", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("details marks"));
  const miraId = await findMemberId(request, mira.memberName);
  await signInAs(page, asha.userName, `/#item-${item.id}`);

  await typeBoldLaunch(page);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.type(" for @Mi");
  await page.getByRole("listbox", { name: labels.mentionPicker }).getByRole("option", { name: mira.memberName }).click();
  const saved = waitForItemSave(page);
  await drawer(page).getByLabel(labels.detailsField).press("Tab");
  await saved;

  expect((await readItem(request, item.id)).desc.trimEnd()).toBe(`Ready: **Launch** for @{${miraId}}`);
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  await expect(drawer(page).getByLabel(labels.detailsField)).toHaveValue(/^Ready: \*\*Launch\*\* for @Mira\s*$/);
});

test("the Bullet list button marks two lines and a second press removes the marks", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("bullet toggle"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  const details = drawer(page).getByLabel(labels.detailsField);
  const bulletList = drawer(page).getByRole("toolbar", { name: labels.formattingToolbar }).getByRole("button", { name: labels.bulletListButton });
  await details.fill("one\ntwo");
  await details.press("ControlOrMeta+a");
  const itemSaves = countItemSaves(page);

  await bulletList.click();
  await expect(details).toHaveValue("• one\n• two");
  await expect(details).toBeFocused();
  expect(itemSaves()).toBe(0);
  await bulletList.click();
  await expect(details).toHaveValue("one\ntwo");
});

test("pressing Escape right after typing in the details still saves the text", async ({ page, request }) => {
  const item = await createOwnTask(request, asha.userName, asha.memberName, uniqueTitle("escape saves"));
  await signInAs(page, asha.userName, `/#item-${item.id}`);
  await drawer(page).getByLabel(labels.detailsField).click();
  await page.keyboard.type("Kept after Escape");
  await page.keyboard.press("Escape");

  await expect(drawer(page)).toBeHidden();
  await expect.poll(async () => (await readItem(request, item.id)).desc).toContain("Kept after Escape");
});

test("a malformed address does not break the app", async ({ page }) => {
  await signInAs(page, asha.userName, "/#%E0");

  await expect(page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.workPlanLink })).toBeVisible();
});
