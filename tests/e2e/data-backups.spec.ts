import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 8-4: the Data & backups tab of Settings (SPEC F46; brief docs/briefs/8-admin.md decisions 10-14 and 16,
 * section 5 "8-4").
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page needs Claude's runtime for data and
 * downloads ("Downloads are not available in this view."), so it was read from the code:
 * - setData (L:3157-3166): panel "Export" with "Download everything (JSON)" and one button per CSV; panel "Trash
 *   kept 30 days" with rows "<title>" / "<collection> · deleted <time> by <first name>" and "Restore", or "The trash
 *   is empty."; panel "Database use" with "<collection>: <count>" for each collection. The Backups panel is not built
 *   (decision 13).
 * - ACT.expjson (L:3152): { app, schemaVersion, exportedAt, exportedBy, timezone, dictionary, settings, collections }.
 *   Our platform (decision 10): exportedBy is the member id, the file is marketing-desk-<India day>.json, and
 *   collections.notifs holds only the caller's own notifications (legacy exported everyone's).
 * - ACT.expcsv (L:3153-3159) and csvOf (L:3151): the SPEC:555 columns. Our platform (decision 11 and the security
 *   checklist): file <collection>.csv, a cell starting with =, +, - or @ gets a leading "'", and kpis.csv is not
 *   offered: the route answers 404 "kpis.csv comes with KPIs in slice 9.".
 * - DEMO panel (L:4108-4109): heading "DEMO and placeholder data <n> records labelled DEMO", one row per DEMO record,
 *   and for the admin only "Move all DEMO records to the trash" with confirm "Move <n> DEMO records to the trash?" /
 *   "Move to trash" (L:4111). Our toast (decision 14): "Moved <n> DEMO record(s) to the trash". The server refuses a
 *   non-admin with 403 "Only Amit can change DEMO labels." (decision 1).
 *
 * Screen names assumed (not in the brief): the trash rows are list items inside the "Trash" panel; the DEMO confirm is
 * a dialog named by its question with a "Move to trash" button; "Database use" shows "<collection>: <count>".
 *
 * Test data: every record gets a unique title, so each test passes alone on an empty database. Tests run one at a
 * time (playwright.config.ts), so "Move all DEMO records to the trash" only moves records that exist at that moment.
 */

// The screen labels from brief section 5 and the legacy lines above.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  settingsLink: /^Settings/,
  pageTitle: "Settings",
  dataTab: "Data & backups",
  downloadJson: "Download everything (JSON)",
  csvButtons: ["items.csv", "goals.csv", "requests.csv", "checkins.csv"],
  kpisCsvButton: "kpis.csv",
  trashHeading: /^Trash/,
  databaseUseHeading: /^Database use/,
  demoHeading: /^DEMO and placeholder data/,
  moveDemoToTrash: "Move all DEMO records to the trash",
  demoConfirmDialog: /DEMO records to the trash\?/,
  moveToTrashButton: "Move to trash",
  restoreButton: "Restore",
};

// The texts these tests expect on screen and from the server.
const messages = {
  trashEmpty: "The trash is empty.",
  demoRefused: "Only Amit can change DEMO labels.",
  kpisCsvMissing: "kpis.csv comes with KPIs in slice 9.",
};

// The CSV header lines of SPEC:555.
const csvHeaders: Record<string, string> = {
  items:
    "id,kind,title,status,health,priority,owner,helpers,cadence,start,due,workType,brand,goal,contentType,publishDate,progressPct,subtasks,milestones,requestId,archived,createdAt,details",
  goals: "id,title,quarter,status,owner,brand,progressPct,metric,target,current,linkedWork",
  requests: "id,title,type,stage,brand,requester,account,neededBy,priority,assignee,convertedTo,source,createdAt",
  checkins: "date,member,item,status,note",
};

// The keys of the DataExport contract (packages/shared) and of its collections.
const exportKeys = ["app", "schemaVersion", "exportedAt", "exportedBy", "timezone", "settings", "dictionary", "collections"];
const collectionKeys = ["members", "goals", "items", "requests", "comments", "notifs", "checkins", "updates", "kpis", "trash"];

