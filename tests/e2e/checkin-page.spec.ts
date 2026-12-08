import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 3-2: the Daily check-in page (SPEC F6, F7; brief docs/briefs/3-check-ins.md, Decisions 8, 14-17, "Screen").
 *
 * Expected behaviour comes from legacy/marketing-desk.html (lines 2421-2550 and 5321-5392) and the brief texts:
 * - "Submit check-in" with At risk and no comment: "<title>: add a comment for At risk."; with the comment the toast
 *   "Check-in saved for <n item(s)>." shows.
 * - Totals "Today across all projects and tasks" and "Flagged" count the At risk row.
 * - A helper row shows "Only the owner can check in." (Decision 14 fixes a legacy bug).
 * - Today's grid cell pop-up: Yellow with an empty reason gives "Add a one-line reason."; with a reason the toast
 *   "<title>: At risk today" shows and the cell shows At risk.
 * - "Same as yesterday · <n>" is disabled when n is 0 (legacy line 2435).
 * - At 390px each item has a group "Today for <title>" with Green, Yellow and Red.
 *
 * Not tested: copying yesterday's light. The API only writes today, so a previous-work-day entry cannot be made
 * without editing the database by hand, which these tests never do. Only the button state is checked.
 */

// The screen labels these tests use, from the brief's "Screen" section.
const labels = {
  devUserPicker: "Dev user",
  mainMenu: "Main menu",
  checkinLink: /^Daily check-in/,
  submit: "Submit check-in",
  totals: "Today across all projects and tasks",
  flagged: "Flagged",
  sameAsYesterday: /^Same as yesterday · \d+$/,
};

// The dev users and the first names their team members have in the seed.
const asha = { userName: "Asha Admin", memberName: "Asha" };
const mira = { userName: "Mira Member", memberName: "Mira" };

type StoredItem = { id: number; title: string };

// Makes a title no other test or run uses, so tests never touch each other's items.
function uniqueTitle(what: string) {
  return `e2e ${what} ${Date.now()}-${Math.floor(Math.random() * 10000)}`;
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

// Creates an Ad hoc one-off task through the API, owned by the given user's own member.
async function createItem(request: APIRequestContext, user: { userName: string; memberName: string }, title: string) {
  const response = await request.post("/api/items", {
    headers: await headersFor(request, user.userName),
    data: { kind: "task", title, owner: await findMemberId(request, user.memberName), goalId: "_adhoc", actType: "c_blog" },
  });
  expect(response.status()).toBe(201);
  return (await response.json()) as StoredItem;
}

// Adds helpers to an item through the API as Asha (helpers are set by a change, not at creation).
async function addHelpers(request: APIRequestContext, id: number, helpers: number[]) {
  const response = await request.patch(`/api/items/${id}`, { headers: await headersFor(request, asha.userName), data: { helpers } });
  expect(response.status()).toBe(200);
}

// Tells whether today in India is one of the team's check-in work days, and gives the day for skip messages.
async function readWorkDay(request: APIRequestContext) {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, asha.userName) })).json();
  const weekday = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" }).format(new Date());
  const weekdayNumber = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(weekday);
  return { isWorkDay: (settings.checkin.days as number[]).includes(weekdayNumber), weekday };
}

// Skips the test on a non-work day, because the page then shows "Today is not a check-in day." and no controls.
async function skipUnlessWorkDay(request: APIRequestContext) {
  const { isWorkDay, weekday } = await readWorkDay(request);
  test.skip(!isWorkDay, `Today in India (${weekday}) is not a check-in work day, so the page has no check-in controls.`);
}

// Signs in with the dev login as a seeded user and opens the Daily check-in page from the main menu.
async function openCheckinPage(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
  await page.getByRole("navigation", { name: labels.mainMenu }).getByRole("link", { name: labels.checkinLink }).click();
}

// The light buttons of one row in "Your check-in".
function rowLights(page: Page, title: string) {
  return page.getByRole("group", { name: `Status for ${title}`, exact: true });
}

// The comment box of one row in "Your check-in", labelled "Comment for <title>".
function rowComment(page: Page, title: string) {
  return page.getByRole("textbox", { name: `Comment for ${title}`, exact: true });
}

// The pop-up that today's grid cell opens, named "<short title> · <d-Mon> (today)".
function todayPopup(page: Page) {
  return page.getByRole("dialog", { name: /\(today\)$/ });
}

// The toast showing the given text.
function toast(page: Page, text: string | RegExp) {
  return page.getByRole("status").filter({ hasText: text });
}

// Today's grid cell for an item, which opens the pop-up.
function todayCell(page: Page, title: string) {
  return page.getByRole("button", { name: `${title}. Click to set.`, exact: true });
}

