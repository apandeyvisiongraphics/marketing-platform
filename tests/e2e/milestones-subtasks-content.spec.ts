import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2c: Milestones, sub-tasks and content (SPEC F11, F12, F33 and the template picker of F2; section 2.1 row 2c; Q55).
 *
 * Expected behaviour, read from legacy/marketing-desk.html; line numbers refer to the legacy file.
 *
 * New project with a template (F2; newItem line 2008, nk-go line 2019, tplMilestones line 1871)
 * - "New project" has Template ("No template" or a template name), Start (today) and Due. With a template the
 *   project gets every template milestone dated start + its days, the template's work type when none is chosen,
 *   and, when Due is empty, a due date on the last milestone's day.
 *
 * Milestones (F11; msSec line 1858, actions lines 1865-1873)
 * - Rows: a "Done" checkbox, the name, the date and "Remove milestone" (×). Empty: "No milestones yet. Apply a
 *   template, add your own, or drag dots on the Timeline."
 * - Add row: "New milestone" (placeholder "New milestone (e.g. Go-live)"), "Milestone date", "Add"; Enter adds too.
 * - "Apply a template…" select ("Template") lists "<name> (<n> milestones)", then "Apply": adds the template's
 *   milestones next to the existing ones (spec section 7: it does not replace).
 * - "Date the undated milestones from the start date" shows only when the project has a start and an undated
 *   milestone; it dates each one start + its template days (or position × 7).
 * - Remove toasts "Milestone removed" with "Undo", which restores it.
 * - Progress: the Status section reads "Progress <n>% (from milestones)" (reviewRec line 3736): done / all.
 * - Without `dates`, changing a set milestone date opens "Request a new milestone date (<name>)" (askDate,
 *   lines 4159-4180) with "Reason (required)", "Cancel" and "Send request". No reason: "Add a reason for the new
 *   date."; sent: "Request sent to Priyanka and Amit" and a dueReq naming the milestone; Cancel puts the old date
 *   back. The server refuses a direct change with "Milestone dates move by request. Open the project and request
 *   a new date." (line 4216).
 *
 * Sub-tasks (F12; the final drawer version, line 4906, replaces subsSec line 1839)
 * - Heading "Sub-tasks <done>/<all> done". Each row: a handle "Drag to re-order: <text>", a tick button
 *   "Done: <text>" (aria-pressed; "Reopen: <text>" when done) and the text, which opens a "Sub-task" panel with
 *   "Sub-task" (the text), "Done", "Owner", "Due date" with quick "Today", "Friday", "Next week", and
 *   "Remove sub-task". Remove toasts "Sub-task removed" with "Undo".
 * - "New sub-task" ("Add a sub-task and press Enter") adds on Enter and keeps the focus there.
 * - ArrowUp / ArrowDown on a focused handle moves the sub-task and saves the new order (line 5291).
 *
 * Content (F33; drawer line 1926, setf checks lines 1824 and 3723, role checks line 4146)
 * - Section "Content (for the calendar and KPIs)": Content type, Channel, Publish date; with a content type also
 *   "Content stage" buttons Planned, In progress, Submitted, Revision required, Approved, Published, the field
 *   "Published link (needed to mark Published)" and "Actually published on".
 * - Published without a link: "Add the published link first, then mark it Published." and nothing changes.
 * - Published with a link fills "Actually published on" with today when it is empty.
 *   Our platform: the link must be http(s) (DECISIONS 2026-12-08, legacy accepts anything), today is India's day.
 *
 * Not tested yet:
 * - Re-order by dragging (only the arrow keys are tested), sub-task owner and its notification, renaming and
 *   re-dating a milestone as an approver, the timeline pop-up (slice 4), and a member publishing before approval
 *   (server tests cover it).
 *
 * Test data: there is no delete route yet, so the items these tests make stay. Every item gets a unique title.
 */