// The seeded dev users: Asha is the admin, Mira is a member.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type DevUser = { userName: string; memberName: string };
type RecordType = "items" | "goals" | "requests";
type TrashEntry = { type: RecordType; id: number; title: string };
type ExportedRecord = { id: number; type?: string; to?: number; kind?: string; ref?: { type: string; id: number } };
type DataExport = Record<string, unknown> & {
  app: string;
  schemaVersion: number;
  exportedBy: number;
  timezone: string;
  collections: Record<string, ExportedRecord[]>;
};

// Makes a title no other test or run uses, so tests never touch each other's records.
function uniqueTitle(what: string) {
  return `e2e data ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Creates an Ad hoc task as `creator`, owned by `owner`, and returns its id. An owner who is someone else gets an
// "assigned" notification.
async function createTask(request: APIRequestContext, creator: DevUser, owner: DevUser, title: string): Promise<number> {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, creator.userName),
    data: { kind: "task", title, owner: await findMemberId(request, owner.memberName), goalId: "_adhoc", actType: "c_blog" },
  });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Posts a comment as Mira on her item that @mentions the given member (written `@{id}` as the browser stores it),
// which sends that member a "mention" notification.
async function mentionAsMira(request: APIRequestContext, itemId: number, memberId: number) {
  const response = await request.post("/api/comments", {
    headers: await headersFor(request, mira.userName),
    data: { ref: { type: "items", id: itemId }, text: `@{${memberId}} please look` },
  });
  expect(response.status(), await response.text()).toBe(201);
}

// Creates an item, goal or request as Asha with the given title and returns its id.
async function createRecord(request: APIRequestContext, type: RecordType, title: string): Promise<number> {
  if (type === "items") return createTask(request, asha, asha, title);
  const data = type === "goals" ? { title, quarter: "2026-Q4" } : { title, reqType: "video", priority: "medium" };
  const response = await request.post(`/api/${type}`, { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBe(201);
  return (await response.json()).id;
}

// Labels a record DEMO as Asha (an admin may change the label).
async function markDemo(request: APIRequestContext, type: RecordType, id: number) {
  const response = await request.patch(`/api/${type}/${id}`, { headers: await headersFor(request, asha.userName), data: { demo: true } });
  expect(response.status(), await response.text()).toBe(200);
}

// Moves a record to the trash as Asha.
async function deleteRecord(request: APIRequestContext, type: RecordType, id: number) {
  const response = await request.delete(`/api/${type}/${id}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
}

// Lists the trash as Asha.
async function readTrash(request: APIRequestContext): Promise<TrashEntry[]> {
  return (await request.get("/api/trash", { headers: await headersFor(request, asha.userName) })).json();
}

// Reads the JSON export through the API as the given user.
async function readExport(request: APIRequestContext, userName: string): Promise<DataExport> {
  const response = await request.get("/api/export.json", { headers: await headersFor(request, userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Reads one CSV export through the API as Asha, without a leading byte-order mark.
async function readCsv(request: APIRequestContext, collection: string) {
  const response = await request.get(`/api/export/${collection}.csv`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return (await response.text()).replace(/^﻿/, "");
}

// Opens the app, signs in with the dev login as a seeded user and opens Settings → Data & backups.
async function openDataTabAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.settingsLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle, exact: true })).toBeVisible();
  const tab = page.getByRole("button", { name: labels.dataTab, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
}

// Clicks a download button and returns the file's suggested name and text (without a byte-order mark).
async function downloadFrom(page: Page, buttonName: string) {
  const downloaded = page.waitForEvent("download");
  await page.getByRole("button", { name: buttonName, exact: true }).click();
  const download = await downloaded;
  const text = (await readFile(await download.path(), "utf8")).replace(/^﻿/, "");
  return { fileName: download.suggestedFilename(), text };
}

// The panel (section) whose heading matches the given name; the last match is the innermost one.
function panel(page: Page, heading: string | RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) }).last();
}

// The row of the Trash panel that shows the given title.
function trashRow(page: Page, title: string) {
  return panel(page, labels.trashHeading).getByRole("listitem").filter({ hasText: title });
}

