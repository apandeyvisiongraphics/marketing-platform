import { describe, expect, it } from "vitest";
import { buildApp } from "../src/app";
import type { Db } from "../src/db";

// One fake user the fake database knows about.
const asha = { id: 1, name: "Asha Admin", email: "asha@example.com", role: "admin" };

// A fake database: it answers "find user" for id 1 and "list users" with one row.
const fakeDb: Db = {
  query: async (sql, values) => {
    if (sql.includes("WHERE id")) return { rows: values?.[0] === 1 ? [asha] : [] };
    return { rows: [asha] };
  },
};

describe("server", () => {
  // The health route must answer without any login.
  it("answers the health check", async () => {
    const response = await buildApp({ db: fakeDb, devAuth: true }).inject("/api/health");
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
  });

  // A protected route must refuse a caller who did not say who they are.
  it("refuses /api/me without a user header", async () => {
    const response = await buildApp({ db: fakeDb, devAuth: true }).inject("/api/me");
    expect(response.statusCode).toBe(401);
  });

  // A protected route must refuse a caller whose id is not in the database.
  it("refuses /api/me for an unknown user", async () => {
    const response = await buildApp({ db: fakeDb, devAuth: true }).inject({
      url: "/api/me",
      headers: { "x-dev-user-id": "99" },
    });
    expect(response.statusCode).toBe(401);
  });

  // A known user id must get that user back.
  it("returns the signed-in user", async () => {
    const response = await buildApp({ db: fakeDb, devAuth: true }).inject({
      url: "/api/me",
      headers: { "x-dev-user-id": "1" },
    });
    expect(response.json()).toEqual(asha);
  });

  // With dev login off, the dev header must not work and the dev user list must not exist.
  it("ignores dev login when it is switched off", async () => {
    const app = buildApp({ db: fakeDb, devAuth: false });
    const me = await app.inject({ url: "/api/me", headers: { "x-dev-user-id": "1" } });
    const users = await app.inject("/api/dev/users");
    expect(me.statusCode).toBe(401);
    expect(users.statusCode).toBe(404);
  });
});
