import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 7-3: the "Key updates this week" panel on Home (SPEC F23; brief docs/briefs/7-discussion-and-inbox.md
 * decisions 7, 8 and 9, sections 5 and 8).
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so an update cannot be posted there in a browser; the behaviour is
 * read from the code:
 * - updatesPanel (L:2115-2120): heading "Key updates this week" with "Week of <Monday of this week>"; pinned updates
 *   plus those since the Monday before, pinned first, then newest first, up to 12. Each row: avatar, author name
 *   ("Someone" when unknown), time, the tag "Pinned", "Pin"/"Unpin" for admins, "Delete" for the author or an admin,
 *   then the text through rich() (an @{id} shows as @Name). Empty: "No updates yet this week. Post wins, launches,
 *   decisions and what the team should focus on." Composer placeholder "Post an update for the team. Type @ to
 *   mention someone."; admins also get the checkbox "Pin to the top"; button "Post update".
 * - ACT.upost (L:2121): empty text does nothing; success clears the field and shows the toast "Update posted";
 *   mentioned people get a "mention" notification.
 * - ACT.upin (L:2122) flips pinned. ACT.udel (L:2123): confirm "Delete this update?", "It disappears for everyone.",
 *   "Delete".
 * Our platform adds (decision 7, Q24, Q30): the server refuses pinning by a non-admin with 403 "Only Amit can pin
 * updates." and deleting another person's update with 403 "Only the author or an admin can delete this update.".
 *
 * - Inbox (L:2174-2191, brief section 7): a mention on an update shows "mentioned you on" and the record button
 *   "a team update"; clicking it marks it read and opens Home (SPEC F18).
 *
 * Not tested here: the cut-off at 12 and the "since last Monday" filter (no route can post an update with an older
 * time).
 *
 * Test data: every update gets a unique text, so each test passes alone on an empty database. The empty-panel test
 * first deletes every update as the admin; tests run one at a time (playwright.config.ts, workers: 1).
 */

// The screen labels and texts from brief section 8.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  homeLink: /^Home/,
  inboxLink: /^Inbox/,
  inboxTitle: "Notifications",
  teamUpdateButton: "a team update",
  panelHeading: /^Key updates this week/,
  updateField: "Update",
  pinCheckbox: "Pin to the top",
  postButton: "Post update",
  pinButton: "Pin",
  unpinButton: "Unpin",
  deleteButton: "Delete",
  confirmHeading: "Delete this update?",
  mentionPicker: "Mention someone",
  pinnedTag: "Pinned",
};

// The texts these tests expect on screen and from the server.
const messages = {
  empty: "No updates yet this week. Post wins, launches, decisions and what the team should focus on.",
  placeholder: "Post an update for the team. Type @ to mention someone.",
  posted: "Update posted",
  confirmText: "It disappears for everyone.",
  pinRefused: "Only Amit can pin updates.",
  deleteRefused: "Only the author or an admin can delete this update.",
};

// The seeded dev users and the first names their team members have. Asha is the admin, Mira a member.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredUpdate = { id: number; text: string; by: number; pinned: boolean; at: string };
type StoredNotification = { id: number; kind: string; ref: { type: string; id: number }; read: boolean };

