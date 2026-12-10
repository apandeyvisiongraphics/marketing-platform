import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

/*
 * Slice 8-5: the theme is saved per person (SPEC F50; brief docs/briefs/8-admin.md decision 15 and section 5 "8-5").
 *
 * Expected behaviour, read from legacy/marketing-desk.html (line numbers refer to it) and recorded by opening it in
 * the browser and clicking Theme > Dark:
 * - The top bar has a group "Theme" with "Auto", "Light" and "Dark" (gBar L:3909). With nothing saved Auto is
 *   pressed and the page root has no data-theme (theme() L:3904, applyTheme L:3905).
 * - Dark presses "Dark" and sets data-theme="dark" on the page root (ACT.theme L:3912).
 * - The choice is the pref `theme` (setP L:1462): kept as {"theme":"dark"} and saved 1.5 s later with the person's
 *   own prefs (savePrefs L:1463), which are loaded again when that person opens the app (L:1730).
 *   The browser copy (store('theme')) only paints the first frame (L:3913), so after a reload Dark shows before
 *   anyone signs in.
 * - A saved theme that is not auto, light or dark is treated as Auto (brief decision 15 allows only those three);
 *   the test starts with Dark in the browser copy so Auto can only come from the server value.
 *
 * Test data: Mira chooses the theme and Manu is the other person. Each test starts with neither of them having a
 * saved theme and puts both people's prefs back afterwards.
 */

// The dev users these tests sign in as.
const mira = "Mira Member";
const manu = "Manu Manager";

// The request headers that make an API call as the given seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return { "x-dev-user-id": String(users.find((user) => user.name === userName)!.id) };
}

// Reads a user's saved prefs from the server.
async function readPrefs(request: APIRequestContext, userName: string): Promise<Record<string, unknown>> {
  const response = await request.get("/api/me/prefs", { headers: await headersFor(request, userName) });
  return (await response.json()).prefs;
}

// Replaces a user's saved prefs on the server.
async function writePrefs(request: APIRequestContext, userName: string, prefs: Record<string, unknown>) {
  const response = await request.put("/api/me/prefs", { headers: await headersFor(request, userName), data: { prefs } });
  expect(response.ok(), await response.text()).toBe(true);
}

// Opens the app and signs in as the given dev user.
async function signInAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel("Dev user").selectOption({ label: userName });
}

// One button of the top-bar Theme switch.
function themeButton(page: Page, name: "Auto" | "Light" | "Dark") {
  return page.getByRole("group", { name: "Theme" }).getByRole("button", { name, exact: true });
}

// Waits for the next prefs save (sent about 1.5 s after the last change) and checks the server accepted it.
async function waitForPrefsSave(page: Page) {
  const response = await page.waitForResponse((answer) => answer.url().endsWith("/api/me/prefs") && answer.request().method() === "PUT");
  expect(response.ok()).toBe(true);
}

// Checks that Dark is pressed and the page root is dark.
async function expectDarkTheme(page: Page) {
  await expect(themeButton(page, "Dark")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
}

// Checks that Auto is pressed and the page root has no theme of its own.
async function expectAutoTheme(page: Page) {
  await expect(themeButton(page, "Auto")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toHaveAttribute("data-theme", /.*/);
}

// Each test starts with no saved theme for Mira or Manu; their other prefs are kept and put back afterwards.
let savedPrefs: { userName: string; prefs: Record<string, unknown> }[] = [];
test.beforeEach(async ({ request }) => {
  savedPrefs = [];
  for (const userName of [mira, manu]) {
    const prefs = await readPrefs(request, userName);
    savedPrefs.push({ userName, prefs });
    const { theme: _removedTheme, ...prefsWithoutTheme } = prefs;
    await writePrefs(request, userName, prefsWithoutTheme);
  }
});

// The page closes first, so a save still waiting in it cannot overwrite the prefs put back.
test.afterEach(async ({ page, request }) => {
  await page.close();
  for (const saved of savedPrefs) await writePrefs(request, saved.userName, saved.prefs);
});

test.describe("Theme saved per person (F50)", () => {
  test("choosing Dark darkens the page and saves theme dark in my prefs", async ({ page, request }) => {
    await signInAs(page, mira);
    await expectAutoTheme(page);

    const prefsSave = waitForPrefsSave(page);
    await themeButton(page, "Dark").click();
    await expectDarkTheme(page);
    await prefsSave;

    expect((await readPrefs(request, mira)).theme).toBe("dark");
  });

  test("after a reload with an empty browser store my Dark comes back from the server", async ({ page }) => {
    await signInAs(page, mira);
    const prefsSave = waitForPrefsSave(page);
    await themeButton(page, "Dark").click();
    await prefsSave;

    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expectAutoTheme(page);
    await page.getByLabel("Dev user").selectOption({ label: mira });

    await expectDarkTheme(page);
  });

  test("after a reload that keeps the browser store, Dark shows before anyone signs in", async ({ page }) => {
    await signInAs(page, mira);
    const prefsSave = waitForPrefsSave(page);
    await themeButton(page, "Dark").click();
    await prefsSave;

    await page.reload();

    await expect(page.getByLabel("Dev user")).toHaveValue("");
    await expectDarkTheme(page);
  });

  test("a person whose saved theme is not a known choice sees Auto", async ({ page, request }) => {
    await writePrefs(request, mira, { ...(await readPrefs(request, mira)), theme: "purple" });
    await page.addInitScript(() => localStorage.setItem("theme", "dark"));
    await page.goto("/");
    await expectDarkTheme(page);

    await page.getByLabel("Dev user").selectOption({ label: mira });

    await expectAutoTheme(page);
  });

  test("another person with no saved theme sees Auto, and switching back brings my Dark back", async ({ page, request }) => {
    await writePrefs(request, mira, { ...(await readPrefs(request, mira)), theme: "dark" });
    await signInAs(page, mira);
    await expectDarkTheme(page);

    await page.getByLabel("Dev user").selectOption({ label: manu });
    await expectAutoTheme(page);

    await page.getByLabel("Dev user").selectOption({ label: mira });
    await expectDarkTheme(page);
  });
});
