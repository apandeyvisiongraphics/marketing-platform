import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { refuseDevLoginInProduction, requirePermission } from "../src/auth";
import { createFakeTeamDb, devUsers } from "./fake-team-db";

describe("refuseDevLoginInProduction", () => {
  // Dev login in production would let anyone sign in as anyone, so start-up must stop.
  it("refuses dev login when NODE_ENV is production", () => {
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "production", DEV_AUTH: "true" })).toThrow(
      "DEV_AUTH=true is not allowed when NODE_ENV=production",
    );
  });

  // Production without dev login, and dev login outside production, must both start.
  it("allows production without dev login and dev login outside production", () => {
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "production", DEV_AUTH: "false" })).not.toThrow();
    expect(() => refuseDevLoginInProduction({ NODE_ENV: "development", DEV_AUTH: "true" })).not.toThrow();
  });
});

describe("requirePermission", () => {
  // A small app with one route that needs the "approve" permission, refused with the artifact's toast.
  function buildApproveApp() {
    const app = Fastify();
    app.get(
      "/close",
      { preHandler: requirePermission(createFakeTeamDb().db, true, "approve", "Only Priyanka or Amit can close work.") },
      async () => ({ closed: true }),
    );
    return app;
  }

  // Ops has "approve" in the default matrix, so the route runs.
  it("allows a role that has the permission", async () => {
    const response = await buildApproveApp().inject({ url: "/close", headers: { "x-dev-user-id": String(devUsers.manu.id) } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ closed: true });
  });

  // Members do not have "approve" by default, so they get 403 saying who may do it.
  it("refuses a role without the permission, saying who may do it", async () => {
    const response = await buildApproveApp().inject({ url: "/close", headers: { "x-dev-user-id": String(devUsers.mira.id) } });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: "Only Priyanka or Amit can close work." });
  });

  // Nobody signed in still gets 401 before any permission is looked at.
  it("refuses a caller who is not signed in with 401", async () => {
    const response = await buildApproveApp().inject("/close");
    expect(response.statusCode).toBe(401);
  });
});
