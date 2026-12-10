import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 7-1: the Discussion section of the item, goal and request drawers (SPEC F17; brief
 * docs/briefs/7-discussion-and-inbox.md decisions 1-5, sections 5 and 6).
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so a comment cannot be posted there in a browser; the behaviour is
 * read from the code:
 * - discSec (L:5300-5306, the later override of L:1897-1902): heading "Discussion <n>", the composer on top with the
 *   placeholder "Write a comment. Type @ to mention someone; they get a notification.", the hint "Ctrl/Cmd + Enter to
 *   post" and "Post comment"; then the comments newest first, each with avatar, author name ("Someone" when unknown),
 *   time, the "Check-in" tag, the text through rich() (an @{id} shows as @Name) and "Delete" on your own comments.
 * - ACT.cpost (L:1903): empty text does nothing; the button is disabled while posting; success clears the field and
 *   shows the toast "Comment posted". Ctrl/Cmd+Enter in the field posts (L:1905).
 * - ACT.cdel (L:1904): confirm "Delete this comment?", "This cannot be undone.", "Delete"; no toast after it.
 * - addComment (L:1395-1406): stores the mentioned ids; "mention" notifications to them, "comment" to the record's
 *   owner or assignee. Our platform adds (Q24): an admin may delete anyone's comment; the server refuses others with
 *   403 "Only the author or an admin can delete this comment.".
 * - SPEC F20 / L:3796: someone else's item opens view-only ("You can comment below."), and helpers can comment.
 *
 * Not tested here: the notification rows (GET /api/notifications comes in slice 7-2, so no route can read them yet),
 * the "Check-in" tag and "AI draft" kinds (no route writes them), the 15-second refresh keeping typed text.
 *
 * Test data: every record gets a unique title and its own comments, so each test passes alone on an empty database.
 */

// The screen labels and texts from brief section 6.
const labels = {
  devUserPicker: "Dev user",
  itemDrawer: "Edit",
  discussionHeading: /^Discussion\s*\d+$/,
  commentField: "Comment",
  postButton: "Post comment",
  deleteButton: "Delete",
  cancelButton: "Cancel",
  confirmHeading: "Delete this comment?",
  mentionPicker: "Mention someone",
};

// The texts these tests expect on screen and from the server.
const messages = {
  placeholder: "Write a comment. Type @ to mention someone; they get a notification.",
  hint: "Ctrl/Cmd + Enter to post",
  posted: "Comment posted",
  confirmText: "This cannot be undone.",
  viewOnly: "View only. This is Asha's work.",
  deleteRefused: "Only the author or an admin can delete this comment.",
  itemNotFound: "Item not found.",
};

// The seeded dev users and the first names their team members have.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type RecordType = "items" | "goals" | "requests";
type StoredComment = { id: number; by: number; text: string; mentions: number[]; kind: string };

