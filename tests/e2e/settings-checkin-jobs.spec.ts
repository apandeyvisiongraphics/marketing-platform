import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 8-3: the Check-in tab, the Reminders tab (escDays only) and the Server jobs panel of Settings (SPEC F44, Q16,
 * Q46; brief docs/briefs/8-admin.md decisions 1, 8, 9 and 16, section 5 "8-3").
 *
 * Expected behaviour, read from legacy/marketing-desk.html. The legacy page refuses every write outside claude.ai
 * ("Live data is not available in this view."), so the writes are read from the code:
 * - setCheckin (L:3127-3129): panel "Daily check-in" with "Due time (India time)" (a time input) and "Check-in days",
 *   one checkbox per weekday labelled "Sun" … "Sat". Inputs are disabled for non-admins (ro()).
 * - CHG.ckset (L:3130): each change saves at once, days are kept sorted, toast "Check-in settings saved".
 * - setReminders (L:3870-3877): field "Escalate a blocker to Amit after (days)", min 1, max 30. At launch only this
 *   field is built (Q46). CHG.remset (L:3879-3882): toast "Reminder settings saved". Legacy turns 0 into 1 and has no
 *   upper bound; our server refuses anything outside 1-30 with "escDays: Escalate after 1 to 30 days." (decision 8).
 * - Server jobs: legacy has none (decision 9). A panel "Server jobs" at the end of the Check-in tab with rows
 *   "Blocker escalation", "Trash purge", "Notification cleanup", each a time (India) and seven day checkboxes; help
 *   "Times are India time. The jobs run inside the server once a day."; toast "Job times saved".
 * Our platform (decisions 1 and 16): the server refuses these writes by anyone but the admin with 403 "Only Amit can
 * change settings."; a reminders PATCH with another key answers 400 "Only escDays can change before Wave 2."; an unknown
 * job answers 404 "No such job.".
 *
 * Assumptions for the screen: each job row is a group (fieldset) named after the job, holding a time input labelled
 * "Time (India time)" and the weekday checkboxes "Sun" … "Sat". A time or number is saved on change or on leaving the
 * field, so the tests fill it and leave it (Tab for a number; blur for a time, because Tab inside a time input only
 * moves from the hours to the minutes). A server refusal shows as the toast, as on the other Settings tabs.
 *
 * Test data: these settings are global and other specs read them, so each test sets the values it starts from through
 * the API and afterEach puts back what was stored before the test.
 */

// The screen labels from brief section 5 and the legacy lines above.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  settingsLink: /^Settings/,
  pageTitle: "Settings",
  checkinTab: "Check-in",
  remindersTab: "Reminders",
  checkinHeading: "Daily check-in",
  dueTimeField: "Due time (India time)",
  remindersHeading: /^Reminders/,
  escalationDaysField: "Escalate a blocker to Amit after (days)",
  jobsHeading: "Server jobs",
  jobTimeField: "Time (India time)",
  jobRows: { escalation: "Blocker escalation", trashPurge: "Trash purge", notificationCleanup: "Notification cleanup" },
};

// The texts these tests expect on screen and from the server.
const messages = {
  checkinSaved: "Check-in settings saved",
  remindersSaved: "Reminder settings saved",
  jobsSaved: "Job times saved",
  jobsHelp: "Times are India time. The jobs run inside the server once a day.",
  escalationOutOfRange: "escDays: Escalate after 1 to 30 days.",
  settingsRefused: "Only Amit can change settings.",
  onlyEscalationDays: "Only escDays can change before Wave 2.",
  noSuchJob: "No such job.",
};

// The seeded dev users: Asha is the admin, Manu has the Operations role, Mira is a member.
const asha = { userName: "Asha Admin" };
const manu = { userName: "Manu Manager" };
const mira = { userName: "Mira Member" };

type JobName = "escalation" | "trashPurge" | "notificationCleanup";
type JobSchedule = { time: string; days: number[] };
type StoredSettings = {
  checkin: { due: string; tz: string; days: number[] };
  reminders: { escDays: number };
  jobs: Record<JobName, JobSchedule>;
};

const jobNames: JobName[] = ["escalation", "trashPurge", "notificationCleanup"];

// The settings stored before the test, put back after it.
let settingsBefore: StoredSettings;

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

