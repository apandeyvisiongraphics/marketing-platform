import { readFile } from "node:fs/promises";
import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 9-1: KPIs (SPEC F34; brief docs/briefs/9-dashboards.md decisions 1-6, 15, 16 and section 5 "9-1").
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so it cannot hold a KPI or a value in a browser; the behaviour is read
 * from the code:
 * - Page (VIEWR.kpis L:2996-3035): "Manage KPIs" for the admin only, "Enter values" / "Done entering". In entering mode
 *   each typed (not automatic) KPI has a number input for the shown month; a change saves and toasts
 *   "Saved <name> for <Mon YY>" (CHG.kval L:3036-3039). An empty input clears the month (decision 6).
 * - Headline tiles show the month's value coloured by kStatus (L:2976): up: v ≥ t ok, v ≥ 0.8t risk, else off; down:
 *   v ≤ t ok, v ≤ 1.2t risk, else off. Tile footer "Target ≥ <t>" or "Target ≤ <t>".
 * - One table per group (KPI, Target, six months, Trend); "Team delivery" adds "calculated from Marketing Desk".
 * - Manage KPIs (ACT.kmanage L:3044-3047): one button per KPI and "+ Add KPI"; kForm (L:3049-3073): "New KPI" /
 *   "Edit KPI", toast "KPI saved". A brand-level KPI without a brand is refused (decision 2, server message
 *   "brand: Choose the brand for a brand-level KPI.").
 * - Automatic "requests" (autoKpi L:2986): the requests created that month; it has no input when entering values.
 * - Quarterly view (L:3940-3963): counts add up the three months; quarter target = monthly × 3, "≥ <3t>".
 * - Goal drawer (goalKpiSec L:3966-3974): "Linked KPIs", select "+ Link a KPI…", empty text, unlink per KPI.
 * - kpis.csv (decision 15): `kpi,group,month,value,target,unit`.
 * - Refusals (decision 1): definitions by a non-admin 403 "Only Amit can change KPI definitions."; values without
 *   `numbers` 403 "Your role cannot enter numbers. Ask Priyanka or Amit."; PUT on an automatic KPI 400
 *   "This KPI is calculated from Marketing Desk.". Members have `numbers` by default (defaults.ts PERMS).
 *
 * Screen names assumed (not spelled out in the brief): the side menu link is "KPIs" in the "Main menu" navigation; a
 * value input is a spinbutton named "<KPI name> for <Month>" with the month written "December 2026" or "Dec 26"; the
 * toast month is "Dec 26" (legacy fmtM); a headline tile is the smallest element holding the KPI name and
 * "Target ≥|≤ …", and its value element carries the status class ok / risk / off (legacy .kv classes); a group table
 * sits in a section headed by the group name; Monthly month headers read "Dec 26" (legacy fmtM short); the Quarterly
 * table's last column is the shown quarter and its target cell reads "≥ <3t>"; the goal
 * drawer's KPI select is a combobox named like "Link a KPI" whose option text holds the KPI name.
 *
 * Test data: KPIs are global, so every KPI gets a unique name starting with "e2e kpi" and is archived after the test.
 * Automatic KPIs are made with POST then PATCH { auto: "requests" } as the admin (coordinator's note).
 */

// The screen labels from brief section 5 "9-1".
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  kpisLink: /^KPIs/,
  pageTitle: "KPIs",
  manageKpis: "Manage KPIs",
  enterValues: "Enter values",
  doneEntering: "Done entering",
  quarterly: "Quarterly",
  manageDialog: "Manage KPIs",
  addKpi: "+ Add KPI",
  newKpiDialog: "New KPI",
  editKpiDialog: "Edit KPI",
  name: "Name",
  group: "Group",
  unit: "Unit",
  level: "Level",
  target: "Target (monthly)",
  source: "Source",
  archived: "Archived",
  save: "Save",
  linkKpi: /Link a KPI/,
  settingsLink: /^Settings/,
  dataTab: "Data & backups",
  kpisCsv: "kpis.csv",
};

