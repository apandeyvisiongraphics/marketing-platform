import type { FastifyReply, FastifyRequest } from "fastify";
import type { User } from "@platform/shared";
import type { Db } from "./db";
import { findUserById } from "./users";

// Lets routes read `request.user` after the login check has run.
declare module "fastify" {
  interface FastifyRequest {
    user?: User;
  }
}

// Builds the login check that protected routes run first.
// Local dev login: the caller names themselves in the x-dev-user-id header.
// When dev login is off, every request is refused until real Microsoft Entra login is added.
export function requireUser(db: Db, devAuth: boolean) {
  // Identifies the caller, or answers 401 and stops the request.
  return async function checkUser(request: FastifyRequest, reply: FastifyReply) {
    const id = Number(request.headers["x-dev-user-id"]);
    const user = devAuth && Number.isInteger(id) ? await findUserById(db, id) : null;
    if (!user) {
      return reply.code(401).send({ error: "Not signed in" });
    }
    request.user = user;
  };
}

// Stops the server from starting with dev login on in production,
// because dev login lets anyone sign in as anyone just by sending a header.
export function refuseDevLoginInProduction(environment: Record<string, string | undefined>) {
  if (environment.NODE_ENV === "production" && environment.DEV_AUTH === "true") {
    throw new Error("DEV_AUTH=true is not allowed when NODE_ENV=production. Set DEV_AUTH=false and start again.");
  }
}
