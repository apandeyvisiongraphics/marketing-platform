import Fastify from "fastify";
import type { Db } from "./db";
import { requireUser } from "./auth";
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

  // Returns the person who is signed in.
  app.get(
    "/api/me",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request) => request.user,
  );

  return app;
}
