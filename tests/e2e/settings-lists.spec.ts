import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 8-2: the Settings page with its Lists, Quarters and Project templates tabs (SPEC F44; brief
 * docs/briefs/8-admin.md decisions 1, 6, 7 and 16, section 5 "8-2 Settings").
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so the writes are read from the code:
 * - VIEWR.setup (L:3078-3083): header "Settings", help "Changes here apply to everyone. Team members and permissions
 *   are on Team & permissions." for the admin, "Only Amit (admin) can change these settings. You can read them and
 *   export data." for others; tabs as buttons with aria-pressed. "For Vector" is not built (decision 13).
 * - setLists (L:3104-3111): one panel per list, heading "<list> <n> in use", rows with "Name", "Colour" (brands, work
 *   types), "Website" (brands), "id: <code>" and "Hide" / "Use again"; add row "Add to <list>" + "Add". Inputs are
 *   disabled for non-admins (ro()) and the Hide and Add buttons are left out.
 * - ACT.ladd (L:3114): the code is the name in lowercase, non-alphanumerics to "_", trimmed, at most 24 characters;
 *   toast "<name> added". ACT.lhide (L:3113): toasts "<name> hidden" / "<name> back in use"; a hidden row is faded
 *   (".lst-r.hid { opacity: .55 }", L:677). CHG.lset (L:3112) saves a name or colour on change.
 * - setActTypes (L:4513-4537): the Activity types panel on the Lists tab, editable by Operations (role `ops`) as well.
 * - setQuarters (L:3116-3118): rows with the quarter, "<n> goals", tag "Hidden" or "Archived", buttons "Hide"/"Show"
 *   and "Archive"/"Restore", then "+ Add next quarter" (ACT.qadd L:2603: the quarter after the highest, toast
 *   "<quarter> added"). Our label is the code itself, e.g. "2026-Q1" (DEC 2026-12-09).
 * - setTemplates (L:3120-3125): one panel per template, heading "<name> <n> milestones", fields "Name", "Default work
 *   type", "Milestones · one per line as "Name | days after start"" (blank names dropped, days whole and at least 0);
 *   toast "Template saved"; "+ Add template" adds "New template" with Kick-off 0, Review 7, Done 14, toast "Template added".
 * Our platform (decisions 1 and 16): the server refuses settings writes by a non-admin with 403 "Only Amit can change
 * settings." (Operations may change activity types); quarters need the `goals` permission.
 *
 * Assumption for the screen: each list row, quarter row and template panel is found by its role (list items in the
 * list panels and quarters panel, a section per template), never by a CSS class. A colour is saved on change or on
 * leaving the field, so the colour test does both.
 *
 * Test data: each test makes its own list values, quarters and templates with unique names, so it passes alone on an
 * empty database. Seeded values are only read, never changed.
 */

// The screen labels from brief section 5 and the legacy lines above.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  settingsLink: /^Settings/,
  projectsLink: "Projects",
  pageTitle: "Settings",
  tabs: ["Lists", "Quarters", "Project templates", "Check-in", "Reminders", "Data & backups"],
  listsTab: "Lists",
  quartersTab: "Quarters",
  templatesTab: "Project templates",
  vectorTab: "For Vector",
  brandsHeading: /^Brands/,
  activityTypesHeading: /^Activity types/,
  quartersHeading: /^Quarters/,
  nameField: "Name",
  colourField: "Colour",
  addToBrands: "Add to brands",
  addButton: "Add",
  hideButton: "Hide",
  useAgainButton: "Use again",
  showButton: "Show",
  archiveButton: "Archive",
  restoreButton: "Restore",
  addQuarterButton: "+ Add next quarter",
  addTemplateButton: "+ Add template",
  milestonesField: /^Milestones/,
  newTemplateHeading: "New template",
  newProjectButton: "+ Project",
  newProjectDialog: "New project",
  templateField: "Template",
};

