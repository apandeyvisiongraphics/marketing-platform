import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 7-2: the Inbox page and its menu badge (SPEC F18, F58; brief docs/briefs/7-discussion-and-inbox.md
 * decisions 6 and 10, sections 5 and 7).
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so no notification can be made there in a browser; the behaviour is
 * read from the code:
 * - VIEWR.inbox head (L:2176): title "Notifications", kicker "Inbox", "<n> unread notification(s)" or "All caught up.",
 *   "Mark all read" disabled when nothing is unread.
 * - toolbar (L:2177): tabs All / Mentions / Assigned / Reviews / Requests / Comments and the chip "Unread only".
 * - body (L:2178-2186): "Due today or overdue <n>" panel of my open work due on or before today; each feed row has the
 *   sender name ("Someone" when none), "mentioned you on" / "commented on" / nothing, a button with the record title
 *   ("(removed)" when the record is gone, refTitle), the time, the kind word as a tag and the text. Empty text:
 *   "Nothing here. When someone @mentions you, ...".
 * - ACT.nopen (L:2189): marks the notification read and opens the record's drawer.
 * - ACT.readall (L:2190): toast "Marked <n> notification(s) read".
 * - unreadCount (L:1483) and the menu (L:1497): the Inbox badge shows the unread count.
 * Our platform (decision 6): GET returns only the caller's notifications; reading another's answers 404
 * "Notification not found.".
 *
 * Notifications come from real actions: an item made for someone else (assigned), a comment with @{id} (mention), a
 * comment on someone's item (comment), a request with an assignee (request), work submitted for review (review).
 * Each test first marks every notification of the users it reads as read, so the counts start from zero and each
 * test passes alone on an empty database or after other spec files.
 *
 * Not tested here: the avatar and the unread row style (no role or text shows them), the 15-second refresh,
 * "a team update" rows (team updates come in slice 7-3).
 */

// The screen labels and texts from brief section 7.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  inboxLink: /^Inbox/,
  title: "Notifications",
  markAllRead: "Mark all read",
  unreadOnly: "Unread only",
  duePanel: /^Due today or overdue/,
  discussionHeading: /^Discussion\s*\d+$/,
};

// The texts these tests expect on screen and from the server.
const messages = {
  caughtUp: "All caught up.",
  emptyFeed:
    "Nothing here. When someone @mentions you, assigns you work, comments on your work or sends something for review, it shows up here.",
  removed: "(removed)",
  notFound: "Notification not found.",
};

// The seeded dev users and the first names their team members have.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type DevUser = { userName: string; memberName: string };
type StoredNotification = { id: number; to: number; kind: string; ref: { type: string; id: number }; read: boolean };