// Sets the check-in due time and days through the API as Asha.
async function setCheckin(request: APIRequestContext, checkin: { due: string; days: number[] }) {
  const response = await request.patch("/api/settings/checkin", { headers: await headersFor(request, asha.userName), data: checkin });
  expect(response.status(), await response.text()).toBe(200);
}

// Sets after how many days a blocker escalates through the API as Asha.
async function setEscalationDays(request: APIRequestContext, escDays: number) {
  const response = await request.patch("/api/settings/reminders", { headers: await headersFor(request, asha.userName), data: { escDays } });
  expect(response.status(), await response.text()).toBe(200);
}

// Sets when one server job runs through the API as Asha.
async function setJob(request: APIRequestContext, job: JobName, schedule: JobSchedule) {
  const response = await request.put(`/api/settings/jobs/${job}`, { headers: await headersFor(request, asha.userName), data: schedule });
  expect(response.status(), await response.text()).toBe(200);
}

// Opens the app, signs in with the dev login as a seeded user, opens Settings from the main menu and then one tab.
async function openSettingsTabAs(page: Page, userName: string, tabName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.settingsLink }).click();
  await expect(page.getByRole("heading", { name: labels.pageTitle, exact: true })).toBeVisible();
  const tab = page.getByRole("button", { name: tabName, exact: true });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-pressed", "true");
}

// The panel (section) whose heading matches the given name. The last match is the innermost one, in case the panels
// sit inside a larger section.
function panel(page: Page, heading: string | RegExp) {
  return page.locator("section").filter({ has: page.getByRole("heading", { name: heading }) }).last();
}

// The row of the Server jobs panel for one job: a group named after the job.
function jobRow(page: Page, job: JobName) {
  return panel(page, labels.jobsHeading).getByRole("group", { name: labels.jobRows[job] });
}

