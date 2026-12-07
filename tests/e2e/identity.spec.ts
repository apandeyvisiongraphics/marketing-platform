import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";

/*
 * Slice 1: Identity and roles (SPEC F1, F20, part of F21, section 6, Q50, Q52).
 *
 * Expected behaviour, recorded from legacy/marketing-desk.html.
 * The page needs Claude's runtime (window.claude.use('db' | 'user')). Opened from disk it stops with
 * "The live data connection did not start." (boot, line 1700). It was run with a small in-memory
 * stand-in for window.claude that kept the page's own code unchanged; line numbers refer to the legacy file.
 *
 * Linking (F1)
 * - Legacy: an unlinked account sees "Which team member are you?" with one "I am <name>" button per
 *   unlinked active member (whoAmIPanel, lines 1672-1679). Clicking one links the account and shows
 *   "Welcome, Mira. You are signed in as Mira." (ACT.claim, line 1680). The account is also linked
 *   automatically by name (line 4563) or, for the artifact owner, to the first unlinked admin (line 1667).
 *   Our platform: no "pick your name". Linking is by email only (Q50). An account whose email matches
 *   no team member sees "No team member is linked to this email." and cannot write.
 * - Legacy: any write while unlinked is refused with the toast
 *   "Pick your name first so your changes are credited to you." and the page jumps to Home (guard, line 1353).
 *   Seen when posting an update unlinked: the toast showed and nothing was saved.
 *   Our platform: the server refuses with 403 "No team member is linked to this email." (section 5).
 *
 * Team & permissions (F21, lines 3086-3100)
 * - Legacy: there is no email field. Each row has first name, full name, role, colour, a "Linked to a
 *   Claude account" / "Not linked yet" tag, and for admins "Unlink", up/down arrows and
 *   "Remove from team" or "Reactivate".
 *   Our platform: an admin changes or clears the member's email instead (Q52). There is no Unlink.
 * - Legacy: "Remove from team" sets active: false and never deletes (ACT.mactive, line 3100). Toast
 *   "Manu removed from the team" with Undo; the row stays on the Team page and its button becomes
 *   "Reactivate". "Reactivate" sets active: true with toast "Manu is back on the team".
 *   Our platform: copied (Q52).
 * - Legacy: a removed member drops out of lists: members() skips active === false (line 1270), so the
 *   owner picker in "+ Task" showed No owner, Asha, Mira (Manu gone) and showed Manu again once active.
 *   Our platform: GET /api/members leaves inactive members out; ?all=true includes them (section 5).
 * - Legacy: a removed member who is already linked can still write. Seen: removed Mira posted an
 *   update and got "Update posted".
 *   Our platform: fixed. An inactive member is refused everywhere with
 *   "Your access is turned off. Please contact an admin." (Q52).
 * - Legacy: a member opens Team & permissions read-only: every field is disabled and the admin buttons
 *   are not drawn (ro(), line 3084); the heading says "Only Amit changes these." (line 4090).
 *   Our platform: the Team page is admin only; the server refuses a member with 403.
 *
 * Refused writes (F20)
 * - Legacy: denied() (line 3653) returns a toast that says who may do it, for example
 *   "Only Amit can change team members." for members. Buttons a role cannot use are often disabled
 *   instead (a member's own task showed "Approved & closed" disabled; nothing was saved).
 *   Our platform: the same message comes from the server as a 403 (section 5).
 */

// The screen labels these tests assume. The frontend agent builds the UI with exactly these.
const labels = {
  devUserPicker: "Dev user",
  teamPageLink: "Team & permissions",
  teamPageHeading: "Team & permissions",
  emailField: "Email",
  removeButton: "Remove from team",
  reactivateButton: "Reactivate",
  removedToast: "Manu removed from the team",
  reactivatedToast: "Manu is back on the team",
};

// Messages fixed by the spec (Q50, Q52, legacy line 3656).
const messages = {
  unlinked: "No team member is linked to this email.",
  inactive: "Your access is turned off. Please contact an admin.",
  onlyAdminChangesTeam: "Only Amit can change team members.",
  duplicateEmail: "Another team member already has this email.",
  invalidEmail: "email: Enter a valid email address.",
  ownEmail: "You cannot change your own email. Ask another admin.",
};

