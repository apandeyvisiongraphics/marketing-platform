import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 2d: Files & links, Blocker and Waiting on in the item drawer (SPEC F25, F26, F27; section 2.1 row 2d).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it) and recorded by running the
 * legacy page in a browser with an in-memory data stand-in on 2026-12-08.
 *
 * Files & links (F25; filesSec line 1880, linkadd line 1885, filedel line 1886, upload line 1888)
 * - Empty: "No files or links yet." Inputs "Link URL" and "Link label", button "Add link", and an upload button.
 * - "Add link" with "example.com/brief" and label "Brief" stored url "https://example.com/brief", label "Brief",
 *   and the link is named "Brief". Legacy also stored "javascript:alert(1)" as "https://javascript:alert(1)";
 *   our server refuses links that are not http(s) (DECISIONS 2026-12-08).
 * - Remove toasts "Removed" with "Undo"; Undo restores it. History: "Link added: Brief", "Link removed", "Restored".
 * - Uploading "notes.txt" stored name, size 5 and type text/plain and listed it by name. A file over 20 MB is
 *   refused before upload: "That file is over 20 MB. Upload it to Drive or OneDrive and add the link."
 *   Our platform: downloads are sent as attachment with nosniff, and the server refuses over 20 MB with that text.
 *
 * Blocker (F26; blockSec line 3744, escInfo line 3840)
 * - Shown only when the status is Waiting / blocked (never on routines). Fields "What is blocking this",
 *   "Who can clear it" (first option "Not a team member"), "Or department / outside party", "Expected fix date".
 * - A fix date of 2020-01-02 showed the red tag "Fix date passed (Jan 2, 2020)" in the heading.
 * - History: "Blocker edited", "Blocker owner: Mira", "Blocker department: Printer", "Expected fix date: Jan 2, 2020";
 *   Mira got "needs you to clear a blocker on: <title>". Our history says "old → new" (DECISIONS 2026-12-08).
 *
 * Waiting on (F27; depSec line 3439)
 * - Picker "Add a task this relies on" lists open, non-routine work as "<title> · <owner or No owner>".
 * - A dependency that is overdue showed "May delay this: <title> (overdue)". The other item showed
 *   "Holding up: <title>". Legacy shows "⛓ Waiting on N" on cards; our drawer shows it in the section
 *   (DECISIONS 2026-12-08). History: "Now waits on: <title>".
 *
 * Not tested yet:
 * - The Blocker section never showing on routines, the blocker owner's notification, the "Blocked N days" tag,
 *   the escalation job, the "Upload failed: <reason>." toast, a dependency due after this item ("may delay"
 *   for the later due date), and attachments on requests (slice 5).
 *
 * Test data: there is no delete route yet, so the items these tests make stay. Every item gets a unique title.
 */

// The screen labels these tests use. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  drawer: "Edit",
  statusGroup: "Status",
  waitingStatus: "Waiting / blocked",
  filesSection: "Files & links",
  filesList: "Files and links",
  linkUrl: "Link URL",
  linkLabel: "Link label",
  addLink: "Add link",
  uploadButton: "Upload file (up to 20 MB)",
  removeLink: "Remove link",
  undoButton: "Undo",
  blockerSection: "Blocker",
  blockNote: "What is blocking this",
  blockWho: "Who can clear it",
  blockDept: "Or department / outside party",
  blockEta: "Expected fix date",
  waitingOnSection: "Waiting on",
  waitingOnList: "Waiting on",
  dependencyPicker: "Add a task this relies on",
  holdingUp: "Holding up",
};

