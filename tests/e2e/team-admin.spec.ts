import { expect, test, type APIRequestContext, type Locator, type Page, type Response } from "@playwright/test";

/*
 * Slice 8-1: Team admin (SPEC F21, brief docs/briefs/8-admin.md decisions 1-5 and 16, section 5 "8-1").
 *
 * Expected behaviour, recorded from legacy/marketing-desk.html (it needs Claude's runtime, so it was read
 * with the page's own code; line numbers refer to the legacy file).
 *
 * - Add member (ACT.madd, L:3098): the admin types a first name and an optional full name and clicks
 *   "Add member". An empty first name does nothing. The member gets the first word as first name, the full
 *   name (or the typed text), role member, the next colour of the palette by team size, active, last in order.
 *   Toast "<typed name> added. Share the artifact with them ..." (our platform drops the sharing hint, decision 2).
 *   Our platform adds an optional email (Q53).
 * - Each row (setTeam, L:3088-3095) has "First name", "Full name", a role select (Member / Operations / Admin),
 *   a colour input "Colour", and ↑ / ↓. A change saves on change (CHG.mset, L:3097); an empty first name is
 *   ignored. ↑ / ↓ swap the order of two neighbours (ACT.mmove, L:3101).
 *   Our platform: the server refuses an empty first name (decision 3) and a role change that leaves no active
 *   admin with an email (decision 1). Legacy had no such guard.
 * - Managers (L:4593-4602): a checkbox per active member saves `mgr`.
 * - What each role can do (VIEWR.perms, L:4089-4104): one checkbox per permission for Operations and Member,
 *   the admin column fixed "✓"; a tick saves with toast "Permission saved" (CHG.permset). The rules are
 *   "checked every time someone saves": a member given `goals` may then change goal quarters.
 * - A member sees the page read-only: inputs disabled and admin buttons not drawn (ro(), L:3084), header
 *   "Who is on the team and what each role can do. Only Amit changes these." (L:4090). Our platform: the
 *   server refuses the writes with 403 (decision 1).
 */

// The screen names these tests use (brief section 5, "8-1 Team & permissions").
const labels = {
  devUserPicker: "Dev user",
  teamPageLink: "Team & permissions",
  teamPageHeading: "Team & permissions",
  firstName: "First name",
  fullName: "Full name",
  newFullName: "Full name (optional)",
  newEmail: "Email (optional)",
  addMember: "Add member",
  role: "Role",
  colour: "Colour",
  goalsForMember: "Create and edit goals for Member",
  permissionSavedToast: "Permission saved",
  memberHelp: "Who is on the team and what each role can do. Only Amit changes these.",
};

// Messages fixed by the brief (decisions 1-3).
const messages = {
  emptyName: "name: Give a first name.",
  lastAdmin: "The team must keep at least one active admin with an email.",
  onlyAdminChangesTeam: "Only Amit can change team members.",
  onlyAdminChangesPermissions: "Only Amit can change permissions.",
  goalsRefused: "Your role can view goals but not change them. Ask Priyanka or Amit.",
};

// The colours a new member gets in turn (legacy `madd`, decision 2).
const palette = ["#3f6b00", "#2f6f9f", "#8f5600", "#7b3fa0", "#b42318", "#0f766e", "#c2185b", "#475569"];

// The seeded dev users used here (Q52).
const asha = { userName: "Asha Admin", firstName: "Asha", email: "asha@example.com" };
const mira = { userName: "Mira Member", firstName: "Mira" };

type TeamMember = { id: number; name: string; fullName: string; email: string | null; role: string; color: string; active: boolean; mgr: boolean; order: number };

// Members added by the running test, removed from the team again after it so other tests see the seeded team.
const addedMemberIds: number[] = [];
// Other admins demoted by the last-admin test, made admin again after it.
const demotedAdminIds: number[] = [];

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

// Finds the members-list row of one member by its "Move up <first name>" button, since names now sit in inputs.
function memberRow(page: Page, firstName: string): Locator {
  return page.getByRole("row").filter({ has: page.getByRole("button", { name: `Move up ${firstName}`, exact: true }) });
}

// Runs a browser action and waits for the API call it makes (method and path part), so the next step sees the result.
async function waitForApiCall(page: Page, method: string, pathPart: string, action: () => Promise<void>): Promise<Response> {
  const answered = page.waitForResponse((response) => response.request().method() === method && response.url().includes(pathPart));
  await action();
  return answered;
}