// The weekday checkbox with the given short name ("Sun" … "Sat") inside a part of the page.
function dayCheckbox(part: Locator, dayName: string) {
  return part.getByRole("checkbox", { name: dayName, exact: true });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

// The form controls inside a part of the page that can still be used, so a read-only screen has none.
function enabledControls(part: Locator) {
  return part.locator("input:enabled, select:enabled, textarea:enabled, button:enabled");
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

// Starts listing the addresses of the requests the page sends from now on with the given method to an address containing
// the given part, so a test can show that a step sent none. The returned list fills as requests go out.
function recordRequests(page: Page, method: string, addressPart: string) {
  const sent: string[] = [];
  page.on("request", (sentRequest) => {
    if (sentRequest.method() === method && sentRequest.url().includes(addressPart)) sent.push(sentRequest.url());
  });
  return sent;
}

// Before each test: remembers the stored check-in, reminder and job settings.
test.beforeEach(async ({ request }) => {
  settingsBefore = await readSettings(request);
});

// After each test: closes the page and puts back every setting the test may have changed.
test.afterEach(async ({ page, request }) => {
  await page.close();
  await setCheckin(request, { due: settingsBefore.checkin.due, days: settingsBefore.checkin.days });
  await setEscalationDays(request, settingsBefore.reminders.escDays);
  for (const job of jobNames) {
    await setJob(request, job, settingsBefore.jobs[job]);
  }
});

test.describe("Check-in tab (F44)", () => {
  test("the admin changes the check-in due time and it is saved", async ({ page, request }) => {
    await setCheckin(request, { due: "18:00", days: [1, 2, 3, 4, 5] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);
    const dueField = panel(page, labels.checkinHeading).getByLabel(labels.dueTimeField);

    await expect(dueField).toHaveValue("18:00");
    await dueField.fill("07:45");
    const status = await waitForSave(page, "PATCH", "/api/settings/checkin", () => dueField.blur());

    expect(status).toBe(200);
    await expect(toast(page, messages.checkinSaved)).toBeVisible();
    expect((await readSettings(request)).checkin).toEqual({ due: "07:45", tz: "Asia/Kolkata", days: [1, 2, 3, 4, 5] });
  });

  test("the admin changes the check-in weekdays and they are stored sorted", async ({ page, request }) => {
    await setCheckin(request, { due: "18:00", days: [1, 2, 3, 4, 5] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);
    const checkinPanel = panel(page, labels.checkinHeading);

    for (const dayName of ["Sat", "Sun", "Mon"]) {
      const status = await waitForSave(page, "PATCH", "/api/settings/checkin", () => dayCheckbox(checkinPanel, dayName).click());
      expect(status).toBe(200);
    }

    await expect(toast(page, messages.checkinSaved)).toBeVisible();
    await expect(dayCheckbox(checkinPanel, "Sun")).toBeChecked();
    await expect(dayCheckbox(checkinPanel, "Mon")).not.toBeChecked();
    await expect(dayCheckbox(checkinPanel, "Sat")).toBeChecked();
    expect((await readSettings(request)).checkin.days).toEqual([0, 2, 3, 4, 5, 6]);
  });
});

test.describe("Server jobs panel (Q16)", () => {
  test("the Check-in tab shows the three server jobs with their stored times and the help text", async ({ page, request }) => {
    await setJob(request, "escalation", { time: "18:30", days: [1, 2, 3, 4, 5] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);

    await expect(page.getByText(messages.jobsHelp)).toBeVisible();
    for (const job of jobNames) {
      await expect(jobRow(page, job)).toBeVisible();
    }
    await expect(jobRow(page, "escalation").getByLabel(labels.jobTimeField)).toHaveValue("18:30");
    await expect(dayCheckbox(jobRow(page, "escalation"), "Mon")).toBeChecked();
    await expect(dayCheckbox(jobRow(page, "escalation"), "Sun")).not.toBeChecked();
  });

  test("the admin changes a server job time and it is saved", async ({ page, request }) => {
    await setJob(request, "trashPurge", { time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);
    const timeField = jobRow(page, "trashPurge").getByLabel(labels.jobTimeField);

    await timeField.fill("03:15");
    const status = await waitForSave(page, "PUT", "/api/settings/jobs/trashPurge", () => timeField.blur());

    expect(status).toBe(200);
    await expect(toast(page, messages.jobsSaved)).toBeVisible();
    expect((await readSettings(request)).jobs.trashPurge).toEqual({ time: "03:15", days: [0, 1, 2, 3, 4, 5, 6] });
  });

  test("an emptied job time is not sent and the stored time shows again", async ({ page, request }) => {
    await setJob(request, "trashPurge", { time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);
    const timeField = jobRow(page, "trashPurge").getByLabel(labels.jobTimeField);
    const jobSaves = recordRequests(page, "PUT", "/api/settings/jobs/");

    await timeField.fill("");
    await timeField.blur();

    await expect(timeField).toHaveValue("02:00");
    await page.waitForTimeout(1000);
    expect(jobSaves).toHaveLength(0);
    expect((await readSettings(request)).jobs.trashPurge).toEqual({ time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] });
  });

  test("the admin unticks a server job day and it is saved", async ({ page, request }) => {
    await setJob(request, "notificationCleanup", { time: "02:00", days: [0, 1, 2, 3, 4, 5, 6] });
    await openSettingsTabAs(page, asha.userName, labels.checkinTab);

    const status = await waitForSave(page, "PUT", "/api/settings/jobs/notificationCleanup", () =>
      dayCheckbox(jobRow(page, "notificationCleanup"), "Wed").click(),
    );

    expect(status).toBe(200);
    await expect(toast(page, messages.jobsSaved)).toBeVisible();
    expect((await readSettings(request)).jobs.notificationCleanup).toEqual({ time: "02:00", days: [0, 1, 2, 4, 5, 6] });
  });
});

test.describe("Reminders tab (F44, Q46)", () => {
  test("the admin changes the blocker escalation days and they are saved", async ({ page, request }) => {
    await setEscalationDays(request, 3);
    await openSettingsTabAs(page, asha.userName, labels.remindersTab);
    const daysField = panel(page, labels.remindersHeading).getByLabel(labels.escalationDaysField);

    await expect(daysField).toHaveValue("3");
    await daysField.fill("5");
    const status = await waitForSave(page, "PATCH", "/api/settings/reminders", () => daysField.press("Tab"));

    expect(status).toBe(200);
    await expect(toast(page, messages.remindersSaved)).toBeVisible();
    expect((await readSettings(request)).reminders.escDays).toBe(5);
  });

  test("an escalation of 31 days is refused on screen with the server's text and not saved", async ({ page, request }) => {
    await setEscalationDays(request, 3);
    await openSettingsTabAs(page, asha.userName, labels.remindersTab);
    const daysField = panel(page, labels.remindersHeading).getByLabel(labels.escalationDaysField);

    await daysField.fill("31");
    const status = await waitForSave(page, "PATCH", "/api/settings/reminders", () => daysField.press("Tab"));

    expect(status).toBe(400);
    await expect(toast(page, "Escalate after 1 to 30 days.")).toBeVisible();
    expect((await readSettings(request)).reminders.escDays).toBe(3);
    await expect(daysField).toHaveValue("3");
  });

  test("the only reminder setting shown is the blocker escalation days", async ({ page }) => {
    await openSettingsTabAs(page, asha.userName, labels.remindersTab);
    const remindersPanel = panel(page, labels.remindersHeading);

    await expect(remindersPanel.getByLabel(labels.escalationDaysField)).toBeVisible();
    await expect(remindersPanel.locator("input, select, textarea")).toHaveCount(1);
  });
});

test.describe("Read-only for others (decision 16)", () => {
  test("a member sees the Check-in tab and the Server jobs panel read-only", async ({ page }) => {
    await openSettingsTabAs(page, mira.userName, labels.checkinTab);

    await expect(panel(page, labels.checkinHeading).getByLabel(labels.dueTimeField)).toBeDisabled();
    await expect(enabledControls(panel(page, labels.checkinHeading))).toHaveCount(0);
    await expect(jobRow(page, "escalation").getByLabel(labels.jobTimeField)).toBeDisabled();
    await expect(enabledControls(panel(page, labels.jobsHeading))).toHaveCount(0);
  });

  test("a member sees the Reminders tab read-only", async ({ page }) => {
    await openSettingsTabAs(page, mira.userName, labels.remindersTab);

    await expect(panel(page, labels.remindersHeading).getByLabel(labels.escalationDaysField)).toBeDisabled();
    await expect(enabledControls(panel(page, labels.remindersHeading))).toHaveCount(0);
  });
});

test.describe("Server checks (decisions 1 and 8)", () => {
  for (const user of [mira, manu]) {
    test(`the server refuses ${user.userName} on the check-in, reminders and job routes and keeps the settings`, async ({ request }) => {
      const headers = await headersFor(request, user.userName);
      const before = await readSettings(request);

      const answers = [
        await request.patch("/api/settings/checkin", { headers, data: { due: "09:09" } }),
        await request.patch("/api/settings/reminders", { headers, data: { escDays: 9 } }),
        await request.put("/api/settings/jobs/escalation", { headers, data: { time: "09:09" } }),
      ];

      for (const answer of answers) {
        expect(answer.status()).toBe(403);
        expect((await answer.json()).error).toBe(messages.settingsRefused);
      }
      const after = await readSettings(request);
      expect(after.checkin).toEqual(before.checkin);
      expect(after.reminders.escDays).toBe(before.reminders.escDays);
      expect(after.jobs).toEqual(before.jobs);
    });
  }

  test("the server refuses escalation days of 0 and 31 with its text", async ({ request }) => {
    const headers = await headersFor(request, asha.userName);

    for (const escDays of [0, 31]) {
      const answer = await request.patch("/api/settings/reminders", { headers, data: { escDays } });
      expect(answer.status()).toBe(400);
      expect((await answer.json()).error).toBe(messages.escalationOutOfRange);
    }
  });

  test("the server refuses any reminder setting other than escDays", async ({ request }) => {
    await setEscalationDays(request, 3);

    const answer = await request.patch("/api/settings/reminders", {
      headers: await headersFor(request, asha.userName),
      data: { escDays: 6, soonDays: 5 },
    });

    expect(answer.status()).toBe(400);
    expect((await answer.json()).error).toBe(messages.onlyEscalationDays);
    expect((await readSettings(request)).reminders.escDays).toBe(3);
  });

  test("the server answers 404 for a job that does not exist", async ({ request }) => {
    const answer = await request.put("/api/settings/jobs/backup", { headers: await headersFor(request, asha.userName), data: { time: "03:00" } });

    expect(answer.status()).toBe(404);
    expect((await answer.json()).error).toBe(messages.noSuchJob);
  });
});