// The texts these tests expect (toasts, refusals and empty states), with their legacy lines.
const messages = {
  noFiles: "No files or links yet.",
  removed: "Removed",
  fileTooBig: "That file is over 20 MB. Upload it to Drive or OneDrive and add the link.",
  httpLinkOnly: "Enter a link that starts with http:// or https://.",
  cannotWaitOnItself: "An item cannot wait on itself.",
  nothingWaitedOn: "Nothing. Link the tasks this one relies on.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

// One byte over the 20 MB limit.
const overTwentyMegabytes = 20 * 1024 * 1024 + 1;

// The small text file the upload tests send.
const notesFile = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Launch notes for the e2e test.\n") };

type StoredAttachment = { id: number; kind: "link" | "file"; url: string; label: string | null; name: string | null; size: number | null; type: string | null };
type StoredItem = {
  id: number; status: string; blockNote: string; blockWho: number | null; blockDept: string | null; blockEta: string | null;
  dependsOn: number[]; attachments: StoredAttachment[]; history: { t: string }[];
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

// Creates an Ad hoc task through the API, owned by the given user's own member, with any extra fields (due).
async function createTask(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}) {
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

// Adds a link to an item through the API as Asha and returns it.
async function addLink(request: APIRequestContext, itemId: number, url: string, label: string): Promise<StoredAttachment> {
  const response = await request.post(`/api/items/${itemId}/links`, { headers: await headersFor(request, asha.userName), data: { url, label } });
  expect(response.status()).toBe(201);
  return response.json();
}

// Uploads a file to an item through the API as the given user, and returns the server's answer as it is.
async function uploadThroughApi(request: APIRequestContext, userName: string, itemId: number, file: typeof notesFile) {
  return request.post(`/api/items/${itemId}/files`, { headers: await headersFor(request, userName), multipart: { file } });
}

// Uploads the small text file to an item as Asha and returns the stored attachment.
async function uploadNotesFile(request: APIRequestContext, itemId: number): Promise<StoredAttachment> {
  const response = await uploadThroughApi(request, asha.userName, itemId, notesFile);
  expect(response.status()).toBe(201);
  return response.json();
}

// Reads one item as Asha, to check what the server stored.
async function readItem(request: APIRequestContext, id: number): Promise<StoredItem> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// The item drawer.
function drawer(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The drawer's "Files & links" section.
function filesSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.filesSection });
}

// The drawer's "Blocker" section.
function blockerSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.blockerSection, exact: true });
}

// The drawer's "Waiting on" section.
function waitingOnSection(page: Page) {
  return drawer(page).getByRole("region", { name: labels.waitingOnSection });
}

// Waits for the next answer to a request whose method and address match, and checks the server accepted it.
async function waitForSave(page: Page, method: string, addressPart: string) {
  const saved = await page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart));
  expect(saved.status()).toBeLessThan(300);
}

// Picks a file in the upload button's file chooser.
async function chooseFileToUpload(page: Page, file: typeof notesFile) {
  const chooser = page.waitForEvent("filechooser");
  await filesSection(page).getByRole("button", { name: labels.uploadButton }).click();
  await (await chooser).setFiles(file);
}

// Types into a blocker text or date field and leaves it, which is when the drawer saves it.
async function fillBlockerField(page: Page, label: string, value: string) {
  const field = blockerSection(page).getByLabel(label, { exact: true });
  await field.fill(value);
  const saved = waitForSave(page, "PATCH", "/api/items/");
  await field.blur();
  await saved;
}

