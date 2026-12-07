import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import type { DbWithTransactions } from "../src/db";
import { createFakeTeamDb, devUsers } from "./fake-team-db";

// Sends one request as the given dev user to a fresh app built on the given fake database.
function requestAs(db: DbWithTransactions, userId: number, method: "GET" | "PATCH", url: string, payload?: object) {
  return buildApp({ db, devAuth: true }).inject({ method, url, payload, headers: { "x-dev-user-id": String(userId) } });
}

// Asha, the admin, changes member 2 (Manu) with the given body.
function patchManuAsAsha(db: DbWithTransactions, payload: object) {
  return requestAs(db, devUsers.asha.id, "PATCH", "/api/members/2", payload);
}

describe("GET /api/members", () => {
  // Any linked member may list the team; members removed from the team are left out.
  it("lists the active members for a member", async () => {
    const response = await requestAs(createFakeTeamDb().db, devUsers.mira.id, "GET", "/api/members");
    expect(response.statusCode).toBe(200);
    expect(response.json().map((member: { id: number }) => member.id)).toEqual([1, 2, 3]);
    expect(response.json()[0]).toEqual({
      id: 1,
      name: "Asha",
      fullName: "Asha Full",
      email: "asha@example.com",
      role: "admin",
      color: "#3f6b00",
      active: true,
      mgr: false,
      order: 1,
      userId: 1,
      linkedAt: "2026-12-01T09:00:00.000Z",
      linkedBy: "email",
    });
  });

  // With ?all=true the removed member is listed too, with empty values filled as the artifact shows them.
  it("includes inactive members with ?all=true", async () => {
    const response = await requestAs(createFakeTeamDb().db, devUsers.mira.id, "GET", "/api/members?all=true");
    expect(response.statusCode).toBe(200);
    expect(response.json().map((member: { id: number }) => member.id)).toEqual([1, 2, 3, 4]);
    expect(response.json()[3]).toMatchObject({ name: "Ravi", fullName: "Ravi", color: "#626265", order: 0, active: false });
  });
});

describe("PATCH /api/members/:id as admin", () => {
  // A new email is saved, written to history with who and the old value, and the old login is unlinked.
  it("changes an email, writes history and clears the link", async () => {
    const fake = createFakeTeamDb();
    const response = await patchManuAsAsha(fake.db, { email: "manu.new@example.com" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ id: 2, email: "manu.new@example.com", userId: null, linkedAt: null, linkedBy: null });
    expect(fake.history).toEqual([[2, 1, "email", '"manu@example.com"', '"manu.new@example.com"']]);
    expect(fake.members[1].updated_by).toBe(1);
    expect(fake.statements).toContain("COMMIT");
  });

  // email: null clears the email and the link, and the change is written to history.
  it("clears an email", async () => {
    const fake = createFakeTeamDb();
    const response = await patchManuAsAsha(fake.db, { email: null });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ email: null, userId: null });
    expect(fake.history).toEqual([[2, 1, "email", '"manu@example.com"', "null"]]);
  });

  // An email another member has, typed in other capitals, is refused and nothing is saved.
  it("refuses an email another member has, whatever its case, with 409", async () => {
    const fake = createFakeTeamDb();
    const response = await patchManuAsAsha(fake.db, { email: "MIRA@Example.com" });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ error: "Another team member already has this email." });
    expect(fake.history).toEqual([]);
    expect(fake.statements).toContain("ROLLBACK");
  });

  // Spaces around an email are removed before it is saved.
  it("trims the email", async () => {
    const fake = createFakeTeamDb();
    const response = await patchManuAsAsha(fake.db, { email: "  manu.new@example.com  " });
    expect(response.json().email).toBe("manu.new@example.com");
    expect(fake.history[0][4]).toBe('"manu.new@example.com"');
  });

  // Remove from team, then Reactivate: each sets active and is written to history.
  it("removes a member from the team and reactivates them", async () => {
    const fake = createFakeTeamDb();
    const removed = await patchManuAsAsha(fake.db, { active: false });
    expect(removed.statusCode).toBe(200);
    expect(removed.json()).toMatchObject({ active: false, userId: 2 });
    const reactivated = await patchManuAsAsha(fake.db, { active: true });
    expect(reactivated.json().active).toBe(true);
    expect(fake.history).toEqual([
      [2, 1, "active", "true", "false"],
      [2, 1, "active", "false", "true"],
    ]);
  });

  // An admin may not remove themselves, so the team cannot lock itself out.
  it("refuses an admin removing themselves", async () => {
    const fake = createFakeTeamDb();
    const response = await requestAs(fake.db, devUsers.asha.id, "PATCH", "/api/members/1", { active: false });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: "You cannot remove yourself from the team. Ask another admin." });
    expect(fake.members[0].active).toBe(true);
  });

  // Fields other than email and active are not built yet, so they are refused.
  it("refuses an unknown field with 400", async () => {
    const fake = createFakeTeamDb();
    const response = await patchManuAsAsha(fake.db, { name: "Manoj" });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'Unrecognized key: "name"' });
    expect(fake.history).toEqual([]);
  });

  // A member id that does not exist answers 404.
  it("answers 404 for a member that does not exist", async () => {
    const response = await requestAs(createFakeTeamDb().db, devUsers.asha.id, "PATCH", "/api/members/99", { active: true });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: "Team member not found." });
  });
});

describe("PATCH /api/members/:id as someone else", () => {
  // Only admins change team members; ops and members get the artifact's message and nothing changes.
  it.each([
    ["ops", devUsers.manu.id],
    ["member", devUsers.mira.id],
  ])("refuses %s with 403", async (_role, userId) => {
    const fake = createFakeTeamDb();
    const response = await requestAs(fake.db, userId, "PATCH", "/api/members/4", { active: true });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Amit can change team members." });
    expect(fake.members[3].active).toBe(false);
  });

  // A member the admin removed is refused at once on their next request, even though still linked.
  it("refuses a removed member on GET /api/settings", async () => {
    const fake = createFakeTeamDb();
    await requestAs(fake.db, devUsers.asha.id, "PATCH", "/api/members/3", { active: false });
    const response = await requestAs(fake.db, devUsers.mira.id, "GET", "/api/settings");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });
});