test.describe("Your check-in on the Daily check-in page (F6)", () => {
  test("At risk with no comment is refused, and with a comment both rows save", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const onTrack = await createItem(request, mira, uniqueTitle("page on track"));
    const atRisk = await createItem(request, mira, uniqueTitle("page at risk"));
    await openCheckinPage(page, mira.userName);

    await rowLights(page, onTrack.title).getByRole("button", { name: "On track", exact: true }).click();
    await rowLights(page, atRisk.title).getByRole("button", { name: "At risk", exact: true }).click();
    await page.getByRole("button", { name: labels.submit }).click();
    await expect(page.getByText(`${atRisk.title}: add a comment for At risk.`)).toBeVisible();

    await rowComment(page, atRisk.title).fill("Waiting on legal review");
    await page.getByRole("button", { name: labels.submit }).click();
    await expect(toast(page, /^Check-in saved for \d+ items?\./)).toBeVisible();
  });

  test("the totals and the Flagged list show an At risk check-in", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const atRisk = await createItem(request, mira, uniqueTitle("page flagged"));
    await openCheckinPage(page, mira.userName);

    await rowLights(page, atRisk.title).getByRole("button", { name: "At risk", exact: true }).click();
    await rowComment(page, atRisk.title).fill("Vendor is late");
    await page.getByRole("button", { name: labels.submit }).click();
    await expect(toast(page, /^Check-in saved for/)).toBeVisible();

    await expect(page.getByRole("region", { name: labels.totals })).toContainText(/At risk\s*\d+|\d+\s*At risk/);
    const flagged = page.getByRole("region", { name: labels.flagged });
    await expect(flagged).toContainText(/\d+ need attention/);
    await expect(flagged).toContainText(atRisk.title);
  });

  test("submitting again with nothing changed sends no request and still shows the toast", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const first = await createItem(request, mira, uniqueTitle("resubmit one"));
    const second = await createItem(request, mira, uniqueTitle("resubmit two"));
    await openCheckinPage(page, mira.userName);

    await rowLights(page, first.title).getByRole("button", { name: "On track", exact: true }).click();
    await rowLights(page, second.title).getByRole("button", { name: "On track", exact: true }).click();
    await page.getByRole("button", { name: labels.submit }).click();
    await expect(toast(page, /^Check-in saved for/)).toBeVisible();
    await expect(toast(page, /^Check-in saved for/)).toHaveCount(0, { timeout: 15000 });

    let checkinPosts = 0;
    page.on("request", (sent) => {
      if (sent.method() === "POST" && new URL(sent.url()).pathname === "/api/checkins") checkinPosts += 1;
    });
    await page.getByRole("button", { name: labels.submit }).click();
    await expect(toast(page, /^Check-in saved for \d+ items?\./)).toBeVisible();
    expect(checkinPosts).toBe(0);
  });

  test("a helper sees the item with no check-in controls", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const item = await createItem(request, asha, uniqueTitle("page helper"));
    await addHelpers(request, item.id, [await findMemberId(request, mira.memberName)]);
    await openCheckinPage(page, mira.userName);

    // The row has no container role, so the test checks the link, the missing controls and the message separately.
    const yourCheckin = page.getByRole("region", { name: "Your check-in" });
    await expect(yourCheckin.getByRole("link", { name: item.title, exact: true })).toBeVisible();
    await expect(yourCheckin).toContainText("Only the owner can check in.");
    await expect(rowLights(page, item.title)).toHaveCount(0);
    await expect(rowComment(page, item.title)).toHaveCount(0);
  });
});

test.describe("The status history grid (F7)", () => {
  test("Yellow with an empty reason asks for a reason", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const item = await createItem(request, mira, uniqueTitle("grid empty reason"));
    await openCheckinPage(page, mira.userName);

    await todayCell(page, item.title).click();
    await todayPopup(page).getByRole("button", { name: "Yellow", exact: true }).click();
    await todayPopup(page).getByRole("button", { name: "Save", exact: true }).click();
    await expect(toast(page, "Add a one-line reason.")).toBeVisible();
  });

  test("Yellow with a reason saves and today's cell shows At risk", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const item = await createItem(request, mira, uniqueTitle("grid yellow"));
    await openCheckinPage(page, mira.userName);

    await todayCell(page, item.title).click();
    await todayPopup(page).getByRole("button", { name: "Yellow", exact: true }).click();
    await todayPopup(page).getByPlaceholder("Why at risk? (required)").fill("Copy still in review");
    await todayPopup(page).getByRole("button", { name: "Save", exact: true }).click();

    await expect(toast(page, `${item.title}: At risk today`)).toBeVisible();
    // The cell is a colour with the tooltip "<Mon D>: <Label>"; its accessible name does not carry the light.
    await expect(todayCell(page, item.title)).toHaveAttribute("title", /: At risk$/);
  });

  test("Same as yesterday shows how many items it would copy, and is disabled at zero", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    await openCheckinPage(page, mira.userName);

    const button = page.getByRole("button", { name: labels.sameAsYesterday });
    await expect(button).toBeVisible();
    const count = Number((await button.textContent())!.match(/\d+/)![0]);
    if (count === 0) await expect(button).toBeDisabled();
    else await expect(button).toBeEnabled();
  });
});

test.describe("The Daily check-in page at phone width", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("each item has a Today card with Green, Yellow and Red", async ({ page, request }) => {
    await skipUnlessWorkDay(request);
    const item = await createItem(request, mira, uniqueTitle("phone card"));
    await openCheckinPage(page, mira.userName);

    const card = page.getByRole("group", { name: `Today for ${item.title}`, exact: true });
    for (const light of ["Green", "Yellow", "Red"]) {
      await expect(card.getByRole("button", { name: light, exact: true })).toBeVisible();
    }
  });
});

test("on a non-work day the page says today is not a check-in day", async ({ page, request }) => {
  const { isWorkDay, weekday } = await readWorkDay(request);
  test.skip(isWorkDay, `Today in India (${weekday}) is a work day; this test only runs on a non-work day.`);
  await openCheckinPage(page, mira.userName);
  await expect(page.getByText("Today is not a check-in day.")).toBeVisible();
});
