import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 5-2: Convert to work (SPEC F14, F5 linked request; brief docs/briefs/5-pipeline.md decisions 7-10,
 * section 4 "Convert modal"; DECISIONS.md 2026-12-09 convert lines).
 *
 * Expected behaviour, read from legacy/marketing-desk.html:
 * - Request drawer (L:1979-1981): "Convert to work…" with "Creates a project or a one-off work plan task, linked back
 *   to this request." until the request is linked; then the banner "In work as <title> · <kind> · owner <name> · <status>".
 * - Modal (ACT.convert L:2054-2063): dialog "Convert to work" with the request title; "Project (with milestones)" pressed
 *   when the type matches video|landing|ads|event|webfix|print|deck|photo|email, else "One-off task in the work plan";
 *   Owner = assignee, Template from the type (video → Video), Start today, Due = needed by, Content type from the type
 *   (video → Video). Our platform adds "Activity type" and "Quantity" (SPEC:519).
 * - Create and link (L:2064-2080): no goal toasts "Pick a goal, or Ad hoc / business as usual." and makes nothing;
 *   otherwise the item gets the request's title (and template milestones), the request goes to In work, the toast is
 *   "Created <project|one-off task> and linked it to the request" and the item drawer opens.
 * - Item drawer (L:1928): "From pipeline request: <title> · requested by <requester or sales>".
 * - Approving the work (afterDone L:3710-3716) moves the request to Delivered with Completed on today.
 * Our platform: a drawer "In work" press on an unlinked request opens the modal (decision 7); converting twice is 409
 * (decision 8); a member giving the work to someone else is refused with the item reassign text (decision 12).
 *
 * Not tested here: a member without `pipeline`. Every seeded role has `pipeline` (defaults.ts) and no route
 * changes permissions yet, so "Your role cannot change pipeline requests." cannot be reached from an end-to-end
 * test. An unlinked account is tested instead.
 */

// The screen labels from brief section 4.
const labels = {
  devUserPicker: "Dev user",
  drawer: "Edit",
  convertButton: "Convert to work…",
  convertDialog: "Convert to work",
  projectChoice: "Project (with milestones)",
  taskChoice: "One-off task in the work plan",
  createButton: "Create and link",
};

// The texts the app must show (legacy toasts, brief decisions 8 and 12).
const messages = {
  convertHint: "Creates a project or a one-off work plan task, linked back to this request.",
  noGoal: "Pick a goal, or Ad hoc / business as usual.",
  createdProject: "Created project and linked it to the request",
  createdTask: "Created one-off task and linked it to the request",
  alreadyInWork: "This request is already in work.",
  reassignRefused: "Only Priyanka or Amit can assign or reassign work.",
  noActivityType: "actType: Pick an activity type. It is what the Output dashboard counts.",
  unlinked: "No team member is linked to this email.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira", email: "mira@example.com" };

type StoredRequest = { id: number; title: string; stage: string; convertedTo: number | null; completedOn: string | null; completedAt: string | null };
type StoredItem = { id: number; kind: string; title: string; status: string; source: string; requestId: number | null; milestones: unknown[] };

// Makes a title no other test or run uses.
function uniqueTitle(what: string) {
  return `e2e convert ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Gives today's date in India (the app's day) as YYYY-MM-DD.
function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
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

// Adds a request through the API as Asha, assigned to Mira, and returns it.
async function createRequest(request: APIRequestContext, title: string, fields: object = {}): Promise<StoredRequest> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium", requester: "Ravi", neededBy: "2030-04-30", assignee: await findMemberId(request, mira.memberName), ...fields },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Converts a request through the API as the given user and returns the server's answer.
async function convertAs(request: APIRequestContext, userName: string, id: number, body: object) {
  return request.post(`/api/requests/${id}/convert`, { headers: await headersFor(request, userName), data: body });
}

// Reads one request as Asha.
async function readRequest(request: APIRequestContext, id: number): Promise<StoredRequest> {
  return (await request.get(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Reads one item as Asha.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// The request or item drawer (both are named "Edit", as in legacy).
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The Convert to work modal.
function convertModal(page: Page) {
  return page.getByRole("dialog", { name: labels.convertDialog });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// Opens a request's drawer as Asha and opens Convert to work from it.
async function openConvert(page: Page, requestId: number) {
  await signInAs(page, asha.userName, `/#request-${requestId}`);
  await drawer(page).getByRole("button", { name: labels.convertButton }).click();
  await expect(convertModal(page)).toBeVisible();
}