// The dev users and the team members the seed gives them (Q52).
const asha = { userName: "Asha Admin", fullName: "Asha Admin", email: "asha@example.com" };
const manu = { userName: "Manu Manager", fullName: "Manu Manager", email: "manu@example.com" };
const mira = { userName: "Mira Member", fullName: "Mira Member", email: "mira@example.com" };

// Signs in with the dev login as the named seeded user, the way a person would on the first screen.
async function signInAs(page: Page, userName: string) {
  await page.goto("/");
  await page.getByLabel(labels.devUserPicker).selectOption({ label: userName });
}

// Opens the Team page from the navigation and waits for its heading.
async function openTeamPage(page: Page) {
  await page.getByRole("link", { name: labels.teamPageLink }).click();
  await expect(page.getByRole("heading", { name: labels.teamPageHeading })).toBeVisible();
}

// Finds the row of one team member on the Team page by the full name shown in it.
function memberRow(page: Page, fullName: string): Locator {
  return page.getByRole("row").filter({ hasText: fullName });
}

// Types a new email (empty clears it) and leaves the field, which saves it like the legacy page does.
// Waits for the server to answer with the expected status, so the next step sees the result.
async function saveEmail(page: Page, row: Locator, email: string, expectedStatus = 200) {
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.url().includes("/api/members/"));
  await row.getByLabel(labels.emailField).fill(email);
  await row.getByLabel(labels.emailField).press("Tab");
  expect((await saved).status()).toBe(expectedStatus);
}

// Finds the dev user id the server uses for a seeded user, to call the API as that user.
async function findDevUserId(request: APIRequestContext, userName: string): Promise<number> {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return users.find((user) => user.name === userName)!.id;
}

// Lists every team member, including removed ones, as Asha the admin.
async function listAllMembers(request: APIRequestContext) {
  const ashaId = await findDevUserId(request, asha.userName);
  const response = await request.get("/api/members?all=true", { headers: { "x-dev-user-id": String(ashaId) } });
  return (await response.json()) as { id: number; fullName: string; email: string | null; active: boolean }[];
}

// Reads the email the server has stored for one member, to prove a refused change saved nothing.
async function findStoredEmail(request: APIRequestContext, fullName: string) {
  return (await listAllMembers(request)).find((member) => member.fullName === fullName)!.email;
}

// Puts Mira's and Manu's email and active flag back to the seeded values through the API as Asha,
// so each test starts and ends with the seeded data whatever happened in the browser.
// It does not undo everything: each run leaves new record_history rows for the changes, and a member
// who is linked again gets a fresh linked_at. No test reads either of them.
async function restoreSeededMembers(request: APIRequestContext) {
  const ashaId = await findDevUserId(request, asha.userName);
  const members = await listAllMembers(request);
  for (const seeded of [mira, manu]) {
    const member = members.find((each) => each.fullName === seeded.fullName)!;
    const response = await request.patch(`/api/members/${member.id}`, {
      headers: { "x-dev-user-id": String(ashaId) },
      data: { email: seeded.email, active: true },
    });
    expect(response.status()).toBe(200);
  }
}

// Every test changes the same seeded Mira and Manu rows, so the tests in this file run one at a time.
test.describe.configure({ mode: "serial" });

// Starts every test from the seeded team, even if an earlier run stopped half way.
test.beforeEach(async ({ request }) => {
  await restoreSeededMembers(request);
});

// Leaves the seeded team as it was found.
test.afterEach(async ({ request }) => {
  await restoreSeededMembers(request);
});

test("an admin can change a member's email", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await saveEmail(page, memberRow(page, mira.fullName), "mira.new@example.com");

  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await expect(memberRow(page, mira.fullName).getByLabel(labels.emailField)).toHaveValue("mira.new@example.com");
});

test("an admin cannot give a member an email another member already has", async ({ page, request }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const miraRow = memberRow(page, mira.fullName);
  await saveEmail(page, miraRow, manu.email, 409);

  await expect(miraRow.getByRole("alert")).toHaveText(messages.duplicateEmail);
  await expect(miraRow.getByLabel(labels.emailField)).toHaveValue(mira.email);
  expect(await findStoredEmail(request, mira.fullName)).toBe(mira.email);
});