// The texts these tests expect on screen and from the server.
const messages = {
  adminHelp: "Changes here apply to everyone. Team members and permissions are on Team & permissions.",
  readOnlyHelp: "Only Amit (admin) can change these settings. You can read them and export data.",
  settingsRefused: "Only Amit can change settings.",
  quartersRefused: "Your role can view goals but not change them. Ask Priyanka or Amit.",
  templateAdded: "Template added",
  templateSaved: "Template saved",
};

// The seeded dev users: Asha is the admin, Manu has the Operations role, Mira is a member.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };
const mira = { userName: "Mira Member" };

type StoredListValue = { id: string; name: string; color?: string; hidden: boolean };
type StoredTemplate = { id: string; name: string; type: string | null; ms: [string, number][] };
type StoredQuarter = { id: string; hidden: boolean; archived: boolean };
type StoredSettings = {
  brands: StoredListValue[];
  activityTypes: StoredListValue[];
  templates: StoredTemplate[];
  quarters: StoredQuarter[];
};

// The quarters a test created, archived after it so the Goals board does not keep growing.
let createdQuarters: string[] = [];

// Makes a name no other test or run uses, so a test only touches its own values. The unique part comes first, so the
// code made from the name (at most 24 characters) is unique too.
function uniqueName(what: string) {
  return `E2E ${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)} ${what}`;
}

// Makes the code the screen gives a new list value, as legacy ladd (L:3114) without the clash suffix.
function codeFromName(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 24);
}

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Reads every setting through the API as Asha.
async function readSettings(request: APIRequestContext): Promise<StoredSettings> {
  const response = await request.get("/api/settings", { headers: await headersFor(request, asha.userName) });
  expect(response.status(), await response.text()).toBe(200);
  return response.json();
}

// Creates a value in a settings list through the API as the given user and returns its code.
async function createListValue(request: APIRequestContext, userName: string, list: string, name: string, fields: object = {}) {
  const code = codeFromName(name);
  const response = await request.put(`/api/settings/lists/${list}/${code}`, { headers: await headersFor(request, userName), data: { name, ...fields } });
  expect(response.status(), await response.text()).toBe(200);
  return code;
}