// Makes a title no other test or run uses, so tests never touch each other's records.
function uniqueTitle(what: string) {
  return `e2e inbox ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Gives today's date in India (the app's day), moved by the given number of days, as YYYY-MM-DD.
function indiaDay(offsetDays = 0) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + offsetDays);
  return day.toISOString().slice(0, 10);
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

// Creates an Ad hoc one-off task as `creator`, owned by `owner`, and returns its id. When the owner is someone else,
// the owner gets an "assigned" notification.
async function createTask(request: APIRequestContext, creator: DevUser, owner: DevUser, title: string, fields: object = {}): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, creator.userName),
    data: { kind: "task", title, owner: await findMemberId(request, owner.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Creates a goal as Manu (who may change goals), owned by Manu, and returns its id.
async function createGoal(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/goals", {
    headers: await headersFor(request, manu.userName),
    data: { title, quarter: "2026-Q4", owner: await findMemberId(request, manu.memberName) },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Creates a request as Asha assigned to Mira, which sends Mira a "request" notification, and returns its id.
async function createRequestForMira(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium", assignee: await findMemberId(request, mira.memberName) },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Posts a comment through the API as the given user.
async function postComment(request: APIRequestContext, author: DevUser, type: string, id: number, text: string) {
  const response = await request.post("/api/comments", { headers: await headersFor(request, author.userName), data: { ref: { type, id }, text } });
  expect(response.status(), await response.text()).toBe(201);
}

// Posts a comment as Asha that @mentions Mira, written `@{id}` as the browser stores it.
async function mentionMira(request: APIRequestContext, type: string, id: number, words: string) {
  await postComment(request, asha, type, id, `@{${await findMemberId(request, mira.memberName)}} ${words}`);
}

// Lists the given user's own notifications through the API, newest first.
async function listNotifications(request: APIRequestContext, user: DevUser): Promise<StoredNotification[]> {
  const response = await request.get("/api/notifications", { headers: await headersFor(request, user.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Finds the given user's notification about one record.
async function findNotificationAbout(request: APIRequestContext, user: DevUser, type: string, id: number) {
  return (await listNotifications(request, user)).find((notification) => notification.ref.type === type && notification.ref.id === id)!;
}

// Marks a notification read through the API as the given user and returns the answer.
async function markRead(request: APIRequestContext, user: DevUser, notificationId: number) {
  return request.post(`/api/notifications/${notificationId}/read`, { headers: await headersFor(request, user.userName), data: {} });
}

// Marks every notification of the given user read, so the test starts with nothing unread.
async function markAllRead(request: APIRequestContext, user: DevUser) {
  const response = await request.post("/api/notifications/read-all", { headers: await headersFor(request, user.userName), data: {} });
  expect(response.status(), await response.text()).toBe(200);
}

// Signs in as a seeded user and opens the Inbox from the menu.
async function openInbox(page: Page, user: DevUser) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: user.userName });
  await inboxLink(page).click();
  await expect(page.getByRole("heading", { name: labels.title, exact: true })).toBeVisible();
}

// The "Inbox" link in the main menu; its text is "Inbox" followed by the badge.
function inboxLink(page: Page) {
  return page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.inboxLink });
}

// Reads the number on the Inbox menu badge from the link's text ("Inbox 2"); an empty badge is 0.
async function readBadge(page: Page): Promise<number> {
  const text = (await inboxLink(page).textContent()) ?? "";
  return Number(text.replace("Inbox", "").trim() || "0");
}

// The feed row that shows the given text.
function feedRow(page: Page, text: string) {
  return page.getByRole("listitem").filter({ hasText: text });
}

// A toolbar button found by its exact name: a tab, "Unread only" or "Mark all read".
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The "Due today or overdue" panel: the page section holding that heading.
function duePanel(page: Page) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: labels.duePanel }) });
}

// The open record drawer: the dialog that holds a Discussion section.
function drawer(page: Page) {
  return page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: labels.discussionHeading }) });
}

// The prefs of each user a test signs in as, saved before the test so they can be put back afterwards.
let savedPrefs: { headers: Record<string, string>; prefs: Record<string, unknown> }[] = [];

// Before each test: saves Mira's and Manu's prefs, puts them on the All tab with "Unread only" off, and marks
// all their notifications read, so every test starts with nothing unread.
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [mira, manu]) {
    const headers = await headersFor(request, user.userName);
    const prefs = (await (await request.get("/api/me/prefs", { headers })).json()).prefs;
    savedPrefs.push({ headers, prefs });
    await request.put("/api/me/prefs", { headers, data: { prefs: { ...prefs, inboxTab: "all", inboxUnread: false } } });
    await markAllRead(request, user);
  }
});

// After each test: closes the page first, so a prefs save still waiting in it is dropped, then puts back the
// prefs saved before the test.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Inbox header and menu badge (F18, F58)", () => {
  test("the Inbox menu badge shows the number of unread notifications", async ({ page, request }) => {
    await createTask(request, asha, mira, uniqueTitle("badge one"));
    await createTask(request, asha, mira, uniqueTitle("badge two"));
    await openInbox(page, mira);

    await expect.poll(() => readBadge(page)).toBe(2);
  });

  test("the header says 2 unread notifications", async ({ page, request }) => {
    await createTask(request, asha, mira, uniqueTitle("header one"));
    await createTask(request, asha, mira, uniqueTitle("header two"));
    await openInbox(page, mira);

    await expect(page.getByText("2 unread notifications", { exact: true })).toBeVisible();
    await expect(button(page, labels.markAllRead)).toBeEnabled();
  });

  test("the header says 1 unread notification in the singular", async ({ page, request }) => {
    await createTask(request, asha, mira, uniqueTitle("singular"));
    await openInbox(page, mira);

    await expect(page.getByText("1 unread notification", { exact: true })).toBeVisible();
  });

  test("with nothing unread the header says All caught up and Mark all read is disabled", async ({ page }) => {
    await openInbox(page, mira);

    await expect(page.getByText(messages.caughtUp, { exact: true })).toBeVisible();
    await expect(button(page, labels.markAllRead)).toBeDisabled();
    await expect.poll(() => readBadge(page)).toBe(0);
  });

  test("Mark all read shows the toast, disables the button and empties the badge", async ({ page, request }) => {
    await createTask(request, asha, mira, uniqueTitle("read all one"));
    await createTask(request, asha, mira, uniqueTitle("read all two"));
    await openInbox(page, mira);
    await expect.poll(() => readBadge(page)).toBe(2);

    await button(page, labels.markAllRead).click();

    await expect(toast(page, "Marked 2 notifications read")).toBeVisible();
    await expect(button(page, labels.markAllRead)).toBeDisabled();
    await expect(page.getByText(messages.caughtUp, { exact: true })).toBeVisible();
    await expect.poll(() => readBadge(page)).toBe(0);
    expect((await listNotifications(request, mira)).filter((notification) => !notification.read)).toEqual([]);
  });
});

test.describe("Inbox feed rows (F18)", () => {
  test("a mention row shows the sender, 'mentioned you on', the item title, the kind and the text", async ({ page, request }) => {
    const title = uniqueTitle("mention row");
    const itemId = await createTask(request, asha, asha, title);
    await mentionMira(request, "items", itemId, "please review the draft");
    await openInbox(page, mira);

    const row = feedRow(page, "please review the draft");
    await expect(row).toContainText(asha.memberName);
    await expect(row).toContainText("mentioned you on");
    await expect(row.getByRole("button", { name: title })).toBeVisible();
    await expect(row.getByText("mention", { exact: true })).toBeVisible();
    await expect(row).toContainText(`@${mira.memberName} please review the draft`);
  });

  test("a comment row on my item shows 'commented on' and the kind comment", async ({ page, request }) => {
    const title = uniqueTitle("comment row");
    const itemId = await createTask(request, asha, mira, title);
    await postComment(request, asha, "items", itemId, "Looks good so far");
    await openInbox(page, mira);

    const row = feedRow(page, "Looks good so far");
    await expect(row).toContainText(asha.memberName);
    await expect(row).toContainText("commented on");
    await expect(row.getByRole("button", { name: title })).toBeVisible();
    await expect(row.getByText("comment", { exact: true })).toBeVisible();
  });

  test("an assigned row shows no verb, the kind assigned and the text", async ({ page, request }) => {
    const title = uniqueTitle("assigned row");
    await createTask(request, asha, mira, title);
    await openInbox(page, mira);

    const row = feedRow(page, `assigned you: ${title}`);
    await expect(row).toContainText(asha.memberName);
    await expect(row).not.toContainText("mentioned you on");
    await expect(row).not.toContainText("commented on");
    await expect(row.getByText("assigned", { exact: true })).toBeVisible();
  });

  test("a notification about a deleted item shows (removed) as its record", async ({ page, request }) => {
    const title = uniqueTitle("removed");
    const itemId = await createTask(request, asha, mira, title);
    const deleted = await request.delete(`/api/items/${itemId}`, { headers: await headersFor(request, asha.userName) });
    expect(deleted.status(), await deleted.text()).toBe(200);
    await openInbox(page, mira);

    const row = feedRow(page, `assigned you: ${title}`);
    await expect(row.getByRole("button", { name: messages.removed, exact: true })).toBeVisible();
  });

  test("with nothing to show the feed says Nothing here", async ({ page }) => {
    await openInbox(page, mira);
    await button(page, labels.unreadOnly).click();

    await expect(page.getByText(messages.emptyFeed, { exact: true })).toBeVisible();
  });
});

test.describe("Inbox tabs and Unread only (F18)", () => {
  test("the Mentions tab shows mentions only", async ({ page, request }) => {
    const mentionedOn = uniqueTitle("tab mention");
    const assigned = uniqueTitle("tab assigned");
    await mentionMira(request, "items", await createTask(request, asha, asha, mentionedOn), "tab check mention");
    await createTask(request, asha, mira, assigned);
    await openInbox(page, mira);
    await expect(feedRow(page, `assigned you: ${assigned}`)).toBeVisible();

    await button(page, "Mentions").click();

    await expect(button(page, "Mentions")).toHaveAttribute("aria-pressed", "true");
    await expect(feedRow(page, "tab check mention")).toBeVisible();
    await expect(feedRow(page, `assigned you: ${assigned}`)).toHaveCount(0);
  });

  test("the Requests tab shows the new request assigned to me", async ({ page, request }) => {
    const requestTitle = uniqueTitle("tab request");
    const assigned = uniqueTitle("tab other");
    await createRequestForMira(request, requestTitle);
    await createTask(request, asha, mira, assigned);
    await openInbox(page, mira);

    await button(page, "Requests").click();

    await expect(button(page, "Requests")).toHaveAttribute("aria-pressed", "true");
    const row = feedRow(page, `new request: ${requestTitle}`);
    await expect(row.getByRole("button", { name: requestTitle })).toBeVisible();
    await expect(row.getByText("request", { exact: true })).toBeVisible();
    await expect(feedRow(page, `assigned you: ${assigned}`)).toHaveCount(0);
  });

  test("the Reviews tab shows work a member submitted for review", async ({ page, request }) => {
    const title = uniqueTitle("tab review");
    const itemId = await createTask(request, mira, mira, title);
    const submitted = await request.post(`/api/items/${itemId}/submit-review`, { headers: await headersFor(request, mira.userName), data: {} });
    expect(submitted.status(), await submitted.text()).toBe(200);
    await openInbox(page, manu);

    await button(page, "Reviews").click();

    const row = feedRow(page, `submitted for review: ${title}`);
    await expect(row).toContainText(mira.memberName);
    await expect(row.getByText("review", { exact: true })).toBeVisible();
  });

  test("the All tab shows every kind again", async ({ page, request }) => {
    const requestTitle = uniqueTitle("all request");
    const assigned = uniqueTitle("all assigned");
    await createRequestForMira(request, requestTitle);
    await createTask(request, asha, mira, assigned);
    await openInbox(page, mira);
    await button(page, "Comments").click();
    await expect(feedRow(page, `assigned you: ${assigned}`)).toHaveCount(0);

    await button(page, "All").click();

    await expect(button(page, "All")).toHaveAttribute("aria-pressed", "true");
    await expect(feedRow(page, `new request: ${requestTitle}`)).toBeVisible();
    await expect(feedRow(page, `assigned you: ${assigned}`)).toBeVisible();
  });

  test("Unread only hides the notifications already read", async ({ page, request }) => {
    const readTitle = uniqueTitle("already read");
    const unreadTitle = uniqueTitle("still unread");
    const readItemId = await createTask(request, asha, mira, readTitle);
    await createTask(request, asha, mira, unreadTitle);
    expect((await markRead(request, mira, (await findNotificationAbout(request, mira, "items", readItemId)).id)).status()).toBe(200);
    await openInbox(page, mira);
    await expect(feedRow(page, `assigned you: ${readTitle}`)).toBeVisible();

    await button(page, labels.unreadOnly).click();

    await expect(button(page, labels.unreadOnly)).toHaveAttribute("aria-pressed", "true");
    await expect(feedRow(page, `assigned you: ${unreadTitle}`)).toBeVisible();
    await expect(feedRow(page, `assigned you: ${readTitle}`)).toHaveCount(0);
  });
});

test.describe("Opening a notification (F18)", () => {
  test("clicking the item title marks it read, lowers the badge and opens the item drawer", async ({ page, request }) => {
    const title = uniqueTitle("open item");
    const itemId = await createTask(request, asha, mira, title);
    await openInbox(page, mira);
    await expect.poll(() => readBadge(page)).toBe(1);

    await feedRow(page, `assigned you: ${title}`).getByRole("button", { name: title }).click();

    await expect(page).toHaveURL(new RegExp(`#item-${itemId}$`));
    await expect(drawer(page)).toBeVisible();
    await expect.poll(() => readBadge(page)).toBe(0);
    expect((await findNotificationAbout(request, mira, "items", itemId)).read).toBe(true);
  });

  test("clicking a goal title opens the goal drawer", async ({ page, request }) => {
    const title = uniqueTitle("open goal");
    const goalId = await createGoal(request, title);
    await mentionMira(request, "goals", goalId, "goal needs you");
    await openInbox(page, mira);

    await feedRow(page, "goal needs you").getByRole("button", { name: title }).click();

    await expect(page).toHaveURL(new RegExp(`#goal-${goalId}$`));
    await expect(drawer(page)).toBeVisible();
    expect((await findNotificationAbout(request, mira, "goals", goalId)).read).toBe(true);
  });

  test("clicking a request title opens the request drawer", async ({ page, request }) => {
    const title = uniqueTitle("open request");
    const requestId = await createRequestForMira(request, title);
    await openInbox(page, mira);

    await feedRow(page, `new request: ${title}`).getByRole("button", { name: title }).click();

    await expect(page).toHaveURL(new RegExp(`#request-${requestId}$`));
    await expect(drawer(page)).toBeVisible();
    expect((await findNotificationAbout(request, mira, "requests", requestId)).read).toBe(true);
  });
});