// Makes a title no other test or run uses, so tests never touch each other's records.
function uniqueTitle(what: string) {
  return `e2e discussion ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Creates an Ad hoc one-off task as Asha, owned by Asha, and returns its id.
async function createAshaTask(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, asha.userName),
    data: { kind: "task", title, owner: await findMemberId(request, asha.memberName), goalId: "_adhoc", actType: "c_blog" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Makes the given members helpers of an item, as Asha (its owner).
async function setHelpers(request: APIRequestContext, itemId: number, helpers: number[]) {
  const response = await request.patch(`/api/items/${itemId}`, { headers: await headersFor(request, asha.userName), data: { helpers } });
  expect(response.status(), await response.text()).toBe(200);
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

// Creates a request as Asha and returns its id.
async function createRequest(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Posts a comment through the API as the given user and returns it.
async function postComment(request: APIRequestContext, userName: string, type: RecordType, id: number, text: string): Promise<StoredComment> {
  const response = await request.post("/api/comments", { headers: await headersFor(request, userName), data: { ref: { type, id }, text } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Lists a record's stored comments as Asha, newest first.
async function listComments(request: APIRequestContext, type: RecordType, id: number): Promise<StoredComment[]> {
  const response = await request.get(`/api/comments?type=${type}&id=${id}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// Signs in and opens a record's drawer from its #item-, #goal- or #request- link, then waits for its Discussion.
async function openRecord(page: Page, userName: string, type: RecordType, id: number) {
  const prefix = { items: "item", goals: "goal", requests: "request" }[type];
  await signInAs(page, userName, `/#${prefix}-${id}`);
  await expect(discussionHeading(page)).toBeVisible();
}

// The open drawer: the dialog that holds the Discussion section.
function drawer(page: Page) {
  return page.getByRole("dialog").filter({ has: page.getByRole("heading", { name: labels.discussionHeading }) });
}

// The "Discussion <n>" heading.
function discussionHeading(page: Page) {
  return drawer(page).getByRole("heading", { name: labels.discussionHeading });
}

// The Comment field of the composer.
function commentField(page: Page) {
  return drawer(page).getByLabel(labels.commentField, { exact: true });
}

// The comment in the list that shows the given text.
function commentEntry(page: Page, text: string) {
  return drawer(page).getByRole("listitem").filter({ hasText: text });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The "Delete this comment?" confirm box.
function confirmBox(page: Page) {
  return page.getByRole("dialog", { name: labels.confirmHeading });
}

// Runs a step and waits up to 5 seconds for the POST /api/comments it sends, then returns the answer's status.
async function waitForPost(page: Page, step: () => Promise<void>) {
  const posted = page.waitForResponse((response) => response.request().method() === "POST" && response.url().endsWith("/api/comments"), {
    timeout: 5000,
  });
  await step();
  return (await posted).status();
}

test.afterEach(async ({ page }) => {
  await page.close();
});

test.describe("Posting a comment (F17)", () => {
  test("the composer shows the placeholder, the hint and a count of 0", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("composer"));
    await openRecord(page, asha.userName, "items", itemId);

    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*0$/);
    await expect(commentField(page)).toHaveAttribute("placeholder", messages.placeholder);
    await expect(drawer(page).getByText(messages.hint)).toBeVisible();
  });

  test("Post comment on an item shows the comment, the toast and a count of 1", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("item post"));
    await openRecord(page, asha.userName, "items", itemId);

    await commentField(page).fill("First thoughts on the item");
    const status = await waitForPost(page, () => drawer(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(commentField(page)).toHaveValue("");
    await expect(commentEntry(page, "First thoughts on the item")).toContainText(asha.memberName);
    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*1$/);
    expect((await listComments(request, "items", itemId)).map((comment) => comment.text)).toEqual(["First thoughts on the item"]);
  });

  test("Ctrl+Enter in the Comment field posts on a goal", async ({ page, request }) => {
    const goalId = await createGoal(request, uniqueTitle("goal post"));
    await openRecord(page, manu.userName, "goals", goalId);

    await commentField(page).fill("Goal looks on track");
    const status = await waitForPost(page, () => commentField(page).press("Control+Enter"));

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(commentEntry(page, "Goal looks on track")).toBeVisible();
    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*1$/);
    expect((await listComments(request, "goals", goalId)).map((comment) => comment.text)).toEqual(["Goal looks on track"]);
  });

  test("Cmd+Enter in the Comment field posts on a request", async ({ page, request }) => {
    const requestId = await createRequest(request, uniqueTitle("request post"));
    await openRecord(page, asha.userName, "requests", requestId);

    await commentField(page).fill("Need the brief by Friday");
    const status = await waitForPost(page, () => commentField(page).press("Meta+Enter"));

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(commentEntry(page, "Need the brief by Friday")).toBeVisible();
    expect((await listComments(request, "requests", requestId)).map((comment) => comment.text)).toEqual(["Need the brief by Friday"]);
  });

  test("Post comment with an empty field sends nothing", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("empty"));
    await openRecord(page, asha.userName, "items", itemId);
    let posts = 0;
    page.on("request", (sent) => {
      if (sent.method() === "POST" && sent.url().endsWith("/api/comments")) posts += 1;
    });

    await commentField(page).fill("   ");
    await drawer(page).getByRole("button", { name: labels.postButton }).click();
    await commentField(page).press("Control+Enter");

    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*0$/);
    expect(posts).toBe(0);
    expect(await listComments(request, "items", itemId)).toEqual([]);
  });

  test("comments are listed newest first", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("order"));
    await postComment(request, asha.userName, "items", itemId, "Older comment");
    await postComment(request, asha.userName, "items", itemId, "Newer comment");
    await openRecord(page, asha.userName, "items", itemId);

    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*2$/);
    const newer = await commentEntry(page, "Newer comment").boundingBox();
    const older = await commentEntry(page, "Older comment").boundingBox();
    expect(newer!.y).toBeLessThan(older!.y);
  });

  test("a refused post shows the server message and keeps the text", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("refused"));
    await openRecord(page, asha.userName, "items", itemId);
    const deleted = await request.delete(`/api/items/${itemId}`, { headers: await headersFor(request, asha.userName) });
    expect(deleted.status(), await deleted.text()).toBe(200);

    await commentField(page).fill("Too late for this one");
    const status = await waitForPost(page, () => drawer(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(404);
    await expect(toast(page, messages.itemNotFound)).toBeVisible();
    await expect(commentField(page)).toHaveValue("Too late for this one");
  });
});