// The toast showing the given text.
function toast(page: Page, text: string | RegExp) {
  return page.getByRole("status").filter({ hasText: text });
}

// Kept first in the file: on a new database the trash is empty only before any test deletes something.
test("the Trash panel says the trash is empty when nothing was deleted", async ({ page, request }) => {
  test.skip((await readTrash(request)).length > 0, "Another test already deleted records in this database.");
  await openDataTabAs(page, asha.userName);
  await expect(panel(page, labels.trashHeading)).toContainText(messages.trashEmpty);
});

test("the Data & backups tab shows the JSON download and the four CSV buttons, without kpis.csv", async ({ page }) => {
  await openDataTabAs(page, asha.userName);
  await expect(page.getByRole("button", { name: labels.downloadJson, exact: true })).toBeVisible();
  for (const name of labels.csvButtons) await expect(page.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: labels.kpisCsvButton, exact: true })).toHaveCount(0);
});

test("Download everything (JSON) saves marketing-desk-<today>.json with the contract's keys", async ({ page, request }) => {
  await openDataTabAs(page, asha.userName);
  const { fileName, text } = await downloadFrom(page, labels.downloadJson);
  expect(fileName).toBe(`marketing-desk-${indiaToday()}.json`);
  const data: DataExport = JSON.parse(text);
  expect(Object.keys(data).sort()).toEqual([...exportKeys].sort());
  expect(Object.keys(data.collections).sort()).toEqual([...collectionKeys].sort());
  expect(data).toMatchObject({ app: "Marketing Desk", schemaVersion: 1, timezone: "Asia/Kolkata" });
  expect(data.exportedBy).toBe(await findMemberId(request, asha.memberName));
});

test("the JSON export holds only the caller's own notifications", async ({ page, request }) => {
  const miraItem = await createTask(request, asha, mira, uniqueTitle("for mira"));
  const ashaId = await findMemberId(request, asha.memberName);
  await mentionAsMira(request, miraItem, ashaId);
  await openDataTabAs(page, asha.userName);
  const notifs = (JSON.parse((await downloadFrom(page, labels.downloadJson)).text) as DataExport).collections.notifs;
  expect(notifs.every((notification) => notification.to === ashaId)).toBe(true);
  expect(notifs.some((notification) => notification.kind === "mention" && notification.ref?.id === miraItem)).toBe(true);
  expect(notifs.some((notification) => notification.kind === "assigned" && notification.ref?.id === miraItem)).toBe(false);
});

test("a deleted item is left out of the JSON export's items", async ({ request }) => {
  const id = await createTask(request, asha, asha, uniqueTitle("deleted not exported"));
  await deleteRecord(request, "items", id);
  const data = await readExport(request, asha.userName);
  expect(data.collections.items.some((item) => item.id === id)).toBe(false);
  expect(data.collections.trash.some((entry) => entry.type === "items" && entry.id === id)).toBe(true);
});

test("items.csv downloads with exactly the SPEC columns", async ({ page }) => {
  await openDataTabAs(page, asha.userName);
  const { fileName, text } = await downloadFrom(page, "items.csv");
  expect(fileName).toBe("items.csv");
  expect(text.split(/\r?\n/)[0]).toBe(csvHeaders.items);
});

test("goals.csv, requests.csv and checkins.csv have exactly the SPEC columns", async ({ request }) => {
  for (const collection of ["goals", "requests", "checkins"]) {
    expect((await readCsv(request, collection)).split(/\r?\n/)[0], collection).toBe(csvHeaders[collection]);
  }
});