// The screen labels these tests assume. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  projectsLink: "Projects",
  newProjectButton: "+ Project",
  createDialog: "New project",
  titleField: "Title",
  goalField: "Goal",
  adHocGoal: "Ad hoc / business as usual",
  templateField: "Template",
  startField: "Start",
  dueField: "Due",
  activityTypeField: "Activity type",
  createButton: "Create and open",
  drawer: "Edit",
  milestonesSection: /^Milestones/,
  milestoneDone: "Done",
  milestoneName: "Milestone name",
  milestoneRowDate: "Date",
  removeMilestone: "Remove milestone",
  newMilestone: "New milestone",
  newMilestoneDate: "Milestone date",
  addButton: "Add",
  applyTemplatePicker: "Template",
  applyButton: "Apply",
  dateUndatedButton: "Date the undated milestones from the start date",
  subtasksSection: /^Sub-tasks/,
  newSubtask: "New sub-task",
  subtaskPanel: "Sub-task",
  subtaskText: "Sub-task",
  subtaskDue: "Due date",
  todayButton: "Today",
  removeSubtask: "Remove sub-task",
  contentSection: /^Content/,
  contentStageGroup: "Content stage",
  publishedLinkField: /^Published link/,
  publishedOnField: "Actually published on",
  undoButton: "Undo",
  requestMilestoneDialog: "Request a new milestone date (Outline)",
  reasonField: "Reason (required)",
  sendRequestButton: "Send request",
  cancelButton: "Cancel",
};

// The legacy texts these tests expect (toasts and refusals), with their legacy lines.
const messages = {
  milestoneRemoved: "Milestone removed",
  subtaskRemoved: "Sub-task removed",
  publishedLinkNeeded: "Add the published link first, then mark it Published.",
  httpLinkOnly: "Enter a link that starts with http:// or https://.",
  milestoneDateByRequest: "Milestone dates move by request. Open the project and request a new date.",
  reasonNeeded: "Add a reason for the new date.",
  requestSent: "Request sent to Priyanka and Amit",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

// The project start the tests use, and the seeded "Blog or case study" template's milestones as [name, days after start].
const projectStart = "2027-04-05";
const blogTemplate = { id: "blog", name: "Blog or case study", milestones: [["Outline", 0], ["Draft", 4], ["Review", 6], ["SEO check", 7], ["Publish", 8]] as const };

// The day a member tries to move the first milestone to, two weeks after the start.
const movedMilestoneDate = "2027-04-19";

type StoredMilestone = { id: number; name: string; date: string | null; done: boolean };
type StoredSubtask = { id: number; text: string; done: boolean; due: string | null };
type StoredItem = {
  due: string | null; template: string | null; milestones: StoredMilestone[]; subtasks: StoredSubtask[];
  cstage: string | null; publishedUrl: string | null; publishedOn: string | null;
  dueReq: { field: string; from: string; to: string; reason: string; by: number } | null;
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

// Creates an Ad hoc item through the API as a seeded user, owned by that user's own member, with any extra fields.
async function createOwnItem(request: APIRequestContext, user: { userName: string; memberName: string }, fields: object) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as { id: number } & StoredItem;
}

// Creates one of a user's projects with the given title and extra fields (start, templateId).
async function createProject(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}) {
  return createOwnItem(request, user, { kind: "project", title, ...fields });
}

// Creates one of Asha's one-off tasks with the given title and extra fields.
async function createAshasTask(request: APIRequestContext, title: string, fields: object = {}) {
  return createOwnItem(request, asha, { kind: "task", title, ...fields });
}

// Adds sub-tasks to an item through the API as Asha.
async function addSubtasks(request: APIRequestContext, itemId: number, texts: string[]) {
  const response = await request.post(`/api/items/${itemId}/subtasks`, { headers: await headersFor(request, asha.userName), data: { texts } });
  expect(response.status()).toBe(201);
}

// Adds one milestone to a project through the API as Asha.
async function addMilestone(request: APIRequestContext, itemId: number, name: string, date: string | null = null) {
  const response = await request.post(`/api/items/${itemId}/milestones`, { headers: await headersFor(request, asha.userName), data: { name, date } });
  expect(response.status()).toBe(201);
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Adds whole days to a "YYYY-MM-DD" day.
function addDays(day: string, days: number) {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

// Today's day in India, as the server dates "published on" and the quick Today button.
function todayInIndia() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

// The template's milestones as the server should store them for a project starting on the given day.
function blogMilestonesFrom(start: string) {
  return blogTemplate.milestones.map(([name, days]) => ({ name, date: addDays(start, days) }));
}

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast that shows the result of the last action.
function toast(page: Page) {
  return page.getByRole("status");
}

// The drawer's Milestones section.
function milestonesSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.milestonesSection });
}

