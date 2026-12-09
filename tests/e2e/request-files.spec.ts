import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 5-4: Files & links on pipeline requests (SPEC F25; brief docs/briefs/5-pipeline.md section 6).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (requestForm L:1986 filesSec(x); filesSec L:1880-1888) and
 * from the item drawer tests in files-blockers-dependencies.spec.ts, which the request drawer copies:
 * - The request drawer has the item drawer's "Files & links" section after "Creative brief": "Link URL", "Link label",
 *   "Add link", "Upload file (up to 20 MB)". "example.com/brief" is stored as "https://example.com/brief".
 * - Remove toasts "Removed" with "Undo"; Undo brings it back. History: "Link added: <label>", "File added: <name>".
 * - Only http(s) links (DECISIONS 2026-12-08). Changes need `pipeline`; an unlinked account is refused.
 * - Converting copies the request's files to the new item with the same stored file (decision 9); removing the
 *   request's file must not touch the item's copy (section 6).
 *
 * Not tested here: a member without `pipeline` (every seeded role has it and no route changes permissions yet).
 */

// The screen labels from the item drawer's Files & links section (brief section 6: same labels).
const labels = {
  devUserPicker: "Dev user",
  drawer: "Edit",
  filesSection: "Files & links",
  filesList: "Files and links",
  linkUrl: "Link URL",
  linkLabel: "Link label",
  addLink: "Add link",
  uploadButton: "Upload file (up to 20 MB)",
  undoButton: "Undo",
  historySection: "History",
};

