import type { FastifyReply, FastifyRequest } from "fastify";
import type { ApiError, Me, User } from "@platform/shared";
import type { Db } from "./db";
import { resolveMe } from "./me";
import { findUserById } from "./users";

// Lets routes read `request.user` after the login check has run.
declare module "fastify" {
  interface FastifyRequest {
    user?: User;
  }
}

// The 403 answer for each account state that may not use the app (spec Q50, Q52).
const refusals: Record<Exclude<Me["status"], "linked">, ApiError> = {
  unlinked: { error: "No team member is linked to this email." },
  inactive: { error: "Your access is turned off. Please contact an admin." },
};

// Builds the login check for GET /api/me, which must answer every signed-in caller.
// Local dev login: the caller names themselves in the x-dev-user-id header.
// When dev login is off, every request is refused until real Microsoft Entra login is added.
export function requireSignedIn(db: Db, devAuth: boolean) {
  // Identifies the caller, or answers 401 and stops the request.
  return async function checkSignedIn(request: FastifyRequest, reply: FastifyReply) {
    const id = Number(request.headers["x-dev-user-id"]);
    const user = devAuth && Number.isInteger(id) ? await findUserById(db, id) : null;
    if (!user) {
      return reply.code(401).send({ error: "Not signed in" });
    }
    request.user = user;
  };
}

// Builds the check every other protected route runs first: the caller must be signed in
// and linked to an active team member. It runs on every request, so removing a member
// from the team takes effect at once, even for someone already signed in.
export function requireUser(db: Db, devAuth: boolean) {
  const checkSignedIn = requireSignedIn(db, devAuth);
  // Answers 401 when nobody is signed in, and 403 for an unlinked or inactive account.
  return async function checkUser(request: FastifyRequest, reply: FastifyReply) {
    await checkSignedIn(request, reply);
    if (!request.user) return reply;
    const me = await resolveMe(db, request.user);
    if (me.status !== "linked") {
      return reply.code(403).send(refusals[me.status]);
    }
  };
}

// Stops the server from starting with dev login on in production,
// because dev login lets anyone sign in as anyone just by sending a header.
export function refuseDevLoginInProduction(environment: Record<string, string | undefined>) {
  if (environment.NODE_ENV === "production" && environment.DEV_AUTH === "true") {
    throw new Error("DEV_AUTH=true is not allowed when NODE_ENV=production. Set DEV_AUTH=false and start again.");
  }
}