// The texts these tests expect on screen and from the server.
const messages = {
  kpiSaved: "KPI saved",
  brandMissing: "Choose the brand for a brand-level KPI.",
  definitionsRefused: "Only Amit can change KPI definitions.",
  numbersRefused: "Your role cannot enter numbers. Ask Priyanka or Amit.",
  automaticRefused: "This KPI is calculated from Marketing Desk.",
  teamDeliveryNote: "calculated from Marketing Desk",
  quarterlyNote: "Quarterly view: counts and spend add up the three months",
  noKpiLinked: "No KPI linked. Link the KPI records that show whether this goal is being met.",
  csvHeader: "kpi,group,month,value,target,unit",
};

// The seeded dev users: Asha is the admin, Mira a member.
const asha = { userName: "Asha Admin" };
const mira = { userName: "Mira Member" };

type Kpi = { id: number; name: string; group: string; target: number | null; archived: boolean; auto: string | null };
type KpiValue = { kpiId: number; month: string; v: number | null; auto: boolean };
type KpiFields = Partial<{ group: string; unit: string; target: number | null; dir: "up" | "down"; headline: boolean }>;

// The goals a test created, archived after it.
let createdGoalIds: number[] = [];

// Makes a KPI name no other test or run uses (no word such as "rate" that would change the Quarterly sum).
function uniqueName(what: string) {
  return `e2e kpi ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
}

// Escapes a text so it can be matched literally inside a regular expression.
function escapeForPattern(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// This month in India (the app's month) as YYYY-MM.
function indiaMonth() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date()).slice(0, 7);
}

// A month as the browser shows legacy fmtM: short "Dec 26" or long "December 2026". Built by hand, because Node's
// own date text writes the short form as "Dec ’26".
function monthLabel(month: string, long: boolean) {
  const [year, monthNumber] = month.split("-").map(Number);
  const monthName = new Date(Date.UTC(year, monthNumber - 1, 1)).toLocaleDateString("en-US", { timeZone: "UTC", month: long ? "long" : "short" });
  return long ? `${monthName} ${year}` : `${monthName} ${String(year).slice(2)}`;
}

// A select of the KPI form. Its name starts with the label and goes on with the chosen option ("Group Google Ads"),
// since the select sits inside its label.
function formSelect(form: Locator, label: string) {
  return form.getByRole("combobox", { name: new RegExp(`^${escapeForPattern(label)}\\b`) });
}

// The three months (YYYY-MM) of the quarter that holds the given month.
function quarterMonths(month: string) {
  const year = month.slice(0, 4);
  const firstMonth = Math.floor((Number(month.slice(5, 7)) - 1) / 3) * 3 + 1;
  return [0, 1, 2].map((step) => `${year}-${String(firstMonth + step).padStart(2, "0")}`);
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Creates a company-level KPI as Asha with every field the contract requires, then returns it.
async function createKpi(request: APIRequestContext, name: string, fields: KpiFields = {}): Promise<Kpi> {
  const data = {
    name,
    group: "Email",
    unit: "#",
    target: 100,
    dir: "up",
    source: null,
    headline: false,
    level: "company",
    brand: null,
    member: null,
    archived: false,
    ...fields,
  };
  const response = await request.post("/api/kpis", { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBe(201);
  return response.json();
}

// Creates a "requests" automatic KPI in Team delivery: POST, then PATCH { auto } as Asha.
async function createRequestsKpi(request: APIRequestContext, name: string): Promise<Kpi> {
  const kpi = await createKpi(request, name, { group: "Team delivery", target: null });
  const response = await request.patch(`/api/kpis/${kpi.id}`, { headers: await headersFor(request, asha.userName), data: { auto: "requests" } });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Saves one month's value of a KPI through the API as Asha.
async function putValue(request: APIRequestContext, kpiId: number, month: string, v: number | null) {
  const response = await request.put(`/api/kpi-values/${kpiId}/${month}`, { headers: await headersFor(request, asha.userName), data: { v } });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads one KPI from the KPI list, archived ones included.
async function readKpi(request: APIRequestContext, id: number): Promise<Kpi | undefined> {
  const kpis: Kpi[] = await (await request.get("/api/kpis", { headers: await headersFor(request, asha.userName) })).json();
  return kpis.find((kpi) => kpi.id === id);
}

// Reads a KPI's value for one month from GET /api/kpi-values, or undefined when there is none.
async function readValue(request: APIRequestContext, kpiId: number, month: string): Promise<KpiValue | undefined> {
  const response = await request.get(`/api/kpi-values?from=${month}&to=${month}`, { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  const values: KpiValue[] = await response.json();
  return values.find((value) => value.kpiId === kpiId);
}

// Creates a request as Asha, which counts for this month's "requests" automatic KPI.
async function createRequest(request: APIRequestContext) {
  const data = { title: uniqueName("request"), reqType: "video", priority: "medium" };
  const response = await request.post("/api/requests", { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBe(201);
}

// Creates a goal as Asha and returns its id; it is archived after the test.
async function createGoal(request: APIRequestContext): Promise<number> {
  const data = { title: uniqueName("goal"), quarter: "2026-Q4" };
  const response = await request.post("/api/goals", { headers: await headersFor(request, asha.userName), data });
  expect(response.status(), await response.text()).toBe(201);
  const id: number = (await response.json()).id;
  createdGoalIds.push(id);
  return id;
}

// Sets which KPIs a goal links, as Asha.
async function linkKpis(request: APIRequestContext, goalId: number, kpiIds: number[]) {
  const response = await request.patch(`/api/goals/${goalId}`, { headers: await headersFor(request, asha.userName), data: { kpiIds } });
  expect(response.status(), await response.text()).toBe(200);
}

// Reads the KPI ids a goal links.
async function readGoalKpiIds(request: APIRequestContext, goalId: number): Promise<number[]> {
  const goals: { id: number; kpiIds: number[] }[] = await (await request.get("/api/goals", { headers: await headersFor(request, asha.userName) })).json();
  return goals.find((goal) => goal.id === goalId)!.kpiIds;
}

// Sets one permission cell for a role through the API as Asha.
async function setPermission(request: APIRequestContext, permission: string, role: string, allowed: boolean) {
  const response = await request.put(`/api/settings/perms/${permission}/${role}`, { headers: await headersFor(request, asha.userName), data: { allowed } });
  expect(response.status(), await response.text()).toBe(200);
}

// Opens the app, signs in with the dev login and opens KPIs from the side menu.
async function openKpisAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.kpisLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle, exact: true })).toBeVisible();
}

// Opens Manage KPIs and the "Edit KPI" form of one KPI.
async function openEditForm(page: Page, name: string) {
  await page.getByRole("button", { name: labels.manageKpis, exact: true }).click();
  await page.getByRole("dialog", { name: labels.manageDialog }).getByRole("button", { name, exact: true }).click();
  return page.getByRole("dialog", { name: labels.editKpiDialog });
}

// The section of one KPI group, found by its heading (Team delivery's heading also holds its note).
function groupSection(page: Page, group: string) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: new RegExp(`^${escapeForPattern(group)}`) }) }).last();
}

// The table row of one KPI, on the page or inside one group section.
function kpiRow(scope: Page | Locator, name: string) {
  return scope.getByRole("row").filter({ hasText: name });
}

// A headline tile: the smallest element holding the KPI name and its "Target ≥ / ≤" line.
function headlineTile(page: Page, name: string): Locator {
  return page.locator("div, article, li, button, a").filter({ hasText: name }).filter({ hasText: /Target [≥≤]/ }).last();
}

// The Monthly table cell of a KPI for a month, found under the column header written like "Dec 26".
async function monthCell(page: Page, name: string, month: string) {
  const row = kpiRow(page, name);
  const table = page.getByRole("table").filter({ has: row });
  const headers = (await table.getByRole("columnheader").allTextContents()).map((text) => text.trim());
  const column = headers.indexOf(monthLabel(month, false));
  expect(column, `column "${monthLabel(month, false)}" in ${headers.join(", ")}`).toBeGreaterThan(0);
  return row.locator("th, td").nth(column);
}

// The value input of a KPI for a month, as shown in "Enter values" mode.
function valueInput(page: Page, name: string, month: string) {
  const monthNames = `(${monthLabel(month, true)}|${monthLabel(month, false)})`;
  return page.getByRole("spinbutton", { name: new RegExp(`^${escapeForPattern(name)} for ${monthNames}$`) });
}

// The toast showing the given text.
function toast(page: Page, text: string | RegExp) {
  return page.getByRole("status").filter({ hasText: text });
}

// Types a value in a KPI input, leaves it so it saves, and returns the PUT's body and status.
async function typeValueAndSave(page: Page, kpiId: number, input: Locator, value: string) {
  const saved = page.waitForResponse((response) => response.request().method() === "PUT" && response.url().includes(`/api/kpi-values/${kpiId}/`));
  await input.fill(value);
  await input.press("Tab");
  const response = await saved;
  return { body: response.request().postDataJSON(), status: response.status() };
}

test.beforeEach(() => {
  createdGoalIds = [];
});

// Closes the page so no save is still waiting, archives the test KPIs and goals, and gives members `numbers` back.
test.afterEach(async ({ page, request }) => {
  await page.close();
  const headers = await headersFor(request, asha.userName);
  const kpis: Kpi[] = await (await request.get("/api/kpis", { headers })).json();
  for (const kpi of kpis.filter((each) => each.name.startsWith("e2e kpi") && !each.archived)) {
    await request.patch(`/api/kpis/${kpi.id}`, { headers, data: { archived: true } });
  }
  for (const id of createdGoalIds) await request.patch(`/api/goals/${id}`, { headers, data: { archived: true } });
  await setPermission(request, "numbers", "member", true);
});

test.describe("Managing KPI definitions (admin)", () => {
  test("the admin adds a KPI with + Add KPI and it shows in its group table", async ({ page }) => {
    const name = uniqueName("added");
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.manageKpis, exact: true }).click();
    await page.getByRole("dialog", { name: labels.manageDialog }).getByRole("button", { name: labels.addKpi, exact: true }).click();
    const form = page.getByRole("dialog", { name: labels.newKpiDialog });
    await form.getByLabel(labels.name, { exact: true }).fill(name);
    await formSelect(form, labels.group).selectOption({ label: "Email" });
    await formSelect(form, labels.unit).selectOption({ label: "Count" });
    await form.getByLabel(labels.target, { exact: true }).fill("120");
    await form.getByLabel(labels.source, { exact: true }).fill("GA4");
    await form.getByRole("button", { name: labels.save, exact: true }).click();

    await expect(toast(page, messages.kpiSaved)).toBeVisible();
    await expect(kpiRow(groupSection(page, "Email"), name)).toContainText("≥ 120");
  });

  test("a brand-level KPI without a brand shows the server's refusal and is not created", async ({ page, request }) => {
    const name = uniqueName("no brand");
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.manageKpis, exact: true }).click();
    await page.getByRole("dialog", { name: labels.manageDialog }).getByRole("button", { name: labels.addKpi, exact: true }).click();
    const form = page.getByRole("dialog", { name: labels.newKpiDialog });
    await form.getByLabel(labels.name, { exact: true }).fill(name);
    await formSelect(form, labels.level).selectOption({ label: "Brand" });
    await form.getByRole("button", { name: labels.save, exact: true }).click();

    await expect(toast(page, messages.brandMissing)).toBeVisible();
    const kpis: Kpi[] = await (await request.get("/api/kpis", { headers: await headersFor(request, asha.userName) })).json();
    expect(kpis.some((kpi) => kpi.name === name)).toBe(false);
  });

  test("editing a KPI's target saves it and the table shows the new target", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("edit target"));
    await openKpisAs(page, asha.userName);

    const form = await openEditForm(page, kpi.name);
    await form.getByLabel(labels.target, { exact: true }).fill("250");
    await form.getByRole("button", { name: labels.save, exact: true }).click();

    await expect(toast(page, messages.kpiSaved)).toBeVisible();
    expect((await readKpi(request, kpi.id))?.target).toBe(250);
    await expect(kpiRow(page, kpi.name)).toContainText("≥ 250");
  });

  test("archiving a KPI hides it from the page", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("archive"));
    await openKpisAs(page, asha.userName);
    await expect(kpiRow(page, kpi.name)).toBeVisible();

    const form = await openEditForm(page, kpi.name);
    await form.getByLabel(labels.archived, { exact: true }).check();
    await form.getByRole("button", { name: labels.save, exact: true }).click();

    await expect(toast(page, messages.kpiSaved)).toBeVisible();
    expect((await readKpi(request, kpi.id))?.archived).toBe(true);
    await page.keyboard.press("Escape");
    await expect(kpiRow(page, kpi.name)).toHaveCount(0);
  });
});

test.describe("Entering values", () => {
  test("the admin types this month's value and it is saved", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("enter"));
    const month = indiaMonth();
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.enterValues, exact: true }).click();
    await expect(page.getByRole("button", { name: labels.doneEntering, exact: true })).toBeVisible();
    const save = await typeValueAndSave(page, kpi.id, valueInput(page, kpi.name, month), "42");

    expect(save).toEqual({ body: { v: 42 }, status: 200 });
    await expect(toast(page, `Saved ${kpi.name} for ${monthLabel(month, false)}`)).toBeVisible();
    expect(await readValue(request, kpi.id, month)).toMatchObject({ kpiId: kpi.id, month, v: 42, auto: false });
  });

  test("clearing this month's value removes it", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("clear"));
    const month = indiaMonth();
    await putValue(request, kpi.id, month, 42);
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.enterValues, exact: true }).click();
    const input = valueInput(page, kpi.name, month);
    await expect(input).toHaveValue("42");
    const save = await typeValueAndSave(page, kpi.id, input, "");

    expect(save).toEqual({ body: { v: null }, status: 200 });
    expect(await readValue(request, kpi.id, month)).toBeUndefined();
  });

  test("a member (who has numbers by default) can enter a value", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("member enters"));
    const month = indiaMonth();
    await openKpisAs(page, mira.userName);

    await page.getByRole("button", { name: labels.enterValues, exact: true }).click();
    const save = await typeValueAndSave(page, kpi.id, valueInput(page, kpi.name, month), "7");

    expect(save.status).toBe(200);
    await expect(toast(page, `Saved ${kpi.name} for ${monthLabel(month, false)}`)).toBeVisible();
    expect((await readValue(request, kpi.id, month))?.v).toBe(7);
  });
});

test.describe("Headline tiles (decision 3)", () => {
  test("a headline tile is coloured ok, risk or off around its target when higher is better", async ({ page, request }) => {
    const month = indiaMonth();
    const cases = [
      { what: "up ok", v: 120, status: "ok" },
      { what: "up risk", v: 90, status: "risk" },
      { what: "up off", v: 50, status: "off" },
    ];
    const kpis = [];
    for (const each of cases) {
      const kpi = await createKpi(request, uniqueName(each.what), { headline: true, target: 100, dir: "up" });
      await putValue(request, kpi.id, month, each.v);
      kpis.push({ ...each, name: kpi.name });
    }

    await openKpisAs(page, asha.userName);

    for (const each of kpis) {
      const tile = headlineTile(page, each.name);
      await expect(tile).toContainText("Target ≥ 100");
      await expect(tile.getByText(String(each.v), { exact: true })).toHaveClass(new RegExp(`\\b${each.status}\\b`));
    }
  });

  test("lower is better reverses the colour of a headline tile", async ({ page, request }) => {
    const month = indiaMonth();
    const cases = [
      { what: "down ok", v: 90, status: "ok" },
      { what: "down risk", v: 110, status: "risk" },
      { what: "down off", v: 150, status: "off" },
    ];
    const kpis = [];
    for (const each of cases) {
      const kpi = await createKpi(request, uniqueName(each.what), { headline: true, target: 100, dir: "down" });
      await putValue(request, kpi.id, month, each.v);
      kpis.push({ ...each, name: kpi.name });
    }

    await openKpisAs(page, asha.userName);

    for (const each of kpis) {
      const tile = headlineTile(page, each.name);
      await expect(tile).toContainText("Target ≤ 100");
      await expect(tile.getByText(String(each.v), { exact: true })).toHaveClass(new RegExp(`\\b${each.status}\\b`));
    }
  });
});

test.describe("Automatic KPIs (decision 4)", () => {
  test("a requests KPI shows this month's count and goes up by one after a new request", async ({ page, request }) => {
    const kpi = await createRequestsKpi(request, uniqueName("requests"));
    const month = indiaMonth();
    const before = (await readValue(request, kpi.id, month))?.v ?? 0;
    await openKpisAs(page, asha.userName);
    await expect(kpiRow(page, kpi.name)).toBeVisible();
    await expect(await monthCell(page, kpi.name, month)).toHaveText(before.toLocaleString("en-US"));
    await expect(groupSection(page, "Team delivery").getByRole("heading")).toContainText(messages.teamDeliveryNote);

    await createRequest(request);
    await openKpisAs(page, asha.userName);
    await expect(kpiRow(page, kpi.name)).toBeVisible();

    await expect(await monthCell(page, kpi.name, month)).toHaveText((before + 1).toLocaleString("en-US"));
    expect(await readValue(request, kpi.id, month)).toMatchObject({ v: before + 1, auto: true });
  });

  test("an automatic KPI has no input in Enter values mode", async ({ page, request }) => {
    const automatic = await createRequestsKpi(request, uniqueName("auto no input"));
    const typed = await createKpi(request, uniqueName("typed beside auto"));
    const month = indiaMonth();
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.enterValues, exact: true }).click();

    await expect(valueInput(page, typed.name, month)).toBeVisible();
    await expect(valueInput(page, automatic.name, month)).toHaveCount(0);
  });

  test("the server refuses a typed value for an automatic KPI", async ({ request }) => {
    const kpi = await createRequestsKpi(request, uniqueName("auto put"));

    const response = await request.put(`/api/kpi-values/${kpi.id}/${indiaMonth()}`, { headers: await headersFor(request, asha.userName), data: { v: 5 } });

    expect(response.status()).toBe(400);
    expect(await response.json()).toEqual({ error: messages.automaticRefused });
  });
});

test.describe("Quarterly view (decision 5)", () => {
  test("Quarterly sums a count KPI over the quarter and shows the target × 3", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("quarter sum"), { target: 10 });
    const months = quarterMonths(indiaMonth());
    for (const [index, month] of months.entries()) await putValue(request, kpi.id, month, index + 3);
    await openKpisAs(page, asha.userName);

    await page.getByRole("button", { name: labels.quarterly, exact: true }).click();

    await expect(page.getByRole("button", { name: labels.quarterly, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(messages.quarterlyNote)).toBeVisible();
    const row = kpiRow(page, kpi.name);
    await expect(row.getByRole("cell", { name: "≥ 30", exact: true })).toBeVisible();
    await expect(row.getByRole("cell").last()).toHaveText("12");
  });
});

test.describe("Who may do what (decision 1)", () => {
  test("a member sees the KPIs page without Manage KPIs", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("member sees"));
    await openKpisAs(page, mira.userName);

    await expect(kpiRow(page, kpi.name)).toBeVisible();
    await expect(page.getByRole("button", { name: labels.manageKpis, exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: labels.enterValues, exact: true })).toBeVisible();
  });

  test("the server refuses a member who adds a KPI", async ({ request }) => {
    const data = { name: uniqueName("member post"), group: "Email", unit: "#", target: null, dir: "up", source: null, headline: false, level: "company", brand: null, member: null, archived: false };

    const response = await request.post("/api/kpis", { headers: await headersFor(request, mira.userName), data });

    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ error: messages.definitionsRefused });
  });

  test("the server refuses a value from a role without numbers", async ({ request }) => {
    const kpi = await createKpi(request, uniqueName("no numbers"));
    await setPermission(request, "numbers", "member", false);

    const response = await request.put(`/api/kpi-values/${kpi.id}/${indiaMonth()}`, { headers: await headersFor(request, mira.userName), data: { v: 5 } });

    expect(response.status()).toBe(403);
    expect(await response.json()).toEqual({ error: messages.numbersRefused });
    expect(await readValue(request, kpi.id, indiaMonth())).toBeUndefined();
  });
});

test.describe("Goal drawer Linked KPIs", () => {
  test("+ Link a KPI… links a KPI to the goal", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("link"));
    const goalId = await createGoal(request);
    await page.goto(`/#goal-${goalId}`);
    await page.getByLabel(labels.devUserPicker).selectOption({ label: asha.userName });
    const drawer = page.getByRole("dialog").filter({ hasText: /Goal · / });
    await expect(drawer.getByText(messages.noKpiLinked)).toBeVisible();

    const select = drawer.getByRole("combobox", { name: labels.linkKpi });
    const optionValue = await select.getByRole("option", { name: new RegExp(escapeForPattern(kpi.name)) }).getAttribute("value");
    const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/goals/${goalId}`));
    await select.selectOption(optionValue!);
    expect((await saved).status()).toBe(200);

    await expect(drawer.getByRole("button", { name: `Unlink ${kpi.name}`, exact: true })).toBeVisible();
    expect(await readGoalKpiIds(request, goalId)).toEqual([kpi.id]);
  });

  test("Unlink <name> removes the KPI from the goal", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("unlink"));
    const goalId = await createGoal(request);
    await linkKpis(request, goalId, [kpi.id]);
    await page.goto(`/#goal-${goalId}`);
    await page.getByLabel(labels.devUserPicker).selectOption({ label: asha.userName });
    const drawer = page.getByRole("dialog").filter({ hasText: /Goal · / });

    const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/goals/${goalId}`));
    await drawer.getByRole("button", { name: `Unlink ${kpi.name}`, exact: true }).click();
    expect((await saved).status()).toBe(200);

    await expect(drawer.getByText(messages.noKpiLinked)).toBeVisible();
    expect(await readGoalKpiIds(request, goalId)).toEqual([]);
  });
});

test.describe("kpis.csv (decision 15)", () => {
  test("Data & backups downloads kpis.csv with the SPEC header and the typed value", async ({ page, request }) => {
    const kpi = await createKpi(request, uniqueName("csv"));
    const month = indiaMonth();
    await putValue(request, kpi.id, month, 77);
    await page.goto("/");
    await page.getByLabel(labels.devUserPicker).selectOption({ label: asha.userName });
    await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.settingsLink }).click();
    await page.getByRole("button", { name: labels.dataTab, exact: true }).click();

    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: labels.kpisCsv, exact: true }).click();
    const download = await downloaded;
    const lines = (await readFile(await download.path(), "utf8")).replace(/^﻿/, "").split(/\r?\n/);

    expect(download.suggestedFilename()).toBe("kpis.csv");
    expect(lines[0]).toBe(messages.csvHeader);
    expect(lines).toContain(`${kpi.name},Email,${month},77,100,#`);
  });
});