// Types into a text field of a row and leaves it, which saves it, and checks the server's answer status.
async function saveTextField(page: Page, row: Locator, label: string, value: string, expectedStatus = 200) {
  const response = await waitForApiCall(page, "PATCH", "/api/members/", async () => {
    await row.getByLabel(label, { exact: true }).fill(value);
    await row.getByLabel(label, { exact: true }).press("Tab");
  });
  expect(response.status()).toBe(expectedStatus);
}

// Finds the dev user id the server uses for a seeded user, to call the API as that user.
async function findDevUserId(request: APIRequestContext, userName: string): Promise<number> {
  const users: { id: number; name: string }[] = await (await request.get("/api/dev/users")).json();
  return users.find((user) => user.name === userName)!.id;
}

// Builds the dev login header that makes an API call as the named seeded user.
async function headersFor(request: APIRequestContext, userName: string) {
  return { "x-dev-user-id": String(await findDevUserId(request, userName)) };
}

// Lists every team member, removed ones too, in the server's order, as Asha the admin.
async function listAllMembers(request: APIRequestContext): Promise<TeamMember[]> {
  const response = await request.get("/api/members?all=true", { headers: await headersFor(request, asha.userName) });
  return response.json();
}

// Finds one member by first name in the server's full list.
async function findMember(request: APIRequestContext, firstName: string): Promise<TeamMember | undefined> {
  return (await listAllMembers(request)).find((member) => member.name === firstName);
}

// Changes a member through the API as Asha and checks the server accepted it.
async function patchMemberAsAsha(request: APIRequestContext, id: number, changes: Record<string, unknown>) {
  const response = await request.patch(`/api/members/${id}`, { headers: await headersFor(request, asha.userName), data: changes });
  expect(response.status()).toBe(200);
}

// Adds a member through the API as Asha with a first name no other run uses, and remembers it for clean-up.
async function addMemberAsAsha(request: APIRequestContext, prefix: string): Promise<TeamMember> {
  const name = `${prefix}${Date.now().toString(36)}`;
  const response = await request.post("/api/members", { headers: await headersFor(request, asha.userName), data: { name, fullName: `${name} Tester` } });
  expect(response.status()).toBe(201);
  const member: TeamMember = await response.json();
  addedMemberIds.push(member.id);
  return member;
}

// Sets one permission cell through the API as Asha, used to put the matrix back to its default.
async function setPermissionAsAsha(request: APIRequestContext, permission: string, role: string, allowed: boolean) {
  const response = await request.put(`/api/settings/perms/${permission}/${role}`, { headers: await headersFor(request, asha.userName), data: { allowed } });
  expect(response.status()).toBe(200);
}

// Tries a goal-quarter change as Mira (it needs the `goals` permission) and answers the server's response.
async function changeQuarterAsMira(request: APIRequestContext) {
  const settings = await (await request.get("/api/settings", { headers: await headersFor(request, asha.userName) })).json();
  const quarterId: string = settings.quarters[0].id;
  return request.put(`/api/settings/quarters/${quarterId}`, { headers: await headersFor(request, mira.userName), data: {} });
}

// Reads what Mira may do now, as GET /api/me answers it for her.
async function readMiraPermissions(request: APIRequestContext): Promise<Record<string, boolean>> {
  const me = await (await request.get("/api/me", { headers: await headersFor(request, mira.userName) })).json();
  return me.can;
}

// The tests change the same seeded rows and settings, so they run one at a time.
test.describe.configure({ mode: "serial" });

// Puts back what any test may have changed: Mira's role, the goals permission for Member, demoted admins,
// and removes members added by the test from the team (members are never deleted).
test.afterEach(async ({ request }) => {
  const miraMember = (await findMember(request, mira.firstName))!;
  await patchMemberAsAsha(request, miraMember.id, { role: "member" });
  await setPermissionAsAsha(request, "goals", "member", false);
  for (const id of demotedAdminIds.splice(0)) await patchMemberAsAsha(request, id, { role: "admin" });
  for (const id of addedMemberIds.splice(0)) await patchMemberAsAsha(request, id, { active: false });
});