// Creates a project template through the API as Asha and returns its code.
async function createTemplate(request: APIRequestContext, name: string) {
  const code = `tp_e2e_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
  const response = await request.put(`/api/settings/templates/${code}`, {
    headers: await headersFor(request, asha.userName),
    data: { name, type: null, ms: [["Kick-off", 0], ["Done", 14]] },
  });
  expect(response.status(), await response.text()).toBe(200);
  return code;
}

// Picks a far-future quarter code (years 3000-8999) that is not in the list yet.
async function pickUnusedQuarter(request: APIRequestContext): Promise<string> {
  const used = (await readSettings(request)).quarters.map((quarter) => quarter.id);
  for (;;) {
    const code = `${3000 + Math.floor(Math.random() * 6000)}-Q${1 + Math.floor(Math.random() * 4)}`;
    if (!used.includes(code)) return code;
  }
}

// Creates a shown quarter through the API as Asha and returns its code; it is archived after the test.
async function createQuarter(request: APIRequestContext): Promise<string> {
  const code = await pickUnusedQuarter(request);
  const response = await request.put(`/api/settings/quarters/${code}`, { headers: await headersFor(request, asha.userName), data: {} });
  expect(response.status(), await response.text()).toBe(200);
  createdQuarters.push(code);
  return code;
}

// Gives the quarter after the highest code in the list, the one "+ Add next quarter" adds (legacy qadd, qNext).
function nextQuarterAfterHighest(quarters: StoredQuarter[]) {
  const highest = quarters.map((quarter) => quarter.id).sort().at(-1)!;
  const year = Number(highest.slice(0, 4));
  const quarterNumber = Number(highest.slice(6));
  return quarterNumber === 4 ? `${year + 1}-Q1` : `${year}-Q${quarterNumber + 1}`;
}

// Opens the app, signs in with the dev login as a seeded user and opens Settings from the main menu.
async function openSettingsAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.settingsLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle, exact: true })).toBeVisible();
}

// Opens one tab of the Settings page and waits until it shows as chosen.
async function openTab(page: Page, tabName: string) {
  const tab = page.getByRole("button", { name: tabName, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
}

// The panel (section) whose heading matches the given name. The last match is the innermost one, in case the panels
// sit inside a larger section.
function panel(page: Page, heading: string | RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) }).last();
}

// The row of a list panel that shows "id: <code>".
function listRow(listPanel: Locator, code: string) {
  return listPanel.getByRole("listitem").filter({ hasText: `id: ${code}` });
}

// The row of the Quarters panel that shows the given quarter code.
function quarterRow(page: Page, code: string) {
  return panel(page, labels.quartersHeading).getByRole("listitem").filter({ hasText: code });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The form controls inside a part of the page that can still be used, so a read-only screen has none.
function enabledControls(part: Locator) {
  return part.locator("input:enabled, select:enabled, textarea:enabled, button:enabled");
}

// Reads how opaque an element is (1 = fully shown), to see whether a row is shown faded as hidden.
async function readOpacity(element: Locator) {
  return element.evaluate((node) => Number(getComputedStyle(node).opacity));
}

// Runs a step and waits up to 5 seconds for the answer to the request it sends with the given method to an address
// containing the given part, then returns the answer's status.
async function waitForSave(page: Page, method: string, addressPart: string, step: () => Promise<void>) {
  const answered = page.waitForResponse((response) => response.request().method() === method && response.url().includes(addressPart), {
    timeout: 5000,
  });
  await step();
  return (await answered).status();
}

// After each test: closes the page, then archives the quarters the test created so the Goals board does not keep growing.
test.afterEach(async ({ page, request }) => {
  await page.close();
  const headers = await headersFor(request, asha.userName);
  for (const code of createdQuarters) {
    await request.put(`/api/settings/quarters/${code}`, { headers, data: { archived: true } });
  }
  createdQuarters = [];
});

test.describe("Settings page (F44)", () => {
  test("the admin sees the Settings header, help and tabs with Lists chosen first", async ({ page }) => {
    await openSettingsAs(page, asha.userName);

    await expect(page.getByText(messages.adminHelp)).toBeVisible();
    for (const tabName of labels.tabs) {
      await expect(page.getByRole("button", { name: tabName, exact: true })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: labels.listsTab, exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("button", { name: labels.vectorTab, exact: true })).toHaveCount(0);
    await expect(panel(page, labels.brandsHeading)).toBeVisible();
    await expect(panel(page, labels.activityTypesHeading)).toBeVisible();
  });
});

test.describe("Lists tab (F44)", () => {
  test("the admin adds a brand and it shows with its code and a higher in-use count", async ({ page, request }) => {
    const name = uniqueName("brand add");
    const inUseBefore = (await readSettings(request)).brands.filter((brand) => !brand.hidden).length;
    await openSettingsAs(page, asha.userName);
    const brands = panel(page, labels.brandsHeading);

    await brands.getByRole("textbox", { name: labels.addToBrands }).fill(name);
    const status = await waitForSave(page, "PUT", "/api/settings/lists/brands/", () => brands.getByRole("button", { name: labels.addButton, exact: true }).click());

    expect(status).toBe(200);
    await expect(toast(page, `${name} added`)).toBeVisible();
    await expect(listRow(brands, codeFromName(name))).toBeVisible();
    await expect(listRow(brands, codeFromName(name)).getByLabel(labels.nameField, { exact: true })).toHaveValue(name);
    await expect(brands.getByRole("heading", { name: labels.brandsHeading })).toContainText(`${inUseBefore + 1} in use`);
    const stored = (await readSettings(request)).brands.find((brand) => brand.id === codeFromName(name));
    expect(stored).toMatchObject({ name, hidden: false });
  });

  test("a renamed brand is saved under the same code", async ({ page, request }) => {
    const code = await createListValue(request, asha.userName, "brands", uniqueName("brand rename"));
    const newName = uniqueName("brand renamed");
    await openSettingsAs(page, asha.userName);
    const nameField = listRow(panel(page, labels.brandsHeading), code).getByLabel(labels.nameField, { exact: true });

    await nameField.fill(newName);
    const status = await waitForSave(page, "PUT", `/api/settings/lists/brands/${code}`, () => nameField.press("Tab"));

    expect(status).toBe(200);
    const stored = (await readSettings(request)).brands.find((brand) => brand.id === code);
    expect(stored?.name).toBe(newName);
  });

  test("Hide fades a brand and saves it hidden, and Use again brings it back", async ({ page, request }) => {
    const name = uniqueName("brand hide");
    const code = await createListValue(request, asha.userName, "brands", name);
    await openSettingsAs(page, asha.userName);
    const row = listRow(panel(page, labels.brandsHeading), code);

    await row.getByRole("button", { name: labels.hideButton, exact: true }).click();

    await expect(toast(page, `${name} hidden`)).toBeVisible();
    await expect(row.getByRole("button", { name: labels.useAgainButton, exact: true })).toBeVisible();
    await expect.poll(() => readOpacity(row)).toBeLessThan(1);
    await expect.poll(async () => (await readSettings(request)).brands.find((brand) => brand.id === code)?.hidden).toBe(true);

    await row.getByRole("button", { name: labels.useAgainButton, exact: true }).click();

    await expect(toast(page, `${name} back in use`)).toBeVisible();
    await expect(row.getByRole("button", { name: labels.hideButton, exact: true })).toBeVisible();
    await expect.poll(() => readOpacity(row)).toBe(1);
    await expect.poll(async () => (await readSettings(request)).brands.find((brand) => brand.id === code)?.hidden).toBe(false);
  });

  test("a changed brand colour is saved", async ({ page, request }) => {
    const code = await createListValue(request, asha.userName, "brands", uniqueName("brand colour"), { color: "#8e8e92" });
    await openSettingsAs(page, asha.userName);
    const colourField = listRow(panel(page, labels.brandsHeading), code).getByLabel(labels.colourField, { exact: true });

    const status = await waitForSave(page, "PUT", `/api/settings/lists/brands/${code}`, async () => {
      await colourField.focus();
      await colourField.fill("#123abc");
      await colourField.blur();
    });

    expect(status).toBe(200);
    const stored = (await readSettings(request)).brands.find((brand) => brand.id === code);
    expect(stored?.color?.toLowerCase()).toBe("#123abc");
  });

  test("Operations can rename an activity type", async ({ page, request }) => {
    const code = await createListValue(request, manu.userName, "activityTypes", uniqueName("at ops"), { area: "other" });
    const newName = uniqueName("activity renamed");
    await openSettingsAs(page, manu.userName);
    const nameField = listRow(panel(page, labels.activityTypesHeading), code).getByLabel(labels.nameField, { exact: true });

    await expect(nameField).toBeEnabled();
    await nameField.fill(newName);
    const status = await waitForSave(page, "PUT", `/api/settings/lists/activityTypes/${code}`, () => nameField.press("Tab"));

    expect(status).toBe(200);
    const stored = (await readSettings(request)).activityTypes.find((activityType) => activityType.id === code);
    expect(stored?.name).toBe(newName);
  });

  test("Operations sees the brands read-only and the server refuses a brand change", async ({ page, request }) => {
    const code = await createListValue(request, asha.userName, "brands", uniqueName("brand ops"));
    await openSettingsAs(page, manu.userName);
    const brands = panel(page, labels.brandsHeading);

    await expect(listRow(brands, code).getByLabel(labels.nameField, { exact: true })).toBeDisabled();
    await expect(enabledControls(brands)).toHaveCount(0);

    const response = await request.put(`/api/settings/lists/brands/${code}`, { headers: await headersFor(request, manu.userName), data: { name: "Changed by ops" } });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.settingsRefused);
  });

  test("a member sees the lists read-only with the read-only help text", async ({ page, request }) => {
    const brandCode = await createListValue(request, asha.userName, "brands", uniqueName("brand member"));
    const activityCode = await createListValue(request, asha.userName, "activityTypes", uniqueName("at member"), { area: "other" });
    await openSettingsAs(page, mira.userName);

    await expect(page.getByText(messages.readOnlyHelp)).toBeVisible();
    await expect(listRow(panel(page, labels.brandsHeading), brandCode).getByLabel(labels.nameField, { exact: true })).toBeDisabled();
    await expect(listRow(panel(page, labels.activityTypesHeading), activityCode).getByLabel(labels.nameField, { exact: true })).toBeDisabled();
    await expect(enabledControls(panel(page, labels.brandsHeading))).toHaveCount(0);
    await expect(enabledControls(panel(page, labels.activityTypesHeading))).toHaveCount(0);
  });

  test("the server refuses a member's change to a brand or an activity type", async ({ request }) => {
    const headers = await headersFor(request, mira.userName);
    const brandCode = await createListValue(request, asha.userName, "brands", uniqueName("brand member api"));
    const activityCode = await createListValue(request, asha.userName, "activityTypes", uniqueName("at member api"), { area: "other" });

    const brandResponse = await request.put(`/api/settings/lists/brands/${brandCode}`, { headers, data: { name: "Changed by member" } });
    const activityResponse = await request.put(`/api/settings/lists/activityTypes/${activityCode}`, { headers, data: { name: "Changed by member" } });

    expect(brandResponse.status()).toBe(403);
    expect((await brandResponse.json()).error).toBe(messages.settingsRefused);
    expect(activityResponse.status()).toBe(403);
    expect((await activityResponse.json()).error).toBe(messages.settingsRefused);
  });
});

test.describe("Quarters tab (F44)", () => {
  test("the admin hides a quarter and shows it again", async ({ page, request }) => {
    const code = await createQuarter(request);
    await openSettingsAs(page, asha.userName);
    await openTab(page, labels.quartersTab);
    const row = quarterRow(page, code);

    await row.getByRole("button", { name: labels.hideButton, exact: true }).click();

    await expect(row.getByText("Hidden", { exact: true })).toBeVisible();
    await expect.poll(async () => (await readSettings(request)).quarters.find((quarter) => quarter.id === code)?.hidden).toBe(true);

    await row.getByRole("button", { name: labels.showButton, exact: true }).click();

    await expect(row.getByText("Hidden", { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await readSettings(request)).quarters.find((quarter) => quarter.id === code)?.hidden).toBe(false);
  });

  test("the admin archives a quarter and restores it", async ({ page, request }) => {
    const code = await createQuarter(request);
    await openSettingsAs(page, asha.userName);
    await openTab(page, labels.quartersTab);
    const row = quarterRow(page, code);

    await row.getByRole("button", { name: labels.archiveButton, exact: true }).click();

    await expect(row.getByText("Archived", { exact: true })).toBeVisible();
    await expect.poll(async () => (await readSettings(request)).quarters.find((quarter) => quarter.id === code)?.archived).toBe(true);

    await row.getByRole("button", { name: labels.restoreButton, exact: true }).click();

    await expect(row.getByText("Archived", { exact: true })).toHaveCount(0);
    await expect.poll(async () => (await readSettings(request)).quarters.find((quarter) => quarter.id === code)?.archived).toBe(false);
  });

  test("+ Add next quarter adds the quarter after the highest one", async ({ page, request }) => {
    const expected = nextQuarterAfterHighest((await readSettings(request)).quarters);
    await openSettingsAs(page, asha.userName);
    await openTab(page, labels.quartersTab);

    await page.getByRole("button", { name: labels.addQuarterButton, exact: true }).click();
    createdQuarters.push(expected);

    await expect(toast(page, `${expected} added`)).toBeVisible();
    await expect(quarterRow(page, expected)).toBeVisible();
    await expect.poll(async () => (await readSettings(request)).quarters.some((quarter) => quarter.id === expected)).toBe(true);
  });

  test("a member sees the quarters without buttons and the server refuses a change", async ({ page, request }) => {
    const code = await createQuarter(request);
    await openSettingsAs(page, mira.userName);
    await openTab(page, labels.quartersTab);

    await expect(quarterRow(page, code)).toBeVisible();
    await expect(enabledControls(panel(page, labels.quartersHeading))).toHaveCount(0);

    const response = await request.put(`/api/settings/quarters/${code}`, { headers: await headersFor(request, mira.userName), data: { hidden: true } });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.quartersRefused);
  });
});

test.describe("Project templates tab (F44)", () => {
  test("+ Add template adds a New template with the three default milestones", async ({ page, request }) => {
    const codesBefore = (await readSettings(request)).templates.map((template) => template.id);
    await openSettingsAs(page, asha.userName);
    await openTab(page, labels.templatesTab);

    const status = await waitForSave(page, "PUT", "/api/settings/templates/", () => page.getByRole("button", { name: labels.addTemplateButton, exact: true }).click());

    expect(status).toBe(200);
    await expect(toast(page, messages.templateAdded)).toBeVisible();
    const added = (await readSettings(request)).templates.filter((template) => !codesBefore.includes(template.id));
    expect(added).toHaveLength(1);
    expect(added[0]).toMatchObject({ name: "New template", type: null, ms: [["Kick-off", 0], ["Review", 7], ["Done", 14]] });
    await expect(panel(page, labels.newTemplateHeading).getByLabel(labels.milestonesField)).toHaveValue("Kick-off | 0\nReview | 7\nDone | 14");
  });

  test("a template's name and milestone lines are saved", async ({ page, request }) => {
    const code = await createTemplate(request, uniqueName("template edit"));
    const stored = (await readSettings(request)).templates.find((template) => template.id === code)!;
    const newName = uniqueName("template renamed");
    await openSettingsAs(page, asha.userName);
    await openTab(page, labels.templatesTab);

    const nameField = panel(page, stored.name).getByLabel(labels.nameField, { exact: true });
    await nameField.fill(newName);
    const nameStatus = await waitForSave(page, "PUT", `/api/settings/templates/${code}`, () => nameField.press("Tab"));
    expect(nameStatus).toBe(200);
    await expect(toast(page, messages.templateSaved)).toBeVisible();

    const milestonesField = panel(page, newName).getByLabel(labels.milestonesField);
    await milestonesField.fill("Design | 3\nBuild | 10\n\n | 5\nShip | 14");
    const milestonesStatus = await waitForSave(page, "PUT", `/api/settings/templates/${code}`, () => milestonesField.press("Tab"));
    expect(milestonesStatus).toBe(200);

    const saved = (await readSettings(request)).templates.find((template) => template.id === code);
    expect(saved).toMatchObject({ name: newName, ms: [["Design", 3], ["Build", 10], ["Ship", 14]] });
  });

  test("a new template is offered when creating a project", async ({ page, request }) => {
    const name = uniqueName("template offered");
    const code = await createTemplate(request, name);
    await page.goto("/");
    await page.getByLabel(labels.devUserPicker).selectOption({ label: asha.userName });
    await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.projectsLink }).click();
    await page.getByRole("button", { name: labels.newProjectButton, exact: true }).click();

    const templateField = page.getByRole("dialog", { name: labels.newProjectDialog }).getByLabel(labels.templateField);
    await templateField.selectOption({ label: name });

    await expect(templateField).toHaveValue(code);
  });

  test("a member sees the templates read-only and the server refuses a template change", async ({ page, request }) => {
    const name = uniqueName("template member");
    const code = await createTemplate(request, name);
    await openSettingsAs(page, mira.userName);
    await openTab(page, labels.templatesTab);

    await expect(panel(page, name).getByLabel(labels.nameField, { exact: true })).toBeDisabled();
    await expect(enabledControls(panel(page, name))).toHaveCount(0);
    await expect(page.getByRole("button", { name: labels.addTemplateButton, exact: true }).and(page.locator(":enabled"))).toHaveCount(0);

    const response = await request.put(`/api/settings/templates/${code}`, {
      headers: await headersFor(request, mira.userName),
      data: { name: "Changed by member", type: null, ms: [] },
    });
    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.settingsRefused);
  });

  test("the server refuses a template change by Operations", async ({ request }) => {
    const code = await createTemplate(request, uniqueName("template ops"));

    const response = await request.put(`/api/settings/templates/${code}`, {
      headers: await headersFor(request, manu.userName),
      data: { name: "Changed by ops", type: null, ms: [] },
    });

    expect(response.status()).toBe(403);
    expect((await response.json()).error).toBe(messages.settingsRefused);
  });
});
