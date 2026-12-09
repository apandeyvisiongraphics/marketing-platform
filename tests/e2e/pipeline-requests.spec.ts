import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 5-1: Requests core (SPEC F13, F49 for requests, F58 pipeline badge; brief docs/briefs/5-pipeline.md,
 * sections 2 and 4, part 5-1 only: no Kanban, no Convert, no Files).
 *
 * Expected behaviour, read from legacy/marketing-desk.html:
 * - Page (VIEWR.pipeline L:2862-2882): kicker "Marketing work requests", title "Pipeline", button "+ New request",
 *   stats New, Reviewing, Accepted, On hold, In work, Past needed-by. List columns ID (REQ-0001), Request, Type, Stage,
 *   Brand, Requested by, Customer, Needed by, Assigned, Completed, Added; each header sorts; a row opens the drawer.
 *   The filter bar's "Show done" chip reads "Show old declined and converted".
 * - New request (L:2036-2053): dialog "New marketing work request", "Add to pipeline". An empty "What is needed"
 *   toasts "Say what is needed first." and saves nothing. A saved request has stage new and source manual, toasts
 *   "Added to the pipeline" and opens the drawer.
 * - Drawer (requestForm L:1976-1990): kicker "REQ-0001 · Pipeline request · <type name>", one button per stage,
 *   read-only "Source" ("Entered by hand"), "Completed on", and "No brief yet." under "Creative brief".
 * - Badge (L:1486): the number of requests in stage new.
 * Our platform: the server allocates num and completedAt (decision 3), delete is a soft delete behind the legacy
 * confirm (decision 4), and the refusals are the legacy texts (decision 12). Date fields save when they are left,
 * as every date field of the item drawer does; legacy saves them on change.
 *
 * Not tested here: a member without `pipeline`. Every seeded role has `pipeline` (defaults.ts) and no route
 * changes permissions yet, so the server's "Your role cannot change pipeline requests." answer cannot be reached
 * from an end-to-end test. An unlinked account is tested instead.
 */

// The screen labels from brief section 4.
const labels = {
  devUserPicker: "Dev user",
  pipelineLink: "Pipeline",
  newRequestButton: "+ New request",
  newRequestDialog: "New marketing work request",
  addButton: "Add to pipeline",
  drawer: "Edit",
  search: "Search",
  moreActions: "More actions",
  delete: "Delete (30-day trash)",
  deleteDialog: "Delete this?",
  deleteButton: "Delete",
  oldChip: "Show old declined and converted",
};

// The texts the app must show (brief decisions 4 and 12, legacy toasts).
const messages = {
  noTitle: "Say what is needed first.",
  added: "Added to the pipeline",
  noBrief: "No brief yet.",
  deleteConfirm: "It goes to the trash for 30 days. You can restore it from Settings → Data & backups.",
  assignRefused: "Only Priyanka or Amit can assign requests.",
  unlinked: "No team member is linked to this email.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira", email: "mira@example.com" };

type StoredRequest = {
  id: number;
  num: number;
  title: string;
  stage: string;
  source: string;
  reqType: string | null;
  account: string | null;
  assignee: number | null;
  completedOn: string | null;
  completedAt: string | null;
};