test("an admin cannot give a member an email that is not valid", async ({ page, request }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const miraRow = memberRow(page, mira.fullName);
  await saveEmail(page, miraRow, "abc", 400);

  await expect(miraRow.getByRole("alert")).toHaveText(messages.invalidEmail);
  await expect(miraRow.getByLabel(labels.emailField)).toHaveValue(mira.email);
  expect(await findStoredEmail(request, mira.fullName)).toBe(mira.email);
});

test("an admin cannot change their own email", async ({ page, request }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const ashaRow = memberRow(page, asha.fullName);
  await saveEmail(page, ashaRow, "asha.new@example.com", 400);

  await expect(ashaRow.getByRole("alert")).toHaveText(messages.ownEmail);
  await expect(ashaRow.getByLabel(labels.emailField)).toHaveValue(asha.email);
  expect(await findStoredEmail(request, asha.fullName)).toBe(asha.email);
});

test("an admin has no Remove from team button on their own row", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await expect(memberRow(page, manu.fullName).getByRole("button", { name: labels.removeButton })).toBeVisible();

  await expect(memberRow(page, asha.fullName).getByRole("button", { name: labels.removeButton })).toHaveCount(0);
});

test("a member whose email an admin cleared sees that no team member is linked", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await saveEmail(page, memberRow(page, mira.fullName), "");

  await signInAs(page, mira.userName);
  await expect(page.getByText(messages.unlinked)).toBeVisible();
});

test("an admin can remove a member from the team", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await memberRow(page, manu.fullName).getByRole("button", { name: labels.removeButton }).click();

  await expect(page.getByText(labels.removedToast)).toBeVisible();
  await expect(memberRow(page, manu.fullName).getByRole("button", { name: labels.reactivateButton })).toBeVisible();
});

test("a removed member sees that their access is turned off", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await memberRow(page, manu.fullName).getByRole("button", { name: labels.removeButton }).click();
  await expect(memberRow(page, manu.fullName).getByRole("button", { name: labels.reactivateButton })).toBeVisible();

  await signInAs(page, manu.userName);
  await expect(page.getByText(messages.inactive)).toBeVisible();
});

test("a reactivated member can sign in again", async ({ page }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await memberRow(page, manu.fullName).getByRole("button", { name: labels.removeButton }).click();
  await memberRow(page, manu.fullName).getByRole("button", { name: labels.reactivateButton }).click();
  await expect(page.getByText(labels.reactivatedToast)).toBeVisible();

  await signInAs(page, manu.userName);
  await expect(page.getByText(`Signed in as ${manu.userName}`, { exact: true })).toBeVisible();
  await expect(page.getByText(messages.inactive)).toHaveCount(0);
});

test("a removed member drops out of the team list but stays in the full list", async ({ request }) => {
  const ashaId = await findDevUserId(request, asha.userName);
  const manuMember = (await listAllMembers(request)).find((member) => member.fullName === manu.fullName)!;
  const removed = await request.patch(`/api/members/${manuMember.id}`, { headers: { "x-dev-user-id": String(ashaId) }, data: { active: false } });
  expect(removed.status()).toBe(200);

  const activeList = await (await request.get("/api/members", { headers: { "x-dev-user-id": String(ashaId) } })).json();
  expect(activeList.map((member: { fullName: string }) => member.fullName)).not.toContain(manu.fullName);
  expect((await listAllMembers(request)).map((member) => member.fullName)).toContain(manu.fullName);
});

test("a member does not see the Team page link", async ({ page }) => {
  await signInAs(page, asha.userName);
  await expect(page.getByRole("link", { name: labels.teamPageLink })).toBeVisible();

  await signInAs(page, mira.userName);
  await expect(page.getByText(`Signed in as ${mira.userName}`, { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: labels.teamPageLink })).toHaveCount(0);
});

test("the server refuses a member who tries to change an email", async ({ request }) => {
  const miraId = await findDevUserId(request, mira.userName);
  const manuMember = (await listAllMembers(request)).find((member) => member.fullName === manu.fullName)!;

  const response = await request.patch(`/api/members/${manuMember.id}`, {
    headers: { "x-dev-user-id": String(miraId) },
    data: { email: "taken.over@example.com" },
  });

  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ error: messages.onlyAdminChangesTeam });
  expect((await listAllMembers(request)).find((member) => member.id === manuMember.id)!.email).toBe(manu.email);
});
