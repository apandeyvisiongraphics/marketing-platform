import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2b: Review and dates (SPEC F5, F19 and the Review queue menu badge of F58; section 2.1 row 2b; Q34, Q54).
 *
 * Expected behaviour, recorded from legacy/marketing-desk.html run with an in-memory stand-in for
 * Claude's runtime (window.claude); line numbers refer to the legacy file.
 *
 * Submit for review (F5; reviewSec line 1948, ACT.askreview line 1954, submitReview line 3702, wrappers 3721 and 4300)
 * - The drawer "Review" section has a box "What should the reviewer check? (optional)" and "Submit for review".
 *   Submitting saves status review, reviewAsk, reviewAt, reviewBy, the history line "Sent for review", toasts
 *   "Sent for review" and notifies every admin and ops member ("submitted for review: <title> · <ask>").
 *   Reviewers notified on submit: checked in server tests until slice 7.
 * - While waiting, the section reads "Waiting for review: <ask>" ("Waiting for review." with no ask) and the
 *   Submit box is gone. A member sees no approve buttons there.
 * - "↑ Submit" in My work on an item already waiting toasts "Already waiting for review." and writes nothing.
 *   From My work the toast is "Submitted for review. Priyanka or Amit approves it." (line 3707).
 * - With no activity type: "Set the activity type first (in the card, under Output). Every card needs one."
 *
 * Approve & close (ACT.approve line 1955, ACT.rvok line 2962, afterDone line 3710)
 * - Admin and ops see "Note for the owner (needed to send back)", "Approve & close" and "Send back".
 *   The note is optional. Saves status done, doneAt, approvedAt, approvedBy, reviewNote; history "Approved"
 *   or "Approved: <note>"; owner notified "approved: <title> · <note>". Drawer toast "Approved and closed";
 *   Review queue toast "Approved <title>" with Undo, and the queue also notifies the submitter.
 *   Owner notified with the approval note: checked in server tests until slice 7.
 *
 * Send back (ACT.sendback line 1956, ACT.rvback line 2963)
 * - An empty note is refused: "Add a note so the owner knows what to change." (the queue also focuses the box).
 * - Saves status revise and reviewNote, history "Revision required: <note>", adds the comment
 *   "Review: <note>" (which notifies the owner) and toasts "Sent back to <owner>".
 *   The "Review: <note>" comment: checked in server tests until slice 7.
 *
 * Review queue page (VIEWR.review line 2948; menu count lines 1501 and 4995)
 * - Header "APPROVALS" / "Review queue" / "<n> items waiting for review." plus, for admin and ops,
 *   "Approve to close, or send back with a note (Revision required)."; for members "Operations (Priyanka) or
 *   Amit approves, or sends back with a note." With none: "Nothing waiting for review." and an empty panel
 *   "Nothing to review".
 * - One card per waiting item, oldest first: title, kind, "<who> sent this <time>: <ask>", files and links
 *   or "No files or links attached.", then (admin and ops) "Note (needed to send back)", "Approve & close",
 *   "Send back", "Open"; members get only "Open".
 * - Side panel "Reviewed in the last 14 days <count>": rows "<title>" / "<history line>" / time, or
 *   "No reviews yet.". It matches /^(Approved|Sent back)/ but send back writes "Revision required: …", so a
 *   sent-back item never showed (seen). Our platform shows sent-back items (Q34).
 * - The "Review queue" menu item shows the number waiting; plain for admins, amber for everyone else.
 *
 * Changing a due date with `dates` (dueChange line 3421; drawer CHG.fld line 1811, quick dates line 1820)
 * - Changing a due date that already has a value (field, quick date, board or timeline) opens
 *   "Change the due date": "<title>", "<old> → <new> (later|earlier)", "Reason (required)", "The date gets a
 *   light red|green marker until the task is closed, and the change shows in the weekly report.", "Cancel",
 *   "Change date". No reason: "Add a reason for the new date." Cancel keeps the old date.
 * - Saves due, dueOrig (the first due) and a dueHist entry {from, to, by, at, reason}; history
 *   "Due moved Dec 20 → Dec 28: <reason>"; toast "Due date changed"; the owner (when not me) is notified
 *   "moved the due date of <title> to <date>: <reason>".
 *   Owner notified of a moved due date: checked in server tests until slice 7.
 * - The drawer gets "Due date changes" rows "<from> → <to> · <who> · <day>" / reason, tinted red (later) or
 *   green (earlier). The card marker of dueTxt (line 1592) is not drawn in practice: the vg-kit cards
 *   replace it, so a moved date shows no colour on cards (seen).
 *
 * Without `dates` (line 3807, dueReqSec line 3821, drok line 3826, drno line 3831, checks line 4205)
 * - The owner gets "Request a new due date" (publish date: "Request a new publish date"): same text block,
 *   "Reason (required)", "Priyanka or Amit approves or declines. The date stays as it is until then.",
 *   "Cancel", "Send request". Saves dueReq, history "Due date change requested: …"; toast
 *   "Request sent to Priyanka and Amit"; admin and ops notified. The date stays.
 *   Approvers notified of a date request: checked in server tests until slice 7.
 * - The drawer shows "Date change requested: <from> → <to> · <who> · <day>" and the reason, then
 *   "Waiting for Priyanka or Amit." for the requester, or "Approve new date" and "Decline" for `dates`.
 * - Approve: due, dueOrig, dueHist (with approvedBy), dueReq cleared; toast "New due date approved";
 *   requester notified "approved your new due date <date> for <title>".
 * - Decline opens "Decline the date change": "<title> stays due <date>.", "Note for <requester>" (Optional),
 *   "Cancel", "Decline". Clears dueReq; history "Date change to <date> declined: <note>"; toast "Declined";
 *   requester notified "declined moving <title> to <date>: <note>".
 *   Requester notified with the decline note: checked in server tests until slice 7.
 *
 * Not tested yet:
 * - Activity type required before submitting: the create route already requires one, and no route clears it.
 * - Content stage (submitted, approved, revise) and the linked request moving to Delivered: content pieces
 *   are slice 2c and requests slice 5.
 * - Publish date and milestone date changes: publish date has no drawer field yet, milestones are slice 2c.
 * - Timeline, calendar and board drags: slices 4 and Wave 2.
 * - The amber colour of the menu count for non-admins: only a colour, no text to check.
 * - The red (later) or green (earlier) tint of a due date change: only a colour. The tests check the
 *   "Due date changes" rows by their text (dates, who, reason) instead.
 *
 * Test data: there is no delete route yet, so the items these tests make stay. Every item gets a unique title.
 */