test("an admin adds a member with first name, full name and email", async ({ page, request }) => {
  const name = `Tara${Date.now().toString(36)}`;
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await page.getByRole("textbox", { name: labels.firstName, exact: true }).last().fill(name);
  await page.getByLabel(labels.newFullName).fill(`${name} Khan`);
  await page.getByLabel(labels.newEmail).fill(`${name.toLowerCase()}@example.com`);
  const response = await waitForApiCall(page, "POST", "/api/members", () => page.getByRole("button", { name: labels.addMember }).click());
  expect(response.status()).toBe(201);

  const added = (await findMember(request, name))!;
  addedMemberIds.push(added.id);
  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await expect(memberRow(page, name).getByLabel(labels.fullName, { exact: true })).toHaveValue(`${name} Khan`);
  expect(added).toMatchObject({ fullName: `${name} Khan`, email: `${name.toLowerCase()}@example.com`, role: "member", active: true });
  expect(palette).toContain(added.color);
});

test("adding a member with an empty first name saves nothing", async ({ page, request }) => {
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const teamSizeBefore = (await listAllMembers(request)).length;
  const answers: Response[] = [];
  page.on("response", (response) => {
    if (response.request().method() === "POST" && response.url().includes("/api/members")) answers.push(response);
  });
  await page.getByLabel(labels.newFullName).fill("Nobody Here");
  await page.getByRole("button", { name: labels.addMember }).click();

  await page.waitForTimeout(500);
  for (const answer of answers) expect(answer.status()).toBe(400);
  if (answers.length > 0) await expect(page.getByText(messages.emptyName)).toBeVisible();
  expect((await listAllMembers(request)).length).toBe(teamSizeBefore);
});

test("an admin renames a member's first and full name", async ({ page, request }) => {
  const member = await addMemberAsAsha(request, "Ravi");
  const newName = `Ronan${Date.now().toString(36)}`;
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await saveTextField(page, memberRow(page, member.name), labels.fullName, `${newName} Patel`);
  await saveTextField(page, memberRow(page, member.name), labels.firstName, newName);

  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await expect(memberRow(page, newName).getByLabel(labels.fullName, { exact: true })).toHaveValue(`${newName} Patel`);
  expect((await listAllMembers(request)).find((each) => each.id === member.id)).toMatchObject({ name: newName, fullName: `${newName} Patel` });
});

test("an admin cannot save an empty first name", async ({ page, request }) => {
  const member = await addMemberAsAsha(request, "Esha");
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const row = memberRow(page, member.name);
  const firstNameField = row.getByLabel(labels.firstName, { exact: true });
  await firstNameField.fill("");
  await firstNameField.press("Tab");

  await page.waitForTimeout(500);
  expect((await listAllMembers(request)).find((each) => each.id === member.id)!.name).toBe(member.name);
});

test("an admin makes a member Operations and the member's permissions change", async ({ page, request }) => {
  expect((await readMiraPermissions(request)).goals).toBe(false);
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const response = await waitForApiCall(page, "PATCH", "/api/members/", () =>
    memberRow(page, mira.firstName).getByLabel(labels.role).selectOption({ label: "Operations" }).then(() => undefined),
  );
  expect(response.status()).toBe(200);

  expect((await findMember(request, mira.firstName))!.role).toBe("ops");
  expect((await readMiraPermissions(request)).goals).toBe(true);
});

test("demoting the last admin is refused and the role goes back to Admin", async ({ page, request }) => {
  const otherAdmins = (await listAllMembers(request)).filter((member) => member.role === "admin" && member.active && member.email && member.email !== asha.email);
  for (const admin of otherAdmins) {
    await patchMemberAsAsha(request, admin.id, { role: "member" });
    demotedAdminIds.push(admin.id);
  }
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const roleSelect = memberRow(page, asha.firstName).getByLabel(labels.role);
  const response = await waitForApiCall(page, "PATCH", "/api/members/", () => roleSelect.selectOption({ label: "Member" }).then(() => undefined));
  expect(response.status()).toBe(400);

  await expect(page.getByText(messages.lastAdmin)).toBeVisible();
  await expect(roleSelect.locator("option:checked")).toHaveText("Admin");
  expect((await findMember(request, asha.firstName))!.role).toBe("admin");
});

