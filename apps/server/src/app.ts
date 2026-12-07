import Fastify from "fastify";
import { MemberListQuerySchema, MemberUpdateSchema } from "@platform/shared";
import type { DbWithTransactions } from "./db";
import { requireAdmin, requireSignedIn, requireUser } from "./auth";
import { resolveMe } from "./me";
import { listMembers, updateMember } from "./members";
import { readSettings } from "./settings";
import { listUsers } from "./users";

// Builds the web server with all its routes. It does not start listening,
// so tests can call it directly and the real start-up lives in index.ts.
export function buildApp(options: { db: DbWithTransactions; devAuth: boolean }) {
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

  // Lists the team for any linked member. `?all=true` also lists members removed from the team.
  app.get("/api/members", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = MemberListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listMembers(options.db, query.data.all === "true");
  });

  // Admin only: changes or clears a member's email, or removes them from the team or reactivates them.
  // An admin may not remove themselves or change their own email, and no change may leave the team
  // without an active admin who has an email, so the team cannot lock itself out.
  app.patch<{ Params: { id: string } }>(
    "/api/members/:id",
    { preHandler: requireAdmin(options.db, options.devAuth, "Only Amit can change team members.") },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The member id must be a whole number." });
      }
      const changes = MemberUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      const me = request.me!;
      if (changes.data.active === false && id === me.memberId) {
        return reply.code(400).send({ error: "You cannot remove yourself from the team. Ask another admin." });
      }
      if (changes.data.email !== undefined && id === me.memberId) {
        return reply.code(400).send({ error: "You cannot change your own email. Ask another admin." });
      }
      try {
        const result = await updateMember(options.db, id, changes.data, me.memberId!);
        if (result === "not found") {
          return reply.code(404).send({ error: "Team member not found." });
        }
        if (result === "last admin") {
          return reply.code(400).send({ error: "The team must keep at least one active admin with an email." });
        }
        return result;
      } catch (error) {
        if (isDuplicateEmailError(error)) {
          return reply.code(409).send({ error: "Another team member already has this email." });
        }
        throw error;
      }
    },
  );

  return app;
}

// Reads a record id from the URL. Returns null unless it is a positive whole number PostgreSQL can store.
function readRecordId(text: string): number | null {
  return /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null;
}

// Turns the problems a Zod schema found into one short message for a 400 answer.
function describeInvalidInput(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

// Tells whether a database error is the unique email index refusing an email another member has
// (compared without regard to capital letters, migration 004).
function isDuplicateEmailError(error: unknown): boolean {
  return error instanceof Object && "constraint" in error && error.constraint === "team_members_email_lower_key";
}