// One milestone row, counted from the top (milestones are listed by date, undated last).
function milestoneRow(page: Page, position: number) {
  return milestonesSection(page).getByRole("listitem").nth(position);
}

// The drawer's Sub-tasks section.
function subtasksSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.subtasksSection });
}

// The panel that opens when a sub-task is clicked.
function subtaskPanel(page: Page) {
  return page.getByRole("dialog", { name: labels.subtaskPanel, exact: true });
}

// The drawer's Content section.
function contentSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.contentSection });
}

// Waits for the next answer to a request whose method and address match, and checks the server accepted it.
async function waitForSave(page: Page, method: string, addressPart: string) {
  const saved = await page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart));
  expect(saved.status()).toBeLessThan(300);
}

// Types a new date into the first milestone row and leaves the field, which is when the drawer saves it.
async function moveFirstMilestoneDate(page: Page, day: string) {
  const date = milestoneRow(page, 0).getByLabel(labels.milestoneRowDate, { exact: true });
  await date.fill(day);
  await date.blur();
}

// The "Request a new milestone date (Outline)" dialog a member gets for the first blog-template milestone.
function requestMilestoneDialog(page: Page) {
  return page.getByRole("dialog", { name: labels.requestMilestoneDialog });
}

// Opens a sub-task's panel by clicking its text in the list.
async function openSubtask(page: Page, text: string) {
  await subtasksSection(page).getByRole("button", { name: new RegExp(`^${text}`) }).click();
}

test.describe("New project from a template (F2)", () => {
  test("a project made with a template gets the template's milestones dated from the start and a due date on the last one", async ({ page, request }) => {
    const title = uniqueTitle("project from template");
    await signInAs(page, asha.userName);
    await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.projectsLink }).click();
    await page.getByRole("button", { name: labels.newProjectButton, exact: true }).click();

    const dialog = page.getByRole("dialog", { name: labels.createDialog });
    await dialog.getByLabel(labels.titleField).fill(title);
    await dialog.getByLabel(labels.goalField).selectOption({ label: labels.adHocGoal });
    await dialog.getByLabel(labels.templateField).selectOption({ label: blogTemplate.name });
    await dialog.getByLabel(labels.startField).fill(projectStart);
    await dialog.getByLabel(labels.activityTypeField).selectOption({ label: "Blog" });
    await dialog.getByRole("button", { name: labels.createButton }).click();

    await expect(milestonesSection(page).getByRole("listitem")).toHaveCount(blogTemplate.milestones.length);
    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneName)).toHaveValue("Outline");
    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneRowDate, { exact: true })).toHaveValue(projectStart);
    await expect(drawer(page).getByLabel(labels.dueField, { exact: true })).toHaveValue(addDays(projectStart, 8));
    const id = Number(page.url().match(/#item-(\d+)$/)![1]);
    const stored = await readItem(request, id);
    expect(stored.milestones).toMatchObject(blogMilestonesFrom(projectStart));
    expect(stored.template).toBe(blogTemplate.id);
  });
});