// Records every convert call the page sends, to prove a refused form sent none.
function watchConvertCalls(page: Page) {
  const calls: string[] = [];
  page.on("request", (sent) => {
    if (sent.method() === "POST" && sent.url().includes("/convert")) calls.push(sent.url());
  });
  return calls;
}

test.describe("Convert to work modal (F14)", () => {
  test("a new request's drawer offers Convert to work", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("offer"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await expect(drawer(page).getByRole("button", { name: labels.convertButton })).toBeVisible();
    await expect(drawer(page).getByText(messages.convertHint)).toBeVisible();
  });

  test("a video request starts as a Video project owned by the assignee and due on the needed-by date", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("defaults"));
    await openConvert(page, created.id);
    const modal = convertModal(page);
    await expect(modal.getByText(created.title)).toBeVisible();
    await expect(modal.getByRole("button", { name: labels.projectChoice })).toHaveAttribute("aria-pressed", "true");
    await expect(modal.getByRole("button", { name: labels.taskChoice })).toHaveAttribute("aria-pressed", "false");
    await expect(modal.getByLabel("Template")).toHaveValue("video");
    await expect(modal.getByLabel("Content type")).toHaveValue("video");
    await expect(modal.getByLabel("Owner")).toHaveValue(String(await findMemberId(request, mira.memberName)));
    await expect(modal.getByLabel("Due")).toHaveValue("2030-04-30");
    await expect(modal.getByLabel("Start")).toHaveValue(indiaToday());
  });

  test("Create and link without a goal asks for one and converts nothing", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("no goal"));
    const convertCalls = watchConvertCalls(page);
    await openConvert(page, created.id);
    const modal = convertModal(page);
    await modal.getByLabel("Activity type").selectOption({ label: "Long video" });
    await modal.getByRole("button", { name: labels.createButton }).click();
    await expect(toast(page, messages.noGoal)).toBeVisible();
    await expect(modal).toBeVisible();
    expect(convertCalls).toEqual([]);
    expect(await readRequest(request, created.id)).toMatchObject({ stage: "new", convertedTo: null });
  });

  test("Create and link makes a project with milestones and opens its drawer", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("project"));
    await openConvert(page, created.id);
    const modal = convertModal(page);
    await modal.getByLabel("Goal").selectOption({ label: "Ad hoc / business as usual" });
    await modal.getByLabel("Activity type").selectOption({ label: "Long video" });
    await modal.getByRole("button", { name: labels.createButton }).click();

    await expect(toast(page, messages.createdProject)).toBeVisible();
    await expect(drawer(page).getByLabel("Title", { exact: true })).toHaveValue(created.title);
    await expect(drawer(page)).toContainText(`From pipeline request: ${created.title} · requested by Ravi`);
    const stored = await readRequest(request, created.id);
    expect(stored.stage).toBe("converted");
    const item = await readItem(request, stored.convertedTo!);
    expect(item).toMatchObject({ kind: "project", title: created.title, source: "pipeline", requestId: created.id });
    expect(item.milestones).toHaveLength(6);
  });

  test("a project-converted request shows the In work banner and the In work stage", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("banner"));
    const converted = await convertAs(request, asha.userName, created.id, {
      kind: "project", owner: await findMemberId(request, mira.memberName), goalId: "_adhoc", templateId: "video", actType: "cr_video",
    });
    expect(converted.status(), await converted.text()).toBe(200);
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await expect(drawer(page)).toContainText(`In work as ${created.title} · Project · owner Mira · Assigned`);
    await expect(drawer(page).getByRole("button", { name: "In work", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(drawer(page).getByRole("button", { name: labels.convertButton })).toHaveCount(0);
  });

  test("a blog request becomes a one-off task", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("task"), { reqType: "blog" });
    await openConvert(page, created.id);
    const modal = convertModal(page);
    await expect(modal.getByRole("button", { name: labels.taskChoice })).toHaveAttribute("aria-pressed", "true");
    await expect(modal.getByLabel("Template")).toBeHidden();
    await modal.getByLabel("Goal").selectOption({ label: "Ad hoc / business as usual" });
    await modal.getByLabel("Activity type").selectOption({ label: "Blog" });
    await modal.getByRole("button", { name: labels.createButton }).click();

    await expect(toast(page, messages.createdTask)).toBeVisible();
    await expect(drawer(page).getByLabel("Title", { exact: true })).toHaveValue(created.title);
    const item = await readItem(request, (await readRequest(request, created.id)).convertedTo!);
    expect(item).toMatchObject({ kind: "task", title: created.title, requestId: created.id });
  });

  test("the drawer's In work stage on an unlinked request opens Convert to work", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("stage in work"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await drawer(page).getByRole("button", { name: "In work", exact: true }).click();
    await expect(convertModal(page)).toBeVisible();
    expect((await readRequest(request, created.id)).stage).toBe("new");
  });
});