test("an admin changes a member's colour", async ({ page, request }) => {
  const member = await addMemberAsAsha(request, "Cara");
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const response = await waitForApiCall(page, "PATCH", "/api/members/", () => memberRow(page, member.name).getByLabel(labels.colour).fill("#123456"));
  expect(response.status()).toBe(200);

  expect((await listAllMembers(request)).find((each) => each.id === member.id)!.color).toBe("#123456");
});

test("moving a member up puts them before the member above", async ({ page, request }) => {
  const upper = await addMemberAsAsha(request, "Uma");
  const lower = await addMemberAsAsha(request, "Lev");
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await waitForApiCall(page, "PATCH", "/api/members/", () => page.getByRole("button", { name: `Move up ${lower.name}`, exact: true }).click());

  await expect.poll(async () => (await listAllMembers(request)).map((each) => each.id).filter((id) => id === upper.id || id === lower.id)).toEqual([lower.id, upper.id]);
});

test("moving a member down puts them after the member below", async ({ page, request }) => {
  const upper = await addMemberAsAsha(request, "Ida");
  const lower = await addMemberAsAsha(request, "Jon");
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  await waitForApiCall(page, "PATCH", "/api/members/", () => page.getByRole("button", { name: `Move down ${upper.name}`, exact: true }).click());

  await expect.poll(async () => (await listAllMembers(request)).map((each) => each.id).filter((id) => id === upper.id || id === lower.id)).toEqual([lower.id, upper.id]);
});

test("an admin marks a member as a manager", async ({ page, request }) => {
  const member = await addMemberAsAsha(request, "Maya");
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const response = await waitForApiCall(page, "PATCH", "/api/members/", () => page.getByRole("checkbox", { name: `Manager: ${member.fullName}` }).check());
  expect(response.status()).toBe(200);

  expect((await listAllMembers(request)).find((each) => each.id === member.id)!.mgr).toBe(true);
});

test("ticking a permission for Member lets a member do that through the API", async ({ page, request }) => {
  expect((await changeQuarterAsMira(request)).status()).toBe(403);
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const response = await waitForApiCall(page, "PUT", "/api/settings/perms/goals/member", () => page.getByRole("checkbox", { name: labels.goalsForMember }).check());
  expect(response.status()).toBe(200);

  await expect(page.getByText(labels.permissionSavedToast)).toBeVisible();
  expect((await changeQuarterAsMira(request)).status()).toBe(200);
});

test("unticking a permission for Member refuses the member again", async ({ page, request }) => {
  await setPermissionAsAsha(request, "goals", "member", true);
  await signInAs(page, asha.userName);
  await openTeamPage(page);
  const response = await waitForApiCall(page, "PUT", "/api/settings/perms/goals/member", () => page.getByRole("checkbox", { name: labels.goalsForMember }).uncheck());
  expect(response.status()).toBe(200);

  await expect(page.getByText(labels.permissionSavedToast)).toBeVisible();
  const refused = await changeQuarterAsMira(request);
  expect(refused.status()).toBe(403);
  expect(await refused.json()).toEqual({ error: messages.goalsRefused });
});

test("a member sees the Team page read-only", async ({ page }) => {
  await signInAs(page, mira.userName);
  await openTeamPage(page);

  await expect(page.getByText(labels.memberHelp)).toBeVisible();
  await expect(memberRow(page, mira.firstName).getByLabel(labels.firstName, { exact: true })).toBeDisabled();
  await expect(memberRow(page, mira.firstName).getByLabel(labels.role)).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: labels.goalsForMember })).toBeDisabled();
  await expect(page.getByRole("button", { name: labels.addMember })).toHaveCount(0);
});

test("the server refuses a member who tries to add a team member", async ({ request }) => {
  const teamSizeBefore = (await listAllMembers(request)).length;
  const response = await request.post("/api/members", { headers: await headersFor(request, mira.userName), data: { name: "Sneaky" } });

  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ error: messages.onlyAdminChangesTeam });
  expect((await listAllMembers(request)).length).toBe(teamSizeBefore);
});

test("the server refuses a member who tries to change a permission", async ({ request }) => {
  const response = await request.put("/api/settings/perms/goals/member", { headers: await headersFor(request, mira.userName), data: { allowed: true } });

  expect(response.status()).toBe(403);
  expect(await response.json()).toEqual({ error: messages.onlyAdminChangesPermissions });
  expect((await readMiraPermissions(request)).goals).toBe(false);
});