test.describe("Milestones (F11)", () => {
  test("an added milestone is saved with its name and date", async ({ page, request }) => {
    const item = await createProject(request, asha, uniqueTitle("add milestone"), { start: projectStart });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await milestonesSection(page).getByLabel(labels.newMilestone, { exact: true }).fill("Go-live");
    await milestonesSection(page).getByLabel(labels.newMilestoneDate, { exact: true }).fill("2027-05-01");
    const saved = waitForSave(page, "POST", "/milestones");
    await milestonesSection(page).getByRole("button", { name: labels.addButton, exact: true }).click();
    await saved;

    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneName)).toHaveValue("Go-live");
    expect((await readItem(request, item.id)).milestones).toMatchObject([{ name: "Go-live", date: "2027-05-01", done: false }]);
  });

  test("ticking a milestone done updates the project's progress", async ({ page, request }) => {
    const item = await createProject(request, asha, uniqueTitle("tick milestone"), { start: projectStart });
    await addMilestone(request, item.id, "Brief", "2027-04-06");
    await addMilestone(request, item.id, "Launch", "2027-04-20");
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const saved = waitForSave(page, "PATCH", "/milestones/");
    await milestoneRow(page, 0).getByRole("checkbox", { name: labels.milestoneDone }).check();
    await saved;

    await expect(drawer(page).getByText(/Progress 50% \(from milestones\)/)).toBeVisible();
    expect((await readItem(request, item.id)).milestones.map((milestone) => milestone.done)).toEqual([true, false]);
  });

  test("a removed milestone comes back with Undo", async ({ page, request }) => {
    const item = await createProject(request, asha, uniqueTitle("remove milestone"), { start: projectStart });
    await addMilestone(request, item.id, "Brief", "2027-04-06");
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await milestoneRow(page, 0).getByRole("button", { name: labels.removeMilestone }).click();
    await expect(toast(page)).toContainText(messages.milestoneRemoved);
    await expect.poll(async () => (await readItem(request, item.id)).milestones).toHaveLength(0);
    await toast(page).getByRole("button", { name: labels.undoButton }).click();

    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneName)).toHaveValue("Brief");
    await expect.poll(async () => (await readItem(request, item.id)).milestones.map((milestone) => milestone.name)).toEqual(["Brief"]);
  });

  test("applying a template adds its milestones next to the existing ones", async ({ page, request }) => {
    const item = await createProject(request, asha, uniqueTitle("apply template"), { start: projectStart });
    await addMilestone(request, item.id, "Kick-off call", "2027-04-01");
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await milestonesSection(page).getByLabel(labels.applyTemplatePicker, { exact: true }).selectOption({ label: `${blogTemplate.name} (5 milestones)` });
    const saved = waitForSave(page, "POST", "/milestones");
    await milestonesSection(page).getByRole("button", { name: labels.applyButton, exact: true }).click();
    await saved;

    await expect(milestonesSection(page).getByRole("listitem")).toHaveCount(6);
    expect((await readItem(request, item.id)).milestones).toMatchObject([{ name: "Kick-off call", date: "2027-04-01" }, ...blogMilestonesFrom(projectStart)]);
  });

  test("the undated milestones get their dates from the start date", async ({ page, request }) => {
    const item = await createProject(request, asha, uniqueTitle("date undated"), { templateId: blogTemplate.id });
    const startSet = await request.patch(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName), data: { start: projectStart } });
    expect(startSet.status()).toBe(200);
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const saved = waitForSave(page, "POST", "/milestones");
    await milestonesSection(page).getByRole("button", { name: labels.dateUndatedButton }).click();
    await saved;

    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneRowDate, { exact: true })).toHaveValue(projectStart);
    await expect(milestonesSection(page).getByRole("button", { name: labels.dateUndatedButton })).toHaveCount(0);
    expect((await readItem(request, item.id)).milestones).toMatchObject(blogMilestonesFrom(projectStart));
  });

  test("Cancel on a member's milestone date request puts the old date back", async ({ page, request }) => {
    const item = await createProject(request, mira, uniqueTitle("member milestone cancel"), { start: projectStart, templateId: blogTemplate.id });
    await signInAs(page, mira.userName, `/#item-${item.id}`);
    await moveFirstMilestoneDate(page, movedMilestoneDate);

    await requestMilestoneDialog(page).getByRole("button", { name: labels.cancelButton }).click();

    await expect(milestoneRow(page, 0).getByLabel(labels.milestoneRowDate, { exact: true })).toHaveValue(projectStart);
    const stored = await readItem(request, item.id);
    expect(stored.milestones[0]).toMatchObject({ name: "Outline", date: projectStart });
    expect(stored.dueReq).toBeNull();
  });

  test("a member's milestone date request without a reason is refused", async ({ page, request }) => {
    const item = await createProject(request, mira, uniqueTitle("member milestone no reason"), { start: projectStart, templateId: blogTemplate.id });
    await signInAs(page, mira.userName, `/#item-${item.id}`);
    await moveFirstMilestoneDate(page, movedMilestoneDate);

    await requestMilestoneDialog(page).getByRole("button", { name: labels.sendRequestButton }).click();

    await expect(toast(page)).toHaveText(messages.reasonNeeded);
    expect((await readItem(request, item.id)).dueReq).toBeNull();
  });

  test("a member's milestone date request with a reason is stored and the milestone keeps its date", async ({ page, request }) => {
    const item = await createProject(request, mira, uniqueTitle("member milestone request"), { start: projectStart, templateId: blogTemplate.id });
    await signInAs(page, mira.userName, `/#item-${item.id}`);
    await moveFirstMilestoneDate(page, movedMilestoneDate);

    const dialog = requestMilestoneDialog(page);
    await dialog.getByLabel(labels.reasonField).fill("Waiting on the client brief");
    await dialog.getByRole("button", { name: labels.sendRequestButton }).click();

    await expect(toast(page)).toHaveText(messages.requestSent);
    const stored = await readItem(request, item.id);
    expect(stored.milestones[0]).toMatchObject({ name: "Outline", date: projectStart });
    expect(stored.dueReq).toMatchObject({
      field: `ms:${item.milestones[0].id}`, from: projectStart, to: movedMilestoneDate, reason: "Waiting on the client brief", by: await findMemberId(request, mira.memberName),
    });
  });

  test("the server refuses a member's direct milestone date change", async ({ request }) => {
    const item = await createProject(request, mira, uniqueTitle("member milestone api"), { start: projectStart, templateId: blogTemplate.id });

    const response = await request.patch(`/api/items/${item.id}/milestones/${item.milestones[0].id}`, {
      headers: await headersFor(request, mira.userName),
      data: { date: "2027-04-20" },
    });

    expect(response.status()).toBe(409);
    expect((await response.json()).error).toBe(messages.milestoneDateByRequest);
  });
});