// The texts these tests expect.
const messages = {
  noFiles: "No files or links yet.",
  removed: "Removed",
  httpLinkOnly: "Enter a link that starts with http:// or https://.",
  unlinked: "No team member is linked to this email.",
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira", email: "mira@example.com" };

// The small text file the upload tests send.
const notesFile = { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Request notes for the e2e test.\n") };

type StoredAttachment = { id: number; kind: "link" | "file"; url: string; label: string | null; name: string | null; size: number | null; type: string | null };
type StoredRecord = { id: number; attachments: StoredAttachment[] };

// Makes a title no other test or run uses.
function uniqueTitle(what: string) {
  return `e2e request files ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Adds a request through the API as Asha and returns its id.
async function createRequest(request: APIRequestContext, title: string): Promise<number> {
  const response = await request.post("/api/requests", { headers: await headersFor(request, asha.userName), data: { title, priority: "medium" } });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Uploads the small text file to a request as Asha and returns the stored attachment.
async function uploadNotesFile(request: APIRequestContext, requestId: number): Promise<StoredAttachment> {
  const response = await request.post(`/api/requests/${requestId}/files`, { headers: await headersFor(request, asha.userName), multipart: { file: notesFile } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Reads one request with its attachments as Asha.
async function readRequest(request: APIRequestContext, id: number): Promise<StoredRecord> {
  return (await request.get(`/api/requests/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Reads one item with its attachments as Asha.
async function readItem(request: APIRequestContext, id: number): Promise<StoredRecord> {
  return (await request.get(`/api/items/${id}`, { headers: await headersFor(request, asha.userName) })).json();
}

// Opens the app at the given address and signs in with the dev login as a seeded user.
async function signInAs(page: Page, userName: string, address = "/") {
  await page.goto(address);
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// The request drawer's "Files & links" section.
function filesSection(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer }).getByRole("region", { name: labels.filesSection });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// Waits for the next answer to a request whose method and address match, and checks the server accepted it.
async function waitForSave(page: Page, method: string, addressPart: string) {
  const saved = await page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart));
  expect(saved.status()).toBeLessThan(300);
}

test.describe("Files & links in the request drawer (F25)", () => {
  test("a link added with a label is saved with https:// in front and shows in History", async ({ page, request }) => {
    const id = await createRequest(request, uniqueTitle("add link"));
    await signInAs(page, asha.userName, `/#request-${id}`);
    await expect(filesSection(page).getByText(messages.noFiles)).toBeVisible();

    await filesSection(page).getByRole("textbox", { name: labels.linkUrl }).fill("example.com/brief");
    await filesSection(page).getByRole("textbox", { name: labels.linkLabel }).fill("Brief");
    const saved = waitForSave(page, "POST", `/api/requests/${id}/links`);
    await filesSection(page).getByRole("button", { name: labels.addLink }).click();
    await saved;

    const listedLink = filesSection(page).getByRole("list", { name: labels.filesList }).getByRole("link", { name: "Brief" });
    await expect(listedLink).toHaveAttribute("href", "https://example.com/brief");
    expect((await readRequest(request, id)).attachments).toMatchObject([{ kind: "link", url: "https://example.com/brief", label: "Brief" }]);
    const drawer = page.getByRole("dialog", { name: labels.drawer });
    await drawer.getByText(new RegExp(`^${labels.historySection} \\(\\d+\\)$`)).click();
    await expect(drawer.getByText("Link added: Brief")).toBeVisible();
  });

  test("an uploaded text file is listed under its name", async ({ page, request }) => {
    const id = await createRequest(request, uniqueTitle("upload"));
    await signInAs(page, asha.userName, `/#request-${id}`);

    const saved = waitForSave(page, "POST", `/api/requests/${id}/files`);
    const chooser = page.waitForEvent("filechooser");
    await filesSection(page).getByRole("button", { name: labels.uploadButton }).click();
    await (await chooser).setFiles(notesFile);
    await saved;

    await expect(filesSection(page).getByRole("list", { name: labels.filesList }).getByRole("link", { name: notesFile.name })).toBeVisible();
    expect((await readRequest(request, id)).attachments).toMatchObject([
      { kind: "file", name: notesFile.name, size: notesFile.buffer.length, type: notesFile.mimeType },
    ]);
  });

  test("a removed file comes back with Undo", async ({ page, request }) => {
    const id = await createRequest(request, uniqueTitle("remove"));
    await uploadNotesFile(request, id);
    await signInAs(page, asha.userName, `/#request-${id}`);

    await filesSection(page).getByRole("button", { name: `Remove ${notesFile.name}` }).click();
    await expect(toast(page, messages.removed)).toBeVisible();
    await expect.poll(async () => (await readRequest(request, id)).attachments).toHaveLength(0);
    await toast(page, messages.removed).getByRole("button", { name: labels.undoButton }).click();

    await expect(filesSection(page).getByRole("link", { name: notesFile.name })).toBeVisible();
    await expect.poll(async () => (await readRequest(request, id)).attachments.map((file) => file.name)).toEqual([notesFile.name]);
  });
});

test.describe("Request files and links through the API (F25)", () => {
  test("the server refuses a javascript: link on a request", async ({ request }) => {
    const id = await createRequest(request, uniqueTitle("javascript"));
    const response = await request.post(`/api/requests/${id}/links`, {
      headers: await headersFor(request, asha.userName),
      data: { url: "javascript:alert(1)", label: "Click me" },
    });
    expect(response.status()).toBe(400);
    expect((await response.json()).error).toContain(messages.httpLinkOnly);
    expect((await readRequest(request, id)).attachments).toHaveLength(0);
  });

  test("an unlinked account cannot add a link to a request", async ({ request }) => {
    const id = await createRequest(request, uniqueTitle("unlinked"));
    const ashaHeaders = await headersFor(request, asha.userName);
    const miraMemberId = await findMemberId(request, mira.memberName);
    const cleared = await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: null } });
    expect(cleared.status(), await cleared.text()).toBe(200);
    try {
      const response = await request.post(`/api/requests/${id}/links`, {
        headers: await headersFor(request, mira.userName),
        data: { url: "https://example.com/brief" },
      });
      expect(response.status()).toBe(403);
      expect((await response.json()).error).toBe(messages.unlinked);
    } finally {
      await request.patch(`/api/members/${miraMemberId}`, { headers: ashaHeaders, data: { email: mira.email } });
    }
    expect((await readRequest(request, id)).attachments).toHaveLength(0);
  });

  test("converted work keeps its copy of a file after the request's file is removed", async ({ request }) => {
    const id = await createRequest(request, uniqueTitle("convert file"));
    const requestFile = await uploadNotesFile(request, id);
    const headers = await headersFor(request, asha.userName);
    const converted = await request.post(`/api/requests/${id}/convert`, { headers, data: { kind: "task", goalId: "_adhoc", actType: "c_blog" } });
    expect(converted.status(), await converted.text()).toBe(200);
    const itemId = (await converted.json()).item.id;
    expect((await readItem(request, itemId)).attachments).toMatchObject([{ kind: "file", name: notesFile.name }]);

    const removed = await request.patch(`/api/attachments/${requestFile.id}`, { headers, data: { deleted: true } });
    expect(removed.status(), await removed.text()).toBe(200);

    expect((await readRequest(request, id)).attachments).toHaveLength(0);
    const itemFiles = (await readItem(request, itemId)).attachments;
    expect(itemFiles).toMatchObject([{ kind: "file", name: notesFile.name }]);
    const download = await request.get(itemFiles[0]!.url, { headers });
    expect(download.status()).toBe(200);
    expect(await download.body()).toEqual(notesFile.buffer);
  });
});