// The screen labels these tests assume. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  reviewQueueLink: "Review queue",
  drawer: "Edit",
  dueField: "Due",
  reviewAskField: "What should the reviewer check? (optional)",
  submitButton: "Submit for review",
  reviewNoteField: "Note for the owner (needed to send back)",
  approveButton: "Approve & close",
  sendBackButton: "Send back",
  queueNoteField: "Note (needed to send back)",
  openButton: "Open",
  recentlyReviewed: "Reviewed in the last 14 days",
  changeDueDialog: "Change the due date",
  requestDueDialog: "Request a new due date",
  reasonField: "Reason (required)",
  changeDateButton: "Change date",
  sendRequestButton: "Send request",
  cancelButton: "Cancel",
  dueChanges: "Due date changes",
  approveDateButton: "Approve new date",
  declineButton: "Decline",
  declineDialog: "Decline the date change",
  declineNoteField: "Note for Mira",
};

// The legacy texts these tests expect (toasts, hints and refusals), with their legacy lines.
const messages = {
  sentForReview: "Sent for review",
  alreadyWaiting: "Already waiting for review.",
  blankSendBackNote: "note: Add a note so the owner knows what to change.",
  approvedAndClosed: "Approved and closed",
  noteNeeded: "Add a note so the owner knows what to change.",
  sentBackToMira: "Sent back to Mira",
  reasonNeeded: "Add a reason for the new date.",
  dueChanged: "Due date changed",
  requestSent: "Request sent to Priyanka and Amit",
  waitingForApprover: "Waiting for Priyanka or Amit.",
  dateApproved: "New due date approved",
  declined: "Declined",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const manu = { userName: "Manu Manager", memberName: "Manu" };
const mira = { userName: "Mira Member", memberName: "Mira" };

// The due dates the tests use: a first date, one a week later and one a week earlier.
const firstDue = "2027-03-10";
const laterDue = "2027-03-17";
const earlierDue = "2027-03-03";

type DueChange = { from: string; to: string; reason: string; by: number; approvedBy: number | null };
type DueRequest = { from: string; to: string; reason: string; by: number };
type StoredItem = {
  title: string; status: string; reviewAsk: string; reviewNote: string; reviewBy: number | null; approvedBy: number | null;
  due: string | null; dueOrig: string | null; dueHist: DueChange[]; dueReq: DueRequest | null;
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

// Finds a dev member's team member id by first name.
async function findMemberId(request: APIRequestContext, memberName: string): Promise<number> {
  const members: { id: number; name: string }[] = await (await request.get("/api/members", { headers: await headersFor(request, asha.userName) })).json();
  return members.find((member) => member.name === memberName)!.id;
}

// Sends a POST to the API as a seeded user and returns the response.
async function postAs(request: APIRequestContext, userName: string, path: string, data: object = {}) {
  return request.post(path, { headers: await headersFor(request, userName), data });
}

// Creates one of Mira's own one-off tasks with a due date, through the API as Mira.
async function createMirasTask(request: APIRequestContext, title: string) {
  const response = await postAs(request, mira.userName, "/api/items", {
    kind: "task", title, owner: await findMemberId(request, mira.memberName), goalId: "_adhoc", actType: "c_blog", due: firstDue,
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: number };
}

// Creates one of Mira's tasks and submits it for review as Mira, with what the reviewer should check.
async function createTaskWaitingForReview(request: APIRequestContext, title: string, ask = "") {
  const item = await createMirasTask(request, title);
  expect((await postAs(request, mira.userName, `/api/items/${item.id}/submit-review`, { ask })).status()).toBe(200);
  return item;
}

// Creates one of Mira's tasks with a pending request to move its due date a week later.
async function createTaskWithDateRequest(request: APIRequestContext, title: string) {
  const item = await createMirasTask(request, title);
  const response = await postAs(request, mira.userName, `/api/items/${item.id}/date-change`, { field: "due", to: laterDue, reason: "Waiting on photos" });
  expect(response.status()).toBe(200);
  return item;
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Shows a "YYYY-MM-DD" day as the screen does, like legacy fmtD: "Mar 10", with the year when it is not this year.
function shownDay(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const showYear = year !== new Date().getFullYear();
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", ...(showYear && { year: "numeric" }) });
}

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast that shows the result of the last action.
function toast(page: Page) {
  return page.getByRole("status");
}

// Types a new date into the drawer's Due field and then blurs the field, which is when the drawer saves it.
// Pressing Tab is not enough: in Chromium, Tab moves between the date's segments and focus stays in the field.
async function typeNewDue(page: Page, day: string) {
  const due = drawer(page).getByLabel(labels.dueField, { exact: true });
  await due.fill(day);
  await due.blur();
}

// Opens the Review queue page from the main menu.
async function openReviewQueue(page: Page) {
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: new RegExp(`^${labels.reviewQueueLink}`) }).click();
}

// The Review queue card of one waiting item.
function queueCard(page: Page, title: string) {
  return page.getByRole("article", { name: title });
}

test.describe("Review (F5)", () => {
  test("a member submits her item for review with what the reviewer should check", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("submit with ask"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await drawer(page).getByLabel(labels.reviewAskField).fill("Check the links");
    await drawer(page).getByRole("button", { name: labels.submitButton }).click();

    await expect(toast(page)).toHaveText(messages.sentForReview);
    await expect(drawer(page).getByText("Waiting for review: Check the links")).toBeVisible();
    const stored = await readItem(request, item.id);
    expect(stored.status).toBe("review");
    expect(stored.reviewAsk).toBe("Check the links");
    expect(stored.reviewBy).toBe(await findMemberId(request, mira.memberName));
  });

  test("submitting for review without saying what to check is allowed", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("submit without ask"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await drawer(page).getByRole("button", { name: labels.submitButton }).click();

    await expect(drawer(page).getByText("Waiting for review.")).toBeVisible();
    expect((await readItem(request, item.id)).status).toBe("review");
  });

  test("submitting an item that is already waiting is refused with Already waiting for review.", async ({ request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("already waiting"));

    const response = await postAs(request, mira.userName, `/api/items/${item.id}/submit-review`, { ask: "again" });

    expect(response.status()).toBe(409);
    expect((await response.json()).error).toBe(messages.alreadyWaiting);
  });

  test("a member sees no Approve & close or Send back on her item waiting for review", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("member waits"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await expect(drawer(page).getByText("Waiting for review.")).toBeVisible();
    await expect(drawer(page).getByRole("button", { name: labels.approveButton })).toHaveCount(0);
    await expect(drawer(page).getByRole("button", { name: labels.sendBackButton })).toHaveCount(0);
  });

  test("an ops member approves and closes without a note", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("approve no note"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByRole("button", { name: labels.approveButton }).click();

    await expect(toast(page)).toHaveText(messages.approvedAndClosed);
    const stored = await readItem(request, item.id);
    expect(stored.status).toBe("done");
    expect(stored.approvedBy).toBe(await findMemberId(request, manu.memberName));
  });

  test("an approval note is saved", async ({ page, request }) => {
    const title = uniqueTitle("approve with note");
    const item = await createTaskWaitingForReview(request, title);
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByLabel(labels.reviewNoteField).fill("Looks good");
    await drawer(page).getByRole("button", { name: labels.approveButton }).click();

    await expect(toast(page)).toHaveText(messages.approvedAndClosed);
    expect((await readItem(request, item.id)).reviewNote).toBe("Looks good");
  });

  test("a member cannot approve through the API", async ({ request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("member approve"));

    const response = await postAs(request, mira.userName, `/api/items/${item.id}/approve`, {});

    expect(response.status()).toBe(403);
    expect((await readItem(request, item.id)).status).toBe("review");
  });

  test("Send back without a note is refused and the item stays waiting", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("send back no note"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByRole("button", { name: labels.sendBackButton }).click();

    await expect(toast(page)).toHaveText(messages.noteNeeded);
    expect((await readItem(request, item.id)).status).toBe("review");
  });

  test("the server refuses a send back with an empty note", async ({ request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("send back empty"));

    const response = await postAs(request, manu.userName, `/api/items/${item.id}/send-back`, { note: " " });

    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe(messages.blankSendBackNote);
  });

  test("Send back with a note sets Revision required", async ({ page, request }) => {
    const item = await createTaskWaitingForReview(request, uniqueTitle("send back"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByLabel(labels.reviewNoteField).fill("Fix the headline");
    await drawer(page).getByRole("button", { name: labels.sendBackButton }).click();

    await expect(toast(page)).toHaveText(messages.sentBackToMira);
    const stored = await readItem(request, item.id);
    expect(stored.status).toBe("revise");
    expect(stored.reviewNote).toBe("Fix the headline");
  });

});

test.describe("Review queue page (F5, F58)", () => {
  test("the queue shows who sent an item and what to check", async ({ page, request }) => {
    const title = uniqueTitle("queue card");
    await createTaskWaitingForReview(request, title, "Check the headline");
    await signInAs(page, manu.userName);

    await openReviewQueue(page);

    await expect(page.getByRole("heading", { name: labels.reviewQueueLink, exact: true })).toBeVisible();
    await expect(queueCard(page, title)).toContainText("Mira sent this");
    await expect(queueCard(page, title)).toContainText("Check the headline");
  });

  test("an ops member approves from the queue and the item moves to Reviewed in the last 14 days", async ({ page, request }) => {
    const title = uniqueTitle("queue approve");
    await createTaskWaitingForReview(request, title);
    await signInAs(page, manu.userName);
    await openReviewQueue(page);

    await queueCard(page, title).getByRole("button", { name: labels.approveButton }).click();

    await expect(toast(page)).toContainText(`Approved ${title}`);
    await expect(queueCard(page, title)).toHaveCount(0);
    await expect(page.getByRole("region", { name: labels.recentlyReviewed })).toContainText(title);
  });

  test("a sent-back item shows in Reviewed in the last 14 days", async ({ page, request }) => {
    const title = uniqueTitle("queue sent back");
    const item = await createTaskWaitingForReview(request, title);
    expect((await postAs(request, manu.userName, `/api/items/${item.id}/send-back`, { note: "Redo the intro" })).status()).toBe(200);
    await signInAs(page, manu.userName);

    await openReviewQueue(page);

    await expect(page.getByRole("region", { name: labels.recentlyReviewed })).toContainText(title);
  });

  test("Send back from the queue without a note is refused", async ({ page, request }) => {
    const title = uniqueTitle("queue no note");
    const item = await createTaskWaitingForReview(request, title);
    await signInAs(page, manu.userName);
    await openReviewQueue(page);

    await queueCard(page, title).getByRole("button", { name: labels.sendBackButton }).click();

    await expect(toast(page)).toHaveText(messages.noteNeeded);
    await expect(queueCard(page, title).getByLabel(labels.queueNoteField)).toBeFocused();
    expect((await readItem(request, item.id)).status).toBe("review");
  });

  test("a member sees the queue with Open only", async ({ page, request }) => {
    const title = uniqueTitle("queue member");
    await createTaskWaitingForReview(request, title);
    await signInAs(page, mira.userName);

    await openReviewQueue(page);

    await expect(queueCard(page, title).getByRole("button", { name: labels.openButton })).toBeVisible();
    await expect(queueCard(page, title).getByRole("button", { name: labels.approveButton })).toHaveCount(0);
  });

  test("the Review queue menu item shows how many items are waiting", async ({ page, request }) => {
    await createTaskWaitingForReview(request, uniqueTitle("menu count"));
    const items: { status: string; archived: boolean }[] = await (await request.get("/api/items", { headers: await headersFor(request, asha.userName) })).json();
    const waiting = items.filter((item) => item.status === "review" && !item.archived).length;

    await signInAs(page, asha.userName);

    const link = page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: new RegExp(`^${labels.reviewQueueLink}`) });
    await expect(link).toHaveText(new RegExp(`^\\s*${labels.reviewQueueLink}\\s*${waiting}\\s*$`));
  });
});

test.describe("Changing a due date with the dates permission (F19)", () => {
  test("a new due date asks for a reason and says it is later", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("change asks reason"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await typeNewDue(page, laterDue);

    const dialog = page.getByRole("dialog", { name: labels.changeDueDialog });
    await expect(dialog).toContainText("(later)");
    await expect(dialog).toContainText("light red marker");
  });

  test("Change date without a reason is refused", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("change no reason"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);
    await typeNewDue(page, laterDue);

    await page.getByRole("dialog", { name: labels.changeDueDialog }).getByRole("button", { name: labels.changeDateButton }).click();

    await expect(toast(page)).toHaveText(messages.reasonNeeded);
    expect((await readItem(request, item.id)).due).toBe(firstDue);
  });

  test("Cancel keeps the old due date", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("change cancel"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);
    await typeNewDue(page, laterDue);

    await page.getByRole("dialog", { name: labels.changeDueDialog }).getByRole("button", { name: labels.cancelButton }).click();

    await expect(drawer(page).getByLabel(labels.dueField, { exact: true })).toHaveValue(firstDue);
    expect((await readItem(request, item.id)).due).toBe(firstDue);
  });

  test("a due date moved with a reason is saved with the first date and the change", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("change saved"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);
    await typeNewDue(page, laterDue);

    const dialog = page.getByRole("dialog", { name: labels.changeDueDialog });
    await dialog.getByLabel(labels.reasonField).fill("Client moved launch");
    await dialog.getByRole("button", { name: labels.changeDateButton }).click();

    await expect(toast(page)).toHaveText(messages.dueChanged);
    const stored = await readItem(request, item.id);
    expect(stored.due).toBe(laterDue);
    expect(stored.dueOrig).toBe(firstDue);
    expect(stored.dueHist).toMatchObject([{ from: firstDue, to: laterDue, reason: "Client moved launch" }]);
  });

  test("a later due date is listed under Due date changes with the dates, who moved it and the reason", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("marked later"));
    expect((await postAs(request, manu.userName, `/api/items/${item.id}/date-change`, { field: "due", to: laterDue, reason: "Client moved launch" })).status()).toBe(200);

    await signInAs(page, manu.userName, `/#item-${item.id}`);

    const changes = drawer(page).getByRole("region", { name: labels.dueChanges });
    await expect(changes).toContainText(`${shownDay(firstDue)} → ${shownDay(laterDue)}`);
    await expect(changes).toContainText(manu.memberName);
    await expect(changes).toContainText("Client moved launch");
  });

  test("an earlier due date is listed under Due date changes with its reason", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("marked earlier"));
    expect((await postAs(request, manu.userName, `/api/items/${item.id}/date-change`, { field: "due", to: earlierDue, reason: "Print slot freed up" })).status()).toBe(200);

    await signInAs(page, manu.userName, `/#item-${item.id}`);

    const changes = drawer(page).getByRole("region", { name: labels.dueChanges });
    await expect(changes).toContainText(`${shownDay(firstDue)} → ${shownDay(earlierDue)}`);
    await expect(changes).toContainText("Print slot freed up");
  });

  test("an approver's date change through the API is applied at once", async ({ request }) => {
    const item = await createMirasTask(request, uniqueTitle("applied at once"));

    const response = await postAs(request, manu.userName, `/api/items/${item.id}/date-change`, { field: "due", to: laterDue, reason: "Client moved launch" });

    expect(response.status()).toBe(200);
    expect((await response.json()).applied).toBe(true);
    expect((await readItem(request, item.id)).due).toBe(laterDue);
  });
});