// Makes a title no other test or run uses, so a search shows only this test's rows.
function uniqueTitle(what: string) {
  return `e2e pipeline ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Shows a request number the way the app does: REQ- and four digits.
function requestNumber(num: number) {
  return `REQ-${String(num).padStart(4, "0")}`;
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

// Adds a request through the API as Asha and returns it.
async function createRequest(request: APIRequestContext, title: string): Promise<StoredRequest> {
  const response = await request.post("/api/requests", {
    headers: await headersFor(request, asha.userName),
    data: { title, reqType: "video", priority: "medium" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Lists every request that is not deleted, as Asha.
async function listRequests(request: APIRequestContext): Promise<StoredRequest[]> {
  return (await request.get("/api/requests", { headers: await headersFor(request, asha.userName) })).json();
}

// Reads one request as Asha.
async function readRequest(request: APIRequestContext, id: number): Promise<StoredRequest> {
  return (await request.get(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Counts the requests in stage new, the number the menu badge shows.
async function countNewRequests(request: APIRequestContext) {
  return (await listRequests(request)).filter((stored) => stored.stage === "new").length;
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// The Pipeline menu link; its name also holds the badge number ("Pipeline 3").
function pipelineLink(page: Page) {
  return page.getByRole("link", { name: /^Pipeline/ });
}

// Opens the Pipeline from the menu and waits for its heading.
async function openPipeline(page: Page) {
  await pipelineLink(page).click();
  await expect(page.getByRole("heading", { name: "Pipeline", exact: true })).toBeVisible();
}

// Opens the Pipeline and searches, so only this test's rows show.
async function openPipelineSearch(page: Page, search: string) {
  await openPipeline(page);
  await page.getByLabel(labels.search, { exact: true }).fill(search);
}

// Reads the number on the Pipeline badge from the menu link's text; an empty badge is 0.
async function readBadge(page: Page): Promise<number> {
  const text = (await pipelineLink(page).textContent()) ?? "";
  return Number(text.replace("Pipeline", "").trim() || "0");
}

// Reads the API count of stage New, then signs in afresh as Asha and reads the badge, and gives the difference.
// Both are read at nearly the same moment, so another test writing requests only makes one poll try again.
async function readBadgeMinusNewCount(page: Page, request: APIRequestContext): Promise<number> {
  const newCount = await countNewRequests(request);
  await signInAs(page, asha.userName);
  await expect(pipelineLink(page)).toHaveText(/\d/);
  return (await readBadge(page)) - newCount;
}

// The List row of the request with the given title.
function requestRow(page: Page, title: string) {
  return page.getByRole("row").filter({ hasText: title });
}

// The request drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// Runs a step and waits until the server accepted the PATCH of the given request.
async function waitForPatch(page: Page, id: number, step: () => Promise<void>, expectedStatus = 200) {
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes(`/api/requests/${id}`));
  await step();
  expect((await saved).status()).toBe(expectedStatus);
}

// The prefs of each user a test signs in as, put back afterwards. Part 5-1 has only the List view, so plView is
// set to list. The page closes first, so a save still waiting in it is dropped.
let savedPrefs: { headers: Record<string, string>; prefs: unknown }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const user of [asha, mira]) {
    const headers = await headersFor(request, user.userName);
    const prefs = (await (await request.get("/api/me/prefs", { headers })).json()).prefs;
    savedPrefs.push({ headers, prefs });
    await request.put("/api/me/prefs", { headers, data: { prefs: { ...prefs, plView: "list" } } });
  }
});

// Closes the page first, so a prefs save still waiting in it is dropped, then puts back each user's saved prefs.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await request.put("/api/me/prefs", { headers: saved.headers, data: { prefs: saved.prefs } });
});

test.describe("Pipeline page (F13)", () => {
  test("the menu opens the Pipeline with its button, stats and old-requests chip", async ({ page }) => {
    await signInAs(page, asha.userName);
    await openPipeline(page);
    await expect(page.getByText("Marketing work requests")).toBeVisible();
    // With no requests the empty state shows a second "+ New request" (legacy L:2870); the header one comes first.
    await expect(page.getByRole("button", { name: labels.newRequestButton }).first()).toBeVisible();
    for (const stat of ["New", "Reviewing", "Accepted", "On hold", "In work", "Past needed-by"]) {
      await expect(page.getByText(stat, { exact: true }).first()).toBeVisible();
    }
    await expect(page.getByRole("button", { name: labels.oldChip })).toBeVisible();
  });

  test("the old declined and converted chip turns on and off", async ({ page }) => {
    await signInAs(page, asha.userName);
    await openPipeline(page);
    const chip = page.getByRole("button", { name: labels.oldChip });
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "true");
    await chip.click();
    await expect(chip).toHaveAttribute("aria-pressed", "false");
  });
});

test.describe("New request (F13)", () => {
  test("an empty What is needed asks for it and saves nothing", async ({ page, request }) => {
    const marker = uniqueTitle("no title account");
    const createCalls: string[] = [];
    page.on("request", (sent) => {
      if (sent.method() === "POST" && new URL(sent.url()).pathname === "/api/requests") createCalls.push(sent.url());
    });
    await signInAs(page, asha.userName);
    await openPipeline(page);
    await page.getByRole("button", { name: labels.newRequestButton }).first().click();
    const modal = page.getByRole("dialog", { name: labels.newRequestDialog });
    await modal.getByLabel("Customer / account").fill(marker);
    await modal.getByRole("button", { name: labels.addButton }).click();
    await expect(toast(page, messages.noTitle)).toBeVisible();
    await expect(modal).toBeVisible();
    expect(createCalls).toEqual([]);
    expect((await listRequests(request)).filter((stored) => stored.account === marker)).toEqual([]);
  });

  test("a full request is saved as New, toasts and opens its drawer", async ({ page, request }) => {
    const title = uniqueTitle("full");
    await signInAs(page, asha.userName);
    await openPipeline(page);
    await page.getByRole("button", { name: labels.newRequestButton }).first().click();
    const modal = page.getByRole("dialog", { name: labels.newRequestDialog });
    await expect(modal.getByLabel("Priority")).toHaveValue("medium");
    await modal.getByLabel("What is needed").fill(title);
    await modal.getByLabel("Request type").selectOption({ label: "New video" });
    await modal.getByLabel("Brand").selectOption({ label: "Vision Graphics" });
    await modal.getByLabel("Requested by").fill("Ravi");
    await modal.getByLabel("Customer / account").fill("Coca-Cola");
    await modal.getByLabel("Needed by").fill("2030-03-15");
    await modal.getByLabel("Priority").selectOption({ label: "High" });
    await modal.getByLabel("Assign to").selectOption({ label: mira.memberName });
    await modal.getByLabel("Goal").selectOption({ label: "Ad hoc / business as usual" });
    await modal.getByLabel("Purpose and audience").fill("Fleet customers on social");
    await modal.getByLabel("Details and specs").fill("30 seconds, square");
    await modal.getByRole("button", { name: labels.addButton }).click();

    await expect(toast(page, messages.added)).toBeVisible();
    await expect(drawer(page)).toContainText(/REQ-\d{4} · Pipeline request · New video/);
    const stored = (await listRequests(request)).find((each) => each.title === title)!;
    expect(stored).toMatchObject({ stage: "new", source: "manual", reqType: "video", account: "Coca-Cola" });
    expect(stored.assignee).toBe(await findMemberId(request, mira.memberName));
  });

  test("the Pipeline badge counts a new request with every other request in stage New", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("badge"));
    expect((await listRequests(request)).find((stored) => stored.id === created.id)?.stage).toBe("new");
    await expect.poll(() => readBadgeMinusNewCount(page, request), { timeout: 30_000 }).toBe(0);
  });
});

test.describe("List view (F13)", () => {
  test("the new request shows its ID, title, type and stage New", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("row"));
    await signInAs(page, asha.userName);
    await openPipelineSearch(page, created.title);
    const row = requestRow(page, created.title);
    await expect(row.getByRole("cell", { name: requestNumber(created.num), exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: "New video", exact: true })).toBeVisible();
    await expect(row.getByRole("cell", { name: "New", exact: true })).toBeVisible();
  });

  test("clicking the Request header twice reverses the order", async ({ page, request }) => {
    const shared = uniqueTitle("sort");
    await createRequest(request, `${shared} alpha`);
    await createRequest(request, `${shared} beta`);
    await signInAs(page, asha.userName);
    await openPipelineSearch(page, shared);
    const rows = page.getByRole("row").filter({ hasText: shared });
    await expect(rows).toHaveCount(2);
    const header = page.getByRole("columnheader", { name: /^Request( [↑↓])?$/ }).getByRole("button");
    await header.click();
    const firstOrder = await rows.allTextContents();
    await header.click();
    await expect.poll(() => rows.allTextContents()).toEqual([...firstOrder].reverse());
  });

  test("clicking a row opens the drawer", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("open"));
    await signInAs(page, asha.userName);
    await openPipelineSearch(page, created.title);
    await requestRow(page, created.title).click();
    await expect(drawer(page).getByLabel("Title", { exact: true })).toHaveValue(created.title);
    await expect(drawer(page)).toContainText(`${requestNumber(created.num)} · Pipeline request · New video`);
  });
});

test.describe("Request drawer (F13)", () => {
  test("choosing Reviewing saves the stage and the List shows it", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("stage"));
    await signInAs(page, asha.userName);
    await openPipelineSearch(page, created.title);
    await requestRow(page, created.title).click();
    const reviewing = drawer(page).getByRole("button", { name: "Reviewing", exact: true });
    await waitForPatch(page, created.id, () => reviewing.click());
    await expect(reviewing).toHaveAttribute("aria-pressed", "true");
    expect((await readRequest(request, created.id)).stage).toBe("review");
    await drawer(page).getByRole("button", { name: "Close" }).click();
    await expect(requestRow(page, created.title).getByRole("cell", { name: "Reviewing", exact: true })).toBeVisible();
  });

  test("editing Customer / account saves it", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("account"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    const field = drawer(page).getByLabel("Customer / account");
    await field.fill("Northville Fleet");
    await waitForPatch(page, created.id, () => field.press("Tab"));
    expect((await readRequest(request, created.id)).account).toBe("Northville Fleet");
  });

  test("Completed on saves the date when left and the server sets completedAt", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("completed"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    const field = drawer(page).getByLabel("Completed on");
    await field.fill("2030-01-20");
    await waitForPatch(page, created.id, () => field.blur());
    const stored = await readRequest(request, created.id);
    expect(stored.completedOn).toBe("2030-01-20");
    expect(stored.completedAt).not.toBeNull();
  });

  test("Source reads Entered by hand and the brief says No brief yet", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("source"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await expect(drawer(page).getByLabel("Source", { exact: true })).toHaveValue("Entered by hand");
    await expect(drawer(page).getByText("Creative brief")).toBeVisible();
    await expect(drawer(page).getByText(messages.noBrief)).toBeVisible();
  });

  test("#request-<id> in the address opens that request's drawer", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("link"));
    await signInAs(page, asha.userName, `/#request-${created.id}`);
    await expect(drawer(page).getByLabel("Title", { exact: true })).toHaveValue(created.title);
  });

  test("Delete asks first, then removes the request from the list", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("delete"));
    await signInAs(page, asha.userName);
    await openPipelineSearch(page, created.title);
    await requestRow(page, created.title).click();
    await drawer(page).getByRole("button", { name: labels.moreActions }).click();
    await page.getByRole("menu").getByRole("menuitem", { name: labels.delete, exact: true }).click();
    const confirm = page.getByRole("dialog", { name: labels.deleteDialog });
    await expect(confirm).toContainText(messages.deleteConfirm);
    await confirm.getByRole("button", { name: labels.deleteButton, exact: true }).click();
    await expect(requestRow(page, created.title)).toHaveCount(0);
    expect((await request.get(`/api/requests/${created.id}`, { headers: await headersFor(request, asha.userName) })).status()).toBe(404);
  });
});

