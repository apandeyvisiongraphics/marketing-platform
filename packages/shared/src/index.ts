// This file is the contract between the server and the web app.
// Every request and response shape lives here, so both sides always agree.
import { z } from "zod";

// The roles a person can have. The server uses them to decide what a person may do.
export const RoleSchema = z.enum(["admin", "manager", "member"]);
export type Role = z.infer<typeof RoleSchema>;

// A person who uses the platform, exactly as the API returns them.
export const UserSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
  role: RoleSchema,
});
export type User = z.infer<typeof UserSchema>;