test("a title starting with = comes out of items.csv with a leading '", async ({ request }) => {
  const title = `=1+1 ${uniqueTitle("formula")}`;
  await createTask(request, asha, asha, title);
  const rows = (await readCsv(request, "items")).split(/\r?\n/);
  const row = rows.find((line) => line.includes(title.slice(1)))!;
  expect(row).toContain(`'${title}`);
  expect(row).not.toMatch(/(^|,)"?=1\+1/);
});

test("kpis.csv is refused with 404 until KPIs come in slice 9", async ({ request }) => {
  const response = await request.get("/api/export/kpis.csv", { headers: await headersFor(request, asha.userName) });
  expect(response.status()).toBe(404);
  expect((await response.json()).error).toBe(messages.kpisCsvMissing);
});

for (const type of ["items", "goals", "requests"] as const) {
  test(`a deleted ${type} record is listed in the trash and Restore brings it back`, async ({ page, request }) => {
    const title = uniqueTitle(`trash ${type}`);
    const id = await createRecord(request, type, title);
    await deleteRecord(request, type, id);
    await openDataTabAs(page, asha.userName);
    const row = trashRow(page, title);
    await expect(row).toContainText(new RegExp(`${type} · deleted .+ by ${asha.memberName}`));
    const restored = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes(`/api/trash/${type}/${id}/restore`));
    await row.getByRole("button", { name: labels.restoreButton, exact: true }).click();
    expect((await restored).status()).toBe(200);
    await expect(row).toHaveCount(0);
    expect((await readTrash(request)).some((entry) => entry.type === type && entry.id === id)).toBe(false);
  });
}

test("Database use shows the count of each collection of the export", async ({ page, request }) => {
  await createTask(request, asha, asha, uniqueTitle("counted"));
  const exported = page.waitForResponse((response) => response.url().includes("/api/export.json"));
  await openDataTabAs(page, asha.userName);
  const collections = ((await (await exported).json()) as DataExport).collections;
  for (const name of collectionKeys) {
    await expect(panel(page, labels.databaseUseHeading)).toContainText(`${name}: ${collections[name].length}`);
  }
});

test("the DEMO panel lists DEMO items, goals and requests", async ({ page, request }) => {
  const titles: string[] = [];
  for (const type of ["items", "goals", "requests"] as const) {
    const title = uniqueTitle(`demo listed ${type}`);
    await markDemo(request, type, await createRecord(request, type, title));
    titles.push(title);
  }
  await openDataTabAs(page, asha.userName);
  for (const title of titles) await expect(panel(page, labels.demoHeading)).toContainText(title);
});

test("Move all DEMO records to the trash asks first, toasts the count and puts them in the trash", async ({ page, request }) => {
  const titles: string[] = [];
  for (const type of ["items", "goals", "requests"] as const) {
    const title = uniqueTitle(`demo trashed ${type}`);
    await markDemo(request, type, await createRecord(request, type, title));
    titles.push(title);
  }
  await openDataTabAs(page, asha.userName);
  await page.getByRole("button", { name: labels.moveDemoToTrash, exact: true }).click();
  const confirm = page.getByRole("dialog", { name: labels.demoConfirmDialog });
  const moved = page.waitForResponse((response) => response.url().includes("/api/demo/trash-all"));
  await confirm.getByRole("button", { name: labels.moveToTrashButton, exact: true }).click();
  const answer = await moved;
  expect(answer.status()).toBe(200);
  const { trashed } = await answer.json();
  expect(trashed).toBeGreaterThanOrEqual(3);
  await expect(toast(page, `Moved ${trashed} DEMO record`)).toBeVisible();
  for (const title of titles) await expect(trashRow(page, title)).toBeVisible();
});

test("a member does not get the Move all DEMO records to the trash button", async ({ page, request }) => {
  const title = uniqueTitle("demo seen by member");
  await markDemo(request, "items", await createTask(request, asha, asha, title));
  await openDataTabAs(page, mira.userName);
  await expect(panel(page, labels.demoHeading)).toContainText(title);
  await expect(page.getByRole("button", { name: labels.moveDemoToTrash })).toHaveCount(0);
});

test("the server refuses Move all DEMO records to the trash from a member", async ({ request }) => {
  const id = await createTask(request, asha, asha, uniqueTitle("demo kept"));
  await markDemo(request, "items", id);
  const response = await request.post("/api/demo/trash-all", { headers: await headersFor(request, mira.userName), data: {} });
  expect(response.status()).toBe(403);
  expect((await response.json()).error).toBe(messages.demoRefused);
  expect((await readTrash(request)).some((entry) => entry.type === "items" && entry.id === id)).toBe(false);
});