test.describe("Who may change a request (F13, decision 12)", () => {
  test("a member may move the stage of a request", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("member stage"));
    const response = await request.patch(`/api/requests/${created.id}`, {
      headers: await headersFor(request, mira.userName),
      data: { stage: "review" },
    });
    expect(response.status(), await response.text()).toBe(200);
  });

  test("a member without reassign is refused an assignee change by the API", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("member assign api"));
    const response = await request.patch(`/api/requests/${created.id}`, {
      headers: await headersFor(request, mira.userName),
      data: { assignee: await findMemberId(request, mira.memberName) },
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.assignRefused);
    expect((await readRequest(request, created.id)).assignee).toBeNull();
  });

  test("a member changing Assigned to in the drawer sees the refusal", async ({ page, request }) => {
    const created = await createRequest(request, uniqueTitle("member assign drawer"));
    await signInAs(page, mira.userName, `/#request-${created.id}`);
    await waitForPatch(
      page,
      created.id,
      async () => {
        await drawer(page).getByLabel("Assigned to").selectOption({ label: mira.memberName });
      },
      403,
    );
    await expect(toast(page, messages.assignRefused)).toBeVisible();
    expect((await readRequest(request, created.id)).assignee).toBeNull();
  });

  test("an unlinked account is refused a change", async ({ request }) => {
    const created = await createRequest(request, uniqueTitle("unlinked"));
    const ashaHeaders = await headersFor(request, asha.userName);
    const miraMemberId = await findMemberId(request, mira.memberName);
    const cleared = await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: null } });
    expect(cleared.status(), await cleared.text()).toBe(200);
    try {
      const response = await request.patch(`/api/requests/${created.id}`, {
        headers: await headersFor(request, mira.userName),
        data: { stage: "review" },
      });
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.unlinked);
    } finally {
      await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: mira.email } });
    }
    expect((await readRequest(request, created.id)).stage).toBe("new");
  });
});