// Makes an update text no other test or run uses, so tests never touch each other's updates.
function uniqueText(what: string) {
  return `e2e update ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Posts an update through the API as the given user and returns it.
async function postUpdate(request: APIRequestContext, userName: string, text: string, pinned = false): Promise<StoredUpdate> {
  const response = await request.post("/api/updates", { headers: await headersFor(request, userName), data: { text, pinned } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Lists every stored update as Asha, pinned first, then newest first.
async function listUpdates(request: APIRequestContext): Promise<StoredUpdate[]> {
  const response = await request.get("/api/updates", { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Finds the stored update with the given text, or undefined when there is none.
async function findStoredUpdate(request: APIRequestContext, text: string): Promise<StoredUpdate | undefined> {
  return (await listUpdates(request)).find((update) => update.text.trim() === text);
}

// Deletes every stored update as Asha (the admin), so the panel starts empty.
async function deleteEveryUpdate(request: APIRequestContext) {
  const headers = await headersFor(request, asha.userName);
  for (const update of await listUpdates(request)) {
    const response = await request.delete(`/api/updates/${update.id}`, { headers });
    expect(response.status(), await response.text()).toBe(200);
  }
}

// Gives the Monday of this week in India as the panel shows it, e.g. "Dec 7" (legacy fmtD, with the year only when
// it is not this year).
function formatThisMonday(): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const [year, month, date] = today.split("-").map(Number);
  const todayAtNoon = new Date(Date.UTC(year, month - 1, date, 12));
  const monday = new Date(todayAtNoon.getTime() - ((todayAtNoon.getUTCDay() + 6) % 7) * 864e5);
  return monday.toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
    ...(monday.getUTCFullYear() !== year && { year: "numeric" }),
  });
}

// Finds the given user's notification about one update, through the API.
async function findNotificationAbout(request: APIRequestContext, userName: string, updateId: number): Promise<StoredNotification | undefined> {
  const response = await request.get("/api/notifications", { headers: await headersFor(request, userName) });
  expect(response.status(), await response.text()).toBe(200);
  const notifications: StoredNotification[] = await response.json();
  return notifications.find((notification) => notification.ref.type === "updates" && notification.ref.id === updateId);
}

// Opens the app, signs in with the dev login as a seeded user and opens the Inbox from the main menu.
async function openInboxAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.inboxLink }).click();
  await expect(page.getByRole("heading", { name: labels.inboxTitle, exact: true })).toBeVisible();
}

// Opens the app, signs in with the dev login as a seeded user and opens Home from the main menu.
async function openHomeAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.homeLink }).click();
  await expect(panelHeading(page)).toBeVisible();
}

// The "Key updates this week" heading.
function panelHeading(page: Page) {
  return page.getByRole("heading", { name: labels.panelHeading });
}

// The Key updates panel: the section that holds its heading.
function panel(page: Page) {
  return page.locator("section").filter({ has: panelHeading(page) });
}

// The Update field of the composer.
function updateField(page: Page) {
  return panel(page).getByLabel(labels.updateField, { exact: true });
}

// The "Pin to the top" checkbox of the composer.
function pinCheckbox(page: Page) {
  return panel(page).getByRole("checkbox", { name: labels.pinCheckbox });
}

// The update in the panel that shows the given text.
function updateRow(page: Page, text: string) {
  return panel(page).getByRole("listitem").filter({ hasText: text });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The "Delete this update?" confirm box.
function confirmBox(page: Page) {
  return page.getByRole("dialog", { name: labels.confirmHeading });
}

// Runs a step and waits up to 5 seconds for the answer to the request it sends with the given method to /api/updates,
// then returns the answer's status.
async function waitForUpdatesCall(page: Page, method: string, step: () => Promise<void>) {
  const answered = page.waitForResponse((response) => response.request().method() === method && response.url().includes("/api/updates"), {
    timeout: 5000,
  });
  await step();
  return (await answered).status();
}

test.afterEach(async ({ page }) => {
  await page.close();
});

test.describe("The Key updates panel on Home (F23)", () => {
  test("Home shows Key updates this week with the week's Monday", async ({ page }) => {
    await openHomeAs(page, mira.userName);

    await expect(panel(page)).toContainText(`Week of ${formatThisMonday()}`);
    await expect(updateField(page)).toHaveAttribute("placeholder", messages.placeholder);
    await expect(panel(page).getByRole("button", { name: labels.postButton })).toBeVisible();
  });

  test("with no updates the panel shows the empty text", async ({ page, request }) => {
    await deleteEveryUpdate(request);
    await openHomeAs(page, mira.userName);

    await expect(panel(page).getByText(messages.empty)).toBeVisible();
  });
});

test.describe("Posting an update (F23)", () => {
  test("a member posts an update and sees it with her name", async ({ page, request }) => {
    const text = uniqueText("member post");
    await openHomeAs(page, mira.userName);

    await updateField(page).fill(text);
    const status = await waitForUpdatesCall(page, "POST", () => panel(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(updateField(page)).toHaveValue("");
    await expect(updateRow(page, text)).toContainText(mira.memberName);
    const stored = await findStoredUpdate(request, text);
    expect(stored?.by).toBe(await findMemberId(request, mira.memberName));
    expect(stored?.pinned).toBe(false);
  });

  test("an @mention picked with the picker shows as the name and is stored as the member id", async ({ page, request }) => {
    const marker = uniqueText("mention");
    const miraId = await findMemberId(request, mira.memberName);
    await openHomeAs(page, asha.userName);

    await updateField(page).click();
    await page.keyboard.type(`${marker} thanks @Mi`);
    await page.getByRole("listbox", { name: labels.mentionPicker }).getByRole("option", { name: mira.memberName }).click();
    const status = await waitForUpdatesCall(page, "POST", () => panel(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(updateRow(page, marker)).toContainText(`${marker} thanks @${mira.memberName}`);
    await expect(updateRow(page, marker)).not.toContainText("@{");
    const stored = (await listUpdates(request)).find((update) => update.text.startsWith(marker));
    expect(stored?.text.trimEnd()).toBe(`${marker} thanks @{${miraId}}`);
  });

  test("the mentioned member gets a mention in the Inbox that opens Home and is marked read", async ({ page, request }) => {
    const marker = uniqueText("inbox mention");
    await openHomeAs(page, asha.userName);
    await updateField(page).click();
    await page.keyboard.type(`${marker} well done @Mi`);
    await page.getByRole("listbox", { name: labels.mentionPicker }).getByRole("option", { name: mira.memberName }).click();
    expect(await waitForUpdatesCall(page, "POST", () => panel(page).getByRole("button", { name: labels.postButton }).click())).toBe(201);
    const update = (await listUpdates(request)).find((stored) => stored.text.startsWith(marker))!;

    await openInboxAs(page, mira.userName);
    const row = page.getByRole("listitem").filter({ hasText: marker });
    await expect(row).toContainText("mentioned you on");
    await row.getByRole("button", { name: labels.teamUpdateButton }).click();

    await expect(updateRow(page, marker)).toBeVisible();
    const notification = await findNotificationAbout(request, mira.userName, update.id);
    expect(notification?.kind).toBe("mention");
    expect(notification?.read).toBe(true);
  });
});

test.describe("Pinning updates (F23, decision 7)", () => {
  test("an admin posts with Pin to the top: the update is tagged Pinned and listed first", async ({ page, request }) => {
    const pinnedText = uniqueText("admin pinned");
    await openHomeAs(page, asha.userName);

    await updateField(page).fill(pinnedText);
    await pinCheckbox(page).check();
    const status = await waitForUpdatesCall(page, "POST", () => panel(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(pinCheckbox(page)).not.toBeChecked();
    await expect(updateRow(page, pinnedText).getByText(labels.pinnedTag, { exact: true })).toBeVisible();
    expect((await findStoredUpdate(request, pinnedText))?.pinned).toBe(true);

    const newerText = uniqueText("newer unpinned");
    await postUpdate(request, mira.userName, newerText);
    await openHomeAs(page, asha.userName);
    await expect(updateRow(page, newerText)).toBeVisible();
    const pinnedBox = await updateRow(page, pinnedText).boundingBox();
    const newerBox = await updateRow(page, newerText).boundingBox();
    expect(pinnedBox!.y).toBeLessThan(newerBox!.y);
  });

  test("an admin pins and then unpins another member's update", async ({ page, request }) => {
    const text = uniqueText("pin unpin");
    await postUpdate(request, mira.userName, text);
    await openHomeAs(page, asha.userName);

    const pinStatus = await waitForUpdatesCall(page, "PATCH", () => updateRow(page, text).getByRole("button", { name: labels.pinButton, exact: true }).click());
    expect(pinStatus).toBe(200);
    await expect(updateRow(page, text).getByText(labels.pinnedTag, { exact: true })).toBeVisible();
    expect((await findStoredUpdate(request, text))?.pinned).toBe(true);

    const unpinStatus = await waitForUpdatesCall(page, "PATCH", () => updateRow(page, text).getByRole("button", { name: labels.unpinButton }).click());
    expect(unpinStatus).toBe(200);
    await expect(updateRow(page, text).getByText(labels.pinnedTag, { exact: true })).toHaveCount(0);
    expect((await findStoredUpdate(request, text))?.pinned).toBe(false);
  });

  test("a member sees no Pin or Unpin and no Pin to the top checkbox", async ({ page, request }) => {
    const unpinnedText = uniqueText("member view unpinned");
    const pinnedText = uniqueText("member view pinned");
    await postUpdate(request, asha.userName, unpinnedText);
    await postUpdate(request, asha.userName, pinnedText, true);
    await openHomeAs(page, mira.userName);

    await expect(updateRow(page, unpinnedText)).toBeVisible();
    await expect(updateRow(page, pinnedText).getByText(labels.pinnedTag, { exact: true })).toBeVisible();
    await expect(panel(page).getByRole("button", { name: labels.pinButton, exact: true })).toHaveCount(0);
    await expect(panel(page).getByRole("button", { name: labels.unpinButton })).toHaveCount(0);
    await expect(pinCheckbox(page)).toHaveCount(0);
  });

  test("the server refuses a member posting a pinned update", async ({ request }) => {
    const text = uniqueText("api pinned post");

    const response = await request.post("/api/updates", { headers: await headersFor(request, mira.userName), data: { text, pinned: true } });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.pinRefused);
    expect(await findStoredUpdate(request, text)).toBeUndefined();
  });

  test("the server refuses a member pinning an update", async ({ request }) => {
    const update = await postUpdate(request, mira.userName, uniqueText("api pin"));

    const response = await request.patch(`/api/updates/${update.id}`, { headers: await headersFor(request, mira.userName), data: { pinned: true } });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.pinRefused);
    expect((await findStoredUpdate(request, update.text))?.pinned).toBe(false);
  });
});

test.describe("Deleting an update (F23, decision 7)", () => {
  test("the author deletes her own update after confirming", async ({ page, request }) => {
    const text = uniqueText("own delete");
    await postUpdate(request, mira.userName, text);
    await openHomeAs(page, mira.userName);

    await updateRow(page, text).getByRole("button", { name: labels.deleteButton }).click();
    await expect(confirmBox(page)).toContainText(messages.confirmText);
    const status = await waitForUpdatesCall(page, "DELETE", () => confirmBox(page).getByRole("button", { name: labels.deleteButton }).click());

    expect(status).toBe(200);
    await expect(updateRow(page, text)).toHaveCount(0);
    expect(await findStoredUpdate(request, text)).toBeUndefined();
  });

  test("an admin deletes another member's update", async ({ page, request }) => {
    const text = uniqueText("admin delete");
    await postUpdate(request, mira.userName, text);
    await openHomeAs(page, asha.userName);

    await updateRow(page, text).getByRole("button", { name: labels.deleteButton }).click();
    const status = await waitForUpdatesCall(page, "DELETE", () => confirmBox(page).getByRole("button", { name: labels.deleteButton }).click());

    expect(status).toBe(200);
    await expect(updateRow(page, text)).toHaveCount(0);
    expect(await findStoredUpdate(request, text)).toBeUndefined();
  });

  test("a member sees no Delete on another person's update", async ({ page, request }) => {
    const text = uniqueText("no delete");
    await postUpdate(request, asha.userName, text);
    await openHomeAs(page, mira.userName);

    await expect(updateRow(page, text)).toBeVisible();
    await expect(updateRow(page, text).getByRole("button", { name: labels.deleteButton })).toHaveCount(0);
  });

  test("the server refuses a member deleting another person's update", async ({ request }) => {
    const update = await postUpdate(request, asha.userName, uniqueText("api delete"));

    const response = await request.delete(`/api/updates/${update.id}`, { headers: await headersFor(request, mira.userName) });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.deleteRefused);
    expect(await findStoredUpdate(request, update.text)).toBeDefined();
  });
});