test.describe("Files & links (F25)", () => {
  test("a link added with a label is saved with https:// in front", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("add link"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await expect(filesSection(page).getByText(messages.noFiles)).toBeVisible();

    await filesSection(page).getByRole("textbox", { name: labels.linkUrl }).fill("example.com/brief");
    await filesSection(page).getByRole("textbox", { name: labels.linkLabel }).fill("Brief");
    const saved = waitForSave(page, "POST", "/links");
    await filesSection(page).getByRole("button", { name: labels.addLink }).click();
    await saved;

    const listedLink = filesSection(page).getByRole("list", { name: labels.filesList }).getByRole("link", { name: "Brief" });
    await expect(listedLink).toHaveAttribute("href", "https://example.com/brief");
    expect((await readItem(request, item.id)).attachments).toMatchObject([{ kind: "link", url: "https://example.com/brief", label: "Brief" }]);
  });

  test("a removed link comes back with Undo", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("remove link"));
    await addLink(request, item.id, "https://example.com/brief", "Brief");
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await filesSection(page).getByRole("button", { name: labels.removeLink }).click();
    await expect(toast(page, messages.removed)).toBeVisible();
    await expect.poll(async () => (await readItem(request, item.id)).attachments).toHaveLength(0);
    await toast(page, messages.removed).getByRole("button", { name: labels.undoButton }).click();

    await expect(filesSection(page).getByRole("link", { name: "Brief" })).toBeVisible();
    await expect.poll(async () => (await readItem(request, item.id)).attachments.map((link) => link.label)).toEqual(["Brief"]);
  });

  test("the server refuses a javascript: link", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("javascript link"));

    const response = await request.post(`/api/items/${item.id}/links`, {
      headers: await headersFor(request, asha.userName),
      data: { url: "javascript:alert(1)", label: "Click me" },
    });

    expect(response.status()).toBe(400);
    expect((await response.json()).error).toContain(messages.httpLinkOnly);
    expect((await readItem(request, item.id)).attachments).toHaveLength(0);
  });

  test("a member cannot add or remove links on someone else's item", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("member links"));
    const link = await addLink(request, item.id, "https://example.com/brief", "Brief");
    const miraHeaders = await headersFor(request, mira.userName);

    const added = await request.post(`/api/items/${item.id}/links`, { headers: miraHeaders, data: { url: "https://example.com/other" } });
    const removed = await request.patch(`/api/attachments/${link.id}`, { headers: miraHeaders, data: { deleted: true } });

    expect(added.status()).toBe(403);
    expect(removed.status()).toBe(403);
    expect((await readItem(request, item.id)).attachments).toHaveLength(1);
  });
});

test.describe("Uploading files (F25)", () => {
  test("an uploaded text file is listed under its name", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("upload file"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const saved = waitForSave(page, "POST", "/files");
    await chooseFileToUpload(page, notesFile);
    await saved;

    await expect(filesSection(page).getByRole("list", { name: labels.filesList }).getByRole("link", { name: notesFile.name })).toBeVisible();
    expect((await readItem(request, item.id)).attachments).toMatchObject([
      { kind: "file", name: notesFile.name, size: notesFile.buffer.length, type: notesFile.mimeType },
    ]);
  });

  test("downloading a file from the drawer gives back the same bytes", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("download file"));
    await uploadNotesFile(request, item.id);
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const download = page.waitForEvent("download");
    await filesSection(page).getByRole("link", { name: notesFile.name }).click();

    expect((await download).suggestedFilename()).toBe(notesFile.name);
    expect(await readFile((await (await download).path())!)).toEqual(notesFile.buffer);
  });

  test("the server sends a file as a download that the browser must not sniff", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("file headers"));
    const file = await uploadNotesFile(request, item.id);

    const response = await request.get(file.url, { headers: await headersFor(request, asha.userName) });

    expect(response.status()).toBe(200);
    expect(response.headers()["content-disposition"]).toMatch(/^attachment/);
    expect(response.headers()["x-content-type-options"]).toBe("nosniff");
    expect(await response.body()).toEqual(notesFile.buffer);
  });

  test("a removed file comes back with Undo", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("remove file"));
    await uploadNotesFile(request, item.id);
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await filesSection(page).getByRole("button", { name: `Remove ${notesFile.name}` }).click();
    await expect(toast(page, messages.removed)).toBeVisible();
    await expect.poll(async () => (await readItem(request, item.id)).attachments).toHaveLength(0);
    await toast(page, messages.removed).getByRole("button", { name: labels.undoButton }).click();

    await expect(filesSection(page).getByRole("link", { name: notesFile.name })).toBeVisible();
    await expect.poll(async () => (await readItem(request, item.id)).attachments.map((file) => file.name)).toEqual([notesFile.name]);
  });

  test("a file over 20 MB is refused in the browser before it is sent", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("big file browser"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    let uploadSent = false;
    page.on("request", (sent) => {
      if (sent.url().includes("/files")) uploadSent = true;
    });

    await chooseFileToUpload(page, { name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(overTwentyMegabytes) });

    await expect(toast(page, messages.fileTooBig)).toBeVisible();
    expect(uploadSent).toBe(false);
    expect((await readItem(request, item.id)).attachments).toHaveLength(0);
  });

  test("the server refuses a file over 20 MB with the legacy message", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("big file server"));

    const response = await uploadThroughApi(request, asha.userName, item.id, {
      name: "big.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(overTwentyMegabytes),
    });

    expect(response.status()).toBe(400);
    expect((await response.json()).error).toBe(messages.fileTooBig);
    expect((await readItem(request, item.id)).attachments).toHaveLength(0);
  });

  test("a member cannot upload a file to someone else's item", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("member upload"));

    const response = await uploadThroughApi(request, mira.userName, item.id, notesFile);

    expect(response.status()).toBe(403);
    expect((await readItem(request, item.id)).attachments).toHaveLength(0);
  });
});