test.describe("Requesting a new due date without the dates permission (F19)", () => {
  test("a member changing her due date gets Request a new due date", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("request modal"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await typeNewDue(page, laterDue);

    await expect(page.getByRole("dialog", { name: labels.requestDueDialog })).toContainText("(later)");
  });

  test("a sent request keeps the date and waits for an approver", async ({ page, request }) => {
    const item = await createMirasTask(request, uniqueTitle("request sent"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);
    await typeNewDue(page, laterDue);

    const dialog = page.getByRole("dialog", { name: labels.requestDueDialog });
    await dialog.getByLabel(labels.reasonField).fill("Waiting on copy");
    await dialog.getByRole("button", { name: labels.sendRequestButton }).click();

    await expect(toast(page)).toHaveText(messages.requestSent);
    await expect(drawer(page).getByText(messages.waitingForApprover)).toBeVisible();
    const stored = await readItem(request, item.id);
    expect(stored.due).toBe(firstDue);
    expect(stored.dueReq).toMatchObject({ from: firstDue, to: laterDue, reason: "Waiting on copy" });
  });

  test("the server refuses a member's direct due date change", async ({ request }) => {
    const item = await createMirasTask(request, uniqueTitle("direct refused"));

    const response = await request.patch(`/api/items/${item.id}`, { headers: await headersFor(request, mira.userName), data: { due: laterDue } });

    expect(response.status()).toBe(409);
    expect((await readItem(request, item.id)).due).toBe(firstDue);
  });

  test("a member cannot approve her own date request", async ({ request }) => {
    const item = await createTaskWithDateRequest(request, uniqueTitle("member approves own"));

    const response = await postAs(request, mira.userName, `/api/items/${item.id}/date-request/approve`);

    expect(response.status()).toBe(403);
    expect((await readItem(request, item.id)).due).toBe(firstDue);
  });

  test("Approve new date moves the due date and clears the request", async ({ page, request }) => {
    const item = await createTaskWithDateRequest(request, uniqueTitle("request approved"));
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByRole("button", { name: labels.approveDateButton }).click();

    await expect(toast(page)).toHaveText(messages.dateApproved);
    const stored = await readItem(request, item.id);
    expect(stored.due).toBe(laterDue);
    expect(stored.dueOrig).toBe(firstDue);
    expect(stored.dueReq).toBeNull();
    expect(stored.dueHist).toMatchObject([{ from: firstDue, to: laterDue, reason: "Waiting on photos", approvedBy: await findMemberId(request, manu.memberName) }]);
  });

  test("Decline with a note keeps the date and clears the request", async ({ page, request }) => {
    const title = uniqueTitle("request declined");
    const item = await createTaskWithDateRequest(request, title);
    await signInAs(page, manu.userName, `/#item-${item.id}`);

    await drawer(page).getByRole("button", { name: labels.declineButton }).click();
    const dialog = page.getByRole("dialog", { name: labels.declineDialog });
    await dialog.getByLabel(labels.declineNoteField).fill("Keep the date");
    await dialog.getByRole("button", { name: labels.declineButton }).click();

    await expect(toast(page)).toHaveText(messages.declined);
    const stored = await readItem(request, item.id);
    expect(stored.due).toBe(firstDue);
    expect(stored.dueReq).toBeNull();
  });
});
