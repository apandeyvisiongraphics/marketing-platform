import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import { createTestStorage } from "./test-storage";
import type { Db, DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";

// The file storage of the app under test: a new empty temporary folder. These tests upload no files.
const { storage: testStorage } = createTestStorage();

// One fake user the fake database knows about.
const asha = { id: 1, name: "Asha Admin", email: "asha@example.com" };

// The team member row the fake database finds for Asha's email, in each account state.
const memberRows = {
  linkedOps: { id: 7, role: "ops", is_manager: false, active: true, user_id: null },
  unlinked: null,
  inactive: { id: 7, role: "ops", is_manager: false, active: false, user_id: 1 },
};

// What ops may do with the default permission matrix (spec section 6): everything.
const opsCan = {
  approve: true,
  reassign: true,
  dates: true,
  editOthers: true,
  goals: true,
  pipeline: true,
  numbers: true,
  delete: true,
  exec: true,
};

// Every permission false: what unlinked and inactive accounts get.
const noCan = {
  approve: false,
  reassign: false,
  dates: false,
  editOthers: false,
  goals: false,
  pipeline: false,
  numbers: false,
  delete: false,
  exec: false,
};

// A fake database: it knows user 1, answers the team member lookup with the given row,
// holds the default settings and one brand, and records every SQL statement it runs.
// A transaction runs on the same fake.
function createFakeDb(memberRow: Record<string, unknown> | null) {
  const statements: string[] = [];
  // Records the statement and answers it with the fake rows that match its SQL.
  const query: Db["query"] = async (sql, values) => {
    statements.push(sql);
    if (sql.includes("FROM users WHERE id")) return { rows: values?.[0] === 1 ? [asha] : [] };
    if (sql.includes("FROM users")) return { rows: [asha] };
    if (sql.includes("FROM team_members")) return { rows: memberRow ? [memberRow] : [] };
    if (sql.includes("WHERE key = 'perms'")) return { rows: [{ value: defaultAppSettings.perms }] };
    if (sql.includes("FROM app_settings")) {
      return { rows: Object.entries(defaultAppSettings).map(([key, value]) => ({ key, value })) };
    }
    if (sql.includes("FROM list_values")) {
      return {
        rows: [{ list: "brands", code: "vg", name: "Vision Graphics", color: "#8ac202", domain: null, area: null, hidden: false }],
      };
    }
    return { rows: [] };
  };
  const db: DbWithTransactions = { query, connect: async () => ({ query, release: () => {} }) };
  return { db, statements };
}

// Sends one request as user 1 to a fresh app built on the given fake database.
function requestAsAsha(db: DbWithTransactions, url: string) {
  return buildApp({ db, devAuth: true, storage: testStorage }).inject({ url, headers: { "x-dev-user-id": "1" } });
}

describe("server", () => {
  // The health route must answer without any login.
  it("answers the health check", async () => {
    const response = await buildApp({ db: createFakeDb(null).db, devAuth: true, storage: testStorage }).inject("/api/health");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  // A protected route must refuse a caller who did not say who they are.
  it("refuses /api/me without a user header", async () => {
    const response = await buildApp({ db: createFakeDb(null).db, devAuth: true, storage: testStorage }).inject("/api/me");
    expect(response.statusCode).toBe(401);
  });

  // A protected route must refuse a caller whose id is not in the database.
  it("refuses /api/me for an unknown user", async () => {
    const response = await buildApp({ db: createFakeDb(null).db, devAuth: true, storage: testStorage }).inject({
      url: "/api/me",
      headers: { "x-dev-user-id": "99" },
    });
    expect(response.statusCode).toBe(401);
  });

  // With dev login off, the dev header must not work and the dev user list must not exist.
  it("ignores dev login when it is switched off", async () => {
    const app = buildApp({ db: createFakeDb(null).db, devAuth: false, storage: testStorage });
    const me = await app.inject({ url: "/api/me", headers: { "x-dev-user-id": "1" } });
    const users = await app.inject("/api/dev/users");
    expect(me.statusCode).toBe(401);
    expect(users.statusCode).toBe(404);
  });
});

describe("GET /api/me", () => {
  // A linked member gets their role and the permissions of that role from the matrix.
  it("answers a linked account with its role and permissions, and links it by email", async () => {
    const fake = createFakeDb(memberRows.linkedOps);
    const response = await requestAsAsha(fake.db, "/api/me");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user: asha, status: "linked", memberId: 7, role: "ops", mgr: false, can: opsCan });
    expect(fake.statements.some((sql) => sql.includes("linked_by = 'email'"))).toBe(true);
  });

  // A member who is already linked is not linked again.
  it("does not link a member that is already linked", async () => {
    const fake = createFakeDb({ ...memberRows.linkedOps, user_id: 1 });
    await requestAsAsha(fake.db, "/api/me");
    expect(fake.statements.some((sql) => sql.includes("UPDATE team_members"))).toBe(false);
  });

  // With no team member for the email, the account is unlinked and may do nothing.
  it("answers an unlinked account", async () => {
    const response = await requestAsAsha(createFakeDb(memberRows.unlinked).db, "/api/me");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user: asha, status: "unlinked", memberId: null, role: null, mgr: false, can: noCan });
  });

  // A member removed from the team is inactive and may do nothing.
  it("answers an inactive account", async () => {
    const response = await requestAsAsha(createFakeDb(memberRows.inactive).db, "/api/me");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ user: asha, status: "inactive", memberId: 7, role: null, mgr: false, can: noCan });
  });
});

describe("GET /api/settings", () => {
  // A linked member reads the settings.
  it("answers a linked account with the settings", async () => {
    const response = await requestAsAsha(createFakeDb(memberRows.linkedOps).db, "/api/settings");
    expect(response.statusCode).toBe(200);
    expect(response.json().brands).toEqual([{ id: "vg", name: "Vision Graphics", color: "#8ac202", hidden: false }]);
    expect(response.json().jobs).toEqual(defaultAppSettings.jobs);
  });

  // An account with no team member is refused with the spec's message.
  it("refuses an unlinked account", async () => {
    const response = await requestAsAsha(createFakeDb(memberRows.unlinked).db, "/api/settings");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "No team member is linked to this email." });
  });

  // A member removed from the team is refused with the spec's message, even when signed in.
  it("refuses an inactive account", async () => {
    const response = await requestAsAsha(createFakeDb(memberRows.inactive).db, "/api/settings");
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Your access is turned off. Please contact an admin." });
  });

  // Nobody signed in still gets 401, not 403.
  it("refuses a caller who is not signed in", async () => {
    const response = await buildApp({ db: createFakeDb(null).db, devAuth: true, storage: testStorage }).inject("/api/settings");
    expect(response.statusCode).toBe(401);
  });
});