test.describe("Blocker (F26)", () => {
  test("the Blocker section shows only once the status is Waiting / blocked", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("blocker shows"));
    await signInAs(page, asha.userName, `/#item-${item.id}`);
    await expect(drawer(page).getByRole("group", { name: labels.statusGroup, exact: true })).toBeVisible();
    await expect(blockerSection(page)).toHaveCount(0);

    const saved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await drawer(page).getByRole("group", { name: labels.statusGroup, exact: true }).getByRole("button", { name: labels.waitingStatus }).click();
    await saved;

    await expect(blockerSection(page)).toBeVisible();
    await expect(blockerSection(page).getByRole("combobox", { name: labels.blockWho }).locator("option").first()).toHaveText("Not a team member");
  });

  test("the four blocker fields are saved", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("blocker fields"));
    await updateItem(request, item.id, { status: "waiting" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await fillBlockerField(page, labels.blockNote, "Need the logo files");
    const ownerSaved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await blockerSection(page).getByRole("combobox", { name: labels.blockWho }).selectOption({ label: mira.memberName });
    await ownerSaved;
    await fillBlockerField(page, labels.blockDept, "Printer");
    await fillBlockerField(page, labels.blockEta, "2027-05-01");

    expect(await readItem(request, item.id)).toMatchObject({
      blockNote: "Need the logo files", blockWho: await findMemberId(request, mira.memberName), blockDept: "Printer", blockEta: "2027-05-01",
    });
  });

  test("choosing a member to clear the blocker is written to the history", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("blocker owner"));
    await updateItem(request, item.id, { status: "waiting" });
    await signInAs(page, asha.userName, `/#item-${item.id}`);

    const saved = waitForSave(page, "PATCH", `/api/items/${item.id}`);
    await blockerSection(page).getByRole("combobox", { name: labels.blockWho }).selectOption({ label: mira.memberName });
    await saved;

    const stored = await readItem(request, item.id);
    expect(stored.blockWho).toBe(await findMemberId(request, mira.memberName));
    expect(stored.history.map((line) => line.t)).toContain("Blocker owner: Not a team member → Mira");
  });

  test("a fix date that has passed shows the red Fix date passed tag", async ({ page, request }) => {
    const item = await createTask(request, asha, uniqueTitle("blocker past fix date"));
    await updateItem(request, item.id, { status: "waiting", blockEta: "2025-03-04" });

    await signInAs(page, asha.userName, `/#item-${item.id}`);

    await expect(blockerSection(page).getByText("Fix date passed (Mar 4, 2025)", { exact: true })).toBeVisible();
  });

  test("a member cannot change the blocker of someone else's item", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("member blocker"));
    await updateItem(request, item.id, { status: "waiting" });

    const response = await request.patch(`/api/items/${item.id}`, {
      headers: await headersFor(request, mira.userName),
      data: { blockNote: "Not mine to say", blockDept: "Sales" },
    });

    expect(response.status()).toBe(403);
    expect(await readItem(request, item.id)).toMatchObject({ blockNote: "", blockDept: null });
  });
});