test.describe("Mentions in a comment (F17, F52)", () => {
  test("an @mention picked with the picker shows as the name and is stored as the member id", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("mention"));
    const miraId = await findMemberId(request, mira.memberName);
    await openRecord(page, asha.userName, "items", itemId);

    await commentField(page).click();
    await page.keyboard.type("Please check @Mi");
    await page.getByRole("listbox", { name: labels.mentionPicker }).getByRole("option", { name: mira.memberName }).click();
    const status = await waitForPost(page, () => drawer(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(commentEntry(page, "Please check")).toContainText(`Please check @${mira.memberName}`);
    await expect(commentEntry(page, "Please check")).not.toContainText("@{");
    const [stored] = await listComments(request, "items", itemId);
    expect(stored.text.trimEnd()).toBe(`Please check @{${miraId}}`);
    expect(stored.mentions).toEqual([miraId]);
  });
});

test.describe("Commenting on work that is view-only (F17, F20)", () => {
  test("a member can comment on someone else's item, which opens view-only", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("view only"));
    await openRecord(page, mira.userName, "items", itemId);
    await expect(drawer(page).getByText(messages.viewOnly)).toBeVisible();

    await commentField(page).fill("Can I help with this?");
    const status = await waitForPost(page, () => drawer(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(commentEntry(page, "Can I help with this?")).toContainText(mira.memberName);
  });

  test("a helper can comment on the item they help with", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("helper"));
    await setHelpers(request, itemId, [await findMemberId(request, mira.memberName)]);
    await openRecord(page, mira.userName, "items", itemId);

    await commentField(page).fill("Helper update: draft is ready");
    const status = await waitForPost(page, () => drawer(page).getByRole("button", { name: labels.postButton }).click());

    expect(status).toBe(201);
    await expect(commentEntry(page, "Helper update: draft is ready")).toContainText(mira.memberName);
  });
});

test.describe("Deleting a comment (F17, decision 4)", () => {
  test("the author deletes her own comment after confirming", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("own delete"));
    await postComment(request, mira.userName, "items", itemId, "Mira's note to remove");
    await openRecord(page, mira.userName, "items", itemId);

    await commentEntry(page, "Mira's note to remove").getByRole("button", { name: labels.deleteButton }).click();
    await expect(confirmBox(page)).toContainText(messages.confirmText);
    await confirmBox(page).getByRole("button", { name: labels.deleteButton }).click();

    await expect(commentEntry(page, "Mira's note to remove")).toHaveCount(0);
    await expect(discussionHeading(page)).toHaveAccessibleName(/^Discussion\s*0$/);
    expect(await listComments(request, "items", itemId)).toEqual([]);
  });

  test("Cancel in the confirm keeps the comment", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("cancel delete"));
    await postComment(request, asha.userName, "items", itemId, "Keep this one");
    await openRecord(page, asha.userName, "items", itemId);

    await commentEntry(page, "Keep this one").getByRole("button", { name: labels.deleteButton }).click();
    await confirmBox(page).getByRole("button", { name: labels.cancelButton }).click();

    await expect(confirmBox(page)).toHaveCount(0);
    await expect(commentEntry(page, "Keep this one")).toBeVisible();
    expect(await listComments(request, "items", itemId)).toHaveLength(1);
  });

  test("an admin sees Delete on another member's comment and can delete it", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("admin delete"));
    await postComment(request, mira.userName, "items", itemId, "Mira's comment for the admin");
    await openRecord(page, asha.userName, "items", itemId);

    await commentEntry(page, "Mira's comment for the admin").getByRole("button", { name: labels.deleteButton }).click();
    await confirmBox(page).getByRole("button", { name: labels.deleteButton }).click();

    await expect(commentEntry(page, "Mira's comment for the admin")).toHaveCount(0);
    expect(await listComments(request, "items", itemId)).toEqual([]);
  });

  test("a member does not see Delete on another person's comment", async ({ page, request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("no delete"));
    await postComment(request, asha.userName, "items", itemId, "Asha's comment Mira cannot delete");
    await openRecord(page, mira.userName, "items", itemId);

    await expect(commentEntry(page, "Asha's comment Mira cannot delete")).toBeVisible();
    await expect(commentEntry(page, "Asha's comment Mira cannot delete").getByRole("button", { name: labels.deleteButton })).toHaveCount(0);
  });

  test("the server refuses a member deleting another person's comment", async ({ request }) => {
    const itemId = await createAshaTask(request, uniqueTitle("api refuse"));
    const comment = await postComment(request, asha.userName, "items", itemId, "Asha's comment the API protects");

    const response = await request.delete(`/api/comments/${comment.id}`, { headers: await headersFor(request, mira.userName) });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.deleteRefused);
    expect(await listComments(request, "items", itemId)).toHaveLength(1);
  });
});