test.describe("Sub-tasks (F12)", () => {
  test("pressing Enter adds a sub-task and empties the box", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("add sub-task"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const newSubtask = subtasksSection(page).getByLabel(labels.newSubtask);
    await newSubtask.fill("Write the outline");
    const saved = waitForSave(page, "POST", "/subtasks");
    await newSubtask.press("Enter");
    await saved;

    await expect(newSubtask).toHaveValue("");
    await expect(subtasksSection(page).getByRole("button", { name: "Done: Write the outline" })).toBeVisible();
    expect((await readItem(request, item.id)).subtasks).toMatchObject([{ text: "Write the outline", done: false }]);
  });

  test("ticking a sub-task done counts it in the heading", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("tick sub-task"));
    await addSubtasks(request, item.id, ["Draft", "Proofread"]);
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const saved = waitForSave(page, "PATCH", "/subtasks/");
    await subtasksSection(page).getByRole("button", { name: "Done: Draft" }).click();
    await saved;

    await expect(subtasksSection(page).getByRole("button", { name: "Reopen: Draft" })).toHaveAttribute("aria-pressed", "true");
    await expect(subtasksSection(page)).toContainText("1/2 done");
    expect((await readItem(request, item.id)).subtasks.find((subtask) => subtask.text === "Draft")!.done).toBe(true);
  });

  test("a renamed sub-task keeps its new text", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("rename sub-task"));
    await addSubtasks(request, item.id, ["Draft"]);
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await openSubtask(page, "Draft");

    const text = subtaskPanel(page).getByLabel(labels.subtaskText, { exact: true });
    await text.fill("Draft the intro");
    const saved = waitForSave(page, "PATCH", "/subtasks/");
    await text.blur();
    await saved;

    expect((await readItem(request, item.id)).subtasks.map((subtask) => subtask.text)).toEqual(["Draft the intro"]);
  });

  test("the quick Today button sets a sub-task's due date", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("sub-task today"));
    await addSubtasks(request, item.id, ["Draft"]);
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await openSubtask(page, "Draft");

    const saved = waitForSave(page, "PATCH", "/subtasks/");
    await subtaskPanel(page).getByRole("button", { name: labels.todayButton, exact: true }).click();
    await saved;

    await expect(subtaskPanel(page).getByLabel(labels.subtaskDue)).toHaveValue(todayInIndia());
    expect((await readItem(request, item.id)).subtasks[0].due).toBe(todayInIndia());
  });

  test("a removed sub-task comes back with Undo", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("remove sub-task"));
    await addSubtasks(request, item.id, ["Draft"]);
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await openSubtask(page, "Draft");

    await subtaskPanel(page).getByRole("button", { name: labels.removeSubtask }).click();
    await expect(toast(page)).toContainText(messages.subtaskRemoved);
    await expect.poll(async () => (await readItem(request, item.id)).subtasks).toHaveLength(0);
    await toast(page).getByRole("button", { name: labels.undoButton }).click();

    await expect(subtasksSection(page).getByRole("button", { name: "Done: Draft" })).toBeVisible();
    await expect.poll(async () => (await readItem(request, item.id)).subtasks.map((subtask) => subtask.text)).toEqual(["Draft"]);
  });

  test("the arrow keys move a sub-task and the new order stays after a reload", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("reorder sub-tasks"));
    await addSubtasks(request, item.id, ["First", "Second", "Third"]);
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await subtasksSection(page).getByRole("button", { name: "Drag to re-order: Third" }).focus();
    const saved = waitForSave(page, "PUT", "/subtasks/order");
    await page.keyboard.press("ArrowUp");
    await saved;

    await signInAs(page, asha.userName, `/#item-${item.id}`);
    const handles = subtasksSection(page).getByRole("button", { name: /^Drag to re-order: / });
    await expect(handles.nth(1)).toHaveAccessibleName("Drag to re-order: Third");
    expect((await readItem(request, item.id)).subtasks.map((subtask) => subtask.text)).toEqual(["First", "Third", "Second"]);
  });
});

