import Fastify from "fastify";
import type { Db } from "./db";
import { requireSignedIn, requireUser } from "./auth";
import { resolveMe } from "./me";
import { readSettings } from "./settings";
import { listUsers } from "./users";

// Builds the web server with all its routes. It does not start listening,
// so tests can call it directly and the real start-up lives in index.ts.
export function buildApp(options: { db: Db; devAuth: boolean }) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });

  // Health check: answers "ok" so we know the server is up.
  app.get("/api/health", async () => ({ status: "ok" }));

  // Dev login screen data: only exists while dev login is switched on.
  if (options.devAuth) {
    app.get("/api/dev/users", async () => listUsers(options.db));
  }

  // Returns who is signed in, their team status and what they may do.
  // It answers unlinked and inactive accounts too, so the web app can tell them why.
  app.get(
    "/api/me",
    { preHandler: requireSignedIn(options.db, options.devAuth) },
    async (request) => resolveMe(options.db, request.user!),
  );

  // Returns every setting: lists, templates, quarters, check-in, reminders, permissions and job times.
  app.get(
    "/api/settings",
    { preHandler: requireUser(options.db, options.devAuth) },
    async () => readSettings(options.db),
  );

  return app;
}