test.describe("Convert through the API (F14, F5)", () => {
  test("converting a request that is already in work is refused", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("twice"));
    const body = { kind: "task", goalId: "_adhoc", actType: "c_blog" };
    expect((await convertAs(request, asha.userName, created.id, body)).status()).toBe(200);
    const again = await convertAs(request, asha.userName, created.id, body);
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe(messages.alreadyInWork);
  });

  test("approving the converted work moves the request to Delivered with Completed on today", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("deliver"));
    const converted = await convertAs(request, asha.userName, created.id, {
      kind: "task", owner: await findMemberId(request, mira.memberName), goalId: "_adhoc", actType: "c_blog",
    });
    expect(converted.status(), await converted.text()).toBe(200);
    const itemId = (await converted.json()).item.id;
    const submitted = await request.post(`/api/items/${itemId}/submit-review`, { headers: await headersFor(request, mira.userName), data: { ask: "" } });
    expect(submitted.status(), await submitted.text()).toBe(200);
    const approved = await request.post(`/api/items/${itemId}/approve`, { headers: await headersFor(request, asha.userName), data: {} });
    expect(approved.status(), await approved.text()).toBe(200);
    const stored = await readRequest(request, created.id);
    expect(stored.stage).toBe("done");
    expect(stored.completedOn).toBe(indiaToday());
    expect(stored.completedAt).not.toBeNull();
  });

  test("a member giving the work to someone else is refused", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("member owner"));
    const response = await convertAs(request, mira.userName, created.id, {
      kind: "task", owner: await findMemberId(request, asha.memberName), goalId: "_adhoc", actType: "c_blog",
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.reassignRefused);
    expect((await readRequest(request, created.id)).stage).toBe("new");
  });

  test("an unlinked account is refused a convert", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("unlinked"));
    const ashaHeaders = await headersFor(request, asha.userName);
    const miraMemberId = await findMemberId(request, mira.memberName);
    const cleared = await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: null } });
    expect(cleared.status(), await cleared.text()).toBe(200);
    try {
      const response = await convertAs(request, mira.userName, created.id, { kind: "task", goalId: "_adhoc", actType: "c_blog" });
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.unlinked);
    } finally {
      await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: mira.email } });
    }
    expect(await readRequest(request, created.id)).toMatchObject({ stage: "new", convertedTo: null });
  });

  test("a convert without an activity type is refused", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("no activity"));
    const response = await convertAs(request, asha.userName, created.id, { kind: "task", goalId: "_adhoc" });
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe(messages.noActivityType);
  });
});
