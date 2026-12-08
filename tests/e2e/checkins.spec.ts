import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 3-1: check-ins in the drawer and the menu (SPEC F6, F7, F58; brief docs/briefs/3-check-ins.md, Decisions 12-13).
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it) and recorded by running the
 * legacy page in a browser with an in-memory data stand-in on 2026-12-08 at 17:30 India time (a Tuesday).
 *
 * Drawer "Post today's update" (cmpSec line 2376, cmpgo line 2386):
 * - Before a check-in: "Check-in due by 6:00 PM" and "No check-in yet.", the Status light buttons, the two text
 *   fields and "Post update".
 * - Post with no light: "Pick a status: On track, At risk, Blocked or Late."
 * - Blocked with a note and no blocker: "Blocked needs a blocker: what is stopping this and who can clear it."
 * - On track with a note: toast "Update posted"; the section then reads "Checked in today 5:34 pm · Amit" and the
 *   last-check line "On track today · Amit · stuck".
 * - A helper (not owner) sees the status line and "No check-in yet." but no form and no "Post update".
 *
 * Menu (ckState line 2295, ckClock line 2324, rail line 4992-5011):
 * - "Daily check-in" shows "Due" while one of my items (as owner or helper) has no check-in today; after the last one
 *   is checked in the badge is gone. Before 18:00 India it says "Due", after it "Late".
 * - Countdown: "Check-ins due in 0h 30m" / "6:00 PM India time", then "India 17:30 · Detroit 7:00 AM".
 *
 * Not tested yet:
 * - At risk and Late, the "<n> mention(s) sent" toast, the "<n>-day streak" tag, the non-work-day countdown text
 *   (only runs on a weekend), the one-minute refresh, and the Daily check-in page (slice 3-2).
 *
 * Test data: every item gets a unique title. The badge test checks in, as Asha, every open item in Mira's list.
 */

// The screen labels these tests use. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  checkinLink: /^Daily check-in/,
  drawer: "Edit",
  checkinSection: "Post today's update",
  statusLight: "Status light",
  noteField: "What happened today",
  blockerField: /^Blocker and who can clear it/,
  postButton: "Post update",
};

// The texts these tests expect (errors, toasts and lines), copied from the legacy page.
const messages = {
  pickStatus: "Pick a status: On track, At risk, Blocked or Late.",
  blockedNeedsBlocker: "Blocked needs a blocker: what is stopping this and who can clear it.",
  posted: "Update posted",
  noCheckinYet: "No check-in yet.",
};

// The dev users and the first names their team members have in the seed. Asha is admin and may check in any item.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredItem = {
  id: number; kind: string; title: string; status: string; archived: boolean; owner: number | null;
  helpers: number[]; start: string | null; lastCheck: { date: string } | null;
};

type CheckinSettings = { due: string; days: number[] };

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

// Creates an Ad hoc one-off task through the API, owned by the given user's own member, with any extra fields.
async function createItem(request: APIRequestContext, user: { userName: string; memberName: string }, title: string, fields: object = {}) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog", ...fields },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as StoredItem;
}

// Adds helpers to an item through the API as Asha (helpers are set by a change, not at creation).
async function addHelpers(request: APIRequestContext, id: number, helpers: number[]) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: { helpers } });
  expect(response.status()).toBe(200);
}

// Reads the check-in due time and work days (0 is Sunday) from the team settings.
async function readCheckinSettings(request: APIRequestContext): Promise<CheckinSettings> {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, asha.userName) })).json();
  return settings.checkin;
}

// Gives today's India day as "YYYY-MM-DD", its weekday (0 is Sunday) and the minutes since India midnight.
function readIndiaClock() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
      .formatToParts(new Date())
      .map((part) => [part.type, part.value]),
  );
  return {
    day: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday),
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

// Gives the minutes left until the due time ("HH:MM") in India; zero or less means the deadline passed.
function minutesUntilDue(settings: CheckinSettings) {
  const [hours, minutes] = settings.due.split(":").map(Number);
  return hours * 60 + minutes - readIndiaClock().minutes;
}

// Tells whether an item is in a member's check-in list (legacy needsDaily and involves, lines 2230 and 1325).
function needsCheckinFrom(item: StoredItem, memberId: number, today: string) {
  const involved = item.owner === memberId || item.helpers.includes(memberId);
  const open = item.status !== "done" && item.status !== "dropped";
  const started = item.start === null || item.start <= today;
  return involved && !item.archived && (item.kind === "task" || item.kind === "project") && open && started;
}

// Checks in, as Asha, every item in the member's list that has no check-in today, so the member's list is complete.
// The server takes at most 200 entries at a time, and earlier runs leave many open items, so it sends them in batches.
async function checkInWholeListOf(request: APIRequestContext, memberId: number) {
  const today = readIndiaClock().day;
  const headers = await headersFor(request, asha.userName);
  const items: StoredItem[] = await (await request.get("/api/items", { headers })).json();
  const waiting = items.filter((item) => needsCheckinFrom(item, memberId, today) && item.lastCheck?.date !== today);
  for (let start = 0; start < waiting.length; start += 200) {
    const entries = waiting.slice(start, start + 200).map((item) => ({ itemId: item.id, h: "on", note: "e2e list check-in" }));
    const response = await request.post("/api/checkins", { headers, data: { entries } });
    expect(response.status(), await response.text()).toBe(200);
  }
}