test.describe("Content (F33)", () => {
  test("a content stage button sets the stage", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("content stage"), { contentType: "blog" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const stages = contentSection(page).getByRole("group", { name: labels.contentStageGroup });
    const saved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await stages.getByRole("button", { name: "In progress" }).click();
    await saved;

    await expect(stages.getByRole("button", { name: "In progress" })).toHaveAttribute("aria-pressed", "true");
    expect((await readItem(request, item.id)).cstage).toBe("inprogress");
  });

  test("Published without a published link is refused", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("publish no link"), { contentType: "blog" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await contentSection(page).getByRole("group", { name: labels.contentStageGroup }).getByRole("button", { name: "Published" }).click();

    await expect(toast(page)).toHaveText(messages.publishedLinkNeeded);
    expect((await readItem(request, item.id)).cstage).toBeNull();
  });

  test("Published with an https link fills Actually published on with today", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("publish with link"), { contentType: "blog" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    const link = contentSection(page).getByLabel(labels.publishedLinkField);
    await link.fill("https://example.com/post");
    const linkSaved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await link.blur();
    await linkSaved;

    const stageSaved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await contentSection(page).getByRole("group", { name: labels.contentStageGroup }).getByRole("button", { name: "Published" }).click();
    await stageSaved;

    await expect(contentSection(page).getByLabel(labels.publishedOnField)).toHaveValue(todayInIndia());
    expect(await readItem(request, item.id)).toMatchObject({ cstage: "published", publishedUrl: "https://example.com/post", publishedOn: todayInIndia() });
  });

  test("a javascript: published link is refused", async ({ page, request }) => {
    const item = await createAshasTask(request, uniqueTitle("javascript link"), { contentType: "blog" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const link = contentSection(page).getByLabel(labels.publishedLinkField);
    await link.fill("javascript:alert(1)");
    await link.blur();

    await expect(toast(page)).toContainText(messages.httpLinkOnly);
    expect((await readItem(request, item.id)).publishedUrl).toBeNull();
  });
});