test.describe("Waiting on (F27)", () => {
  test("adding a task this relies on shows Waiting on 1, and Holding up on the other task", async ({ page, request }) => {
    const main = await createTask(request, asha, uniqueTitle("waits on main"), { due: "2027-06-30" });
    const other = await createTask(request, asha, uniqueTitle("waits on other"));
    await signInAs(page, asha.userName, `/#item-${main.id}`);

    const saved = waitForSave(page, "PATCH", `/api/items/${main.id}`);
    await waitingOnSection(page).getByRole("combobox", { name: labels.dependencyPicker }).selectOption({ label: `${other.title} · ${asha.memberName}` });
    await saved;

    await expect(waitingOnSection(page).getByText("⛓ Waiting on 1", { exact: true })).toBeVisible();
    expect((await readItem(request, main.id)).dependsOn).toEqual([other.id]);
    await waitingOnSection(page).getByRole("list", { name: labels.waitingOnList }).getByRole("button", { name: other.title, exact: true }).click();
    await expect(waitingOnSection(page).getByRole("group", { name: labels.holdingUp }).getByRole("button", { name: main.title })).toBeVisible();
  });

  test("an overdue task this relies on shows may delay", async ({ page, request }) => {
    const main = await createTask(request, asha, uniqueTitle("may delay main"), { due: "2027-06-30" });
    const overdue = await createTask(request, asha, uniqueTitle("may delay overdue"), { due: "2025-01-01" });
    await updateItem(request, main.id, { dependsOn: [overdue.id] });

    await signInAs(page, asha.userName, `/#item-${main.id}`);

    await expect(waitingOnSection(page).getByText("⛓ Waiting on 1 · may delay", { exact: true })).toBeVisible();
    await expect(waitingOnSection(page).getByText(`May delay this: ${overdue.title} (overdue)`)).toBeVisible();
  });

  test("a removed task this relies on is no longer waited on", async ({ page, request }) => {
    const main = await createTask(request, asha, uniqueTitle("remove dependency main"));
    const other = await createTask(request, asha, uniqueTitle("remove dependency other"));
    await updateItem(request, main.id, { dependsOn: [other.id] });
    await signInAs(page, asha.userName, `/#item-${main.id}`);

    const saved = waitForSave(page, "PATCH", `/api/items/${main.id}`);
    await waitingOnSection(page).getByRole("button", { name: `Remove ${other.title}` }).click();
    await saved;

    await expect(waitingOnSection(page).getByText(messages.nothingWaitedOn)).toBeVisible();
    expect((await readItem(request, main.id)).dependsOn).toEqual([]);
  });

  test("the server refuses an item waiting on itself", async ({ request }) => {
    const item = await createTask(request, asha, uniqueTitle("waits on itself"));

    const response = await request.patch(`/api/items/${item.id}`, { headers: await headersFor(request, asha.userName), data: { dependsOn: [item.id] } });

    expect(response.status()).toBe(400);
    expect((await response.json()).error).toContain(messages.cannotWaitOnItself);
    expect((await readItem(request, item.id)).dependsOn).toEqual([]);
  });

  test("a member cannot change what someone else's item waits on", async ({ request }) => {
    const main = await createTask(request, asha, uniqueTitle("member dependency main"));
    const other = await createTask(request, asha, uniqueTitle("member dependency other"));

    const response = await request.patch(`/api/items/${main.id}`, { headers: await headersFor(request, mira.userName), data: { dependsOn: [other.id] } });

    expect(response.status()).toBe(403);
    expect((await readItem(request, main.id)).dependsOn).toEqual([]);
  });
});