// The "Post today's update" section of the open drawer.
function checkinSection(page: Page) {
  return page.getByRole("dialog", { name: labels.drawer }).getByRole("region", { name: labels.checkinSection });
}

// Clicks one of the Status light buttons in the drawer.
async function pickLight(page: Page, light: string) {
  await checkinSection(page).getByRole("group", { name: labels.statusLight }).getByRole("button", { name: light, exact: true }).click();
}

// The "Daily check-in" entry of the main menu, which carries the Due or Late badge.
function checkinMenuEntry(page: Page) {
  return page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.checkinLink });
}

// The toast showing the given text.
function toast(page: Page, text: string) {
  return page.getByRole("status").filter({ hasText: text });
}

test.describe("Post today's update in the drawer (F6)", () => {
  test("the owner posts On track with a note and sees the toast and today's last-check line", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("checkin on track"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);
    await expect(checkinSection(page)).toContainText(messages.noCheckinYet);

    await pickLight(page, "On track");
    await checkinSection(page).getByLabel(labels.noteField).fill("Draft sent to design");
    const answer = page.waitForResponse((response) => response.request().method() === "POST" && response.url().includes("/api/checkins"));
    await checkinSection(page).getByRole("button", { name: labels.postButton }).click();

    expect((await answer).status()).toBe(200);
    await expect(toast(page, messages.posted)).toBeVisible();
    await expect(checkinSection(page)).toContainText(`On track today · ${mira.memberName} · Draft sent to design`);
  });

  test("Blocked with a note and no blocker shows the blocker error and saves nothing", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("checkin blocked"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await pickLight(page, "Blocked");
    await checkinSection(page).getByLabel(labels.noteField).fill("Waiting on the printer");
    await checkinSection(page).getByRole("button", { name: labels.postButton }).click();

    await expect(checkinSection(page).getByRole("alert")).toHaveText(messages.blockedNeedsBlocker);
    await expect(checkinSection(page)).toContainText(messages.noCheckinYet);
  });

  test("posting with no light picked asks for a status", async ({ page, request }) => {
    const item = await createItem(request, mira, uniqueTitle("checkin no light"));
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await checkinSection(page).getByLabel(labels.noteField).fill("Something happened");
    await checkinSection(page).getByRole("button", { name: labels.postButton }).click();

    await expect(checkinSection(page).getByRole("alert")).toHaveText(messages.pickStatus);
  });

  test("a helper who is not the owner sees the last check but no form", async ({ page, request }) => {
    const item = await createItem(request, asha, uniqueTitle("checkin helper"));
    await addHelpers(request, item.id, [await findMemberId(request, mira.memberName)]);
    await signInAs(page, mira.userName, `/#item-${item.id}`);

    await expect(checkinSection(page)).toContainText(messages.noCheckinYet);
    await expect(checkinSection(page).getByRole("button", { name: labels.postButton })).toHaveCount(0);
    await expect(checkinSection(page).getByRole("group", { name: labels.statusLight })).toHaveCount(0);
  });
});

test.describe("The Daily check-in menu badge, countdown and clocks (F58)", () => {
  test("the badge shows Due or Late by India time while an item waits, and is gone once the whole list is checked in", async ({ page, request }) => {
    const settings = await readCheckinSettings(request);
    const india = readIndiaClock();
    test.skip(!settings.days.includes(india.weekday), `Today in India (${india.day}, weekday ${india.weekday}) is not a check-in work day, so no badge shows.`);
    await createItem(request, mira, uniqueTitle("checkin badge"));
    const minutesLeft = minutesUntilDue(settings);
    await signInAs(page, mira.userName);

    const expectedBadge = Math.abs(minutesLeft) <= 2 ? /Due|Late/ : minutesLeft > 0 ? /Due/ : /Late/;
    await expect(checkinMenuEntry(page)).toContainText(expectedBadge);

    await checkInWholeListOf(request, await findMemberId(request, mira.memberName));
    await signInAs(page, mira.userName);
    await expect(checkinMenuEntry(page)).toBeVisible();
    await expect(checkinMenuEntry(page)).not.toContainText(/Due|Late/);
  });

  test("the menu shows the India and Detroit clocks", async ({ page }) => {
    await signInAs(page, mira.userName);

    await expect(page.getByRole("navigation", { name: labels.mainMenu })).toContainText(/India \d{2}:\d{2} · Detroit \d{1,2}:\d{2}\s?[AP]M/);
  });

  test("the countdown tells how long until the due time, that it passed, or that today has no check-in", async ({ page, request }) => {
    const settings = await readCheckinSettings(request);
    const india = readIndiaClock();
    const minutesLeft = minutesUntilDue(settings);
    await signInAs(page, mira.userName);

    const menu = page.getByRole("navigation", { name: labels.mainMenu });
    if (!settings.days.includes(india.weekday)) {
      await expect(menu).toContainText("No check-in today");
    } else if (Math.abs(minutesLeft) <= 2) {
      await expect(menu).toContainText(/Check-ins due in \d+h \d+m|Check-in deadline passed/);
    } else if (minutesLeft > 0) {
      await expect(menu).toContainText(/Check-ins due in \d+h \d+m/);
    } else {
      await expect(menu).toContainText("Check-in deadline passed");
    }
  });
});