test.describe("Due today or overdue panel (F18)", () => {
  test("my overdue open task is listed and opens its drawer", async ({ page, request }) => {
    const title = uniqueTitle("overdue");
    const itemId = await createTask(request, asha, mira, title, { due: indiaDay(-2) });
    await openInbox(page, mira);

    const panelRow = duePanel(page).getByText(title);
    await expect(panelRow).toBeVisible();
    await expect(duePanel(page)).toContainText("Due ");
    await panelRow.click();

    await expect(page).toHaveURL(new RegExp(`#item-${itemId}$`));
    await expect(drawer(page)).toBeVisible();
  });
});

test.describe("Notification API: only my own (F18, decision 6)", () => {
  test("GET /api/notifications returns only my notifications", async ({ request }) => {
    await createTask(request, asha, mira, uniqueTitle("api mine"));
    await createTask(request, asha, manu, uniqueTitle("api manu"));
    const miraId = await findMemberId(request, mira.memberName);

    const notifications = await listNotifications(request, mira);

    expect(notifications.length).toBeGreaterThan(0);
    expect(notifications.every((notification) => notification.to === miraId)).toBe(true);
  });

  test("a member cannot mark another member's notification read", async ({ request }) => {
    const itemId = await createTask(request, asha, manu, uniqueTitle("api other"));
    const manusNotification = await findNotificationAbout(request, manu, "items", itemId);

    const response = await markRead(request, mira, manusNotification.id);

    expect(response.status()).toBe(404);
    expect((await response.json()).error).toBe(messages.notFound);
    expect((await findNotificationAbout(request, manu, "items", itemId)).read).toBe(false);
  });
});
