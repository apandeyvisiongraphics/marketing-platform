import { UserSchema, type User } from "@platform/shared";
import type { Db } from "./db";

// Lists every user ordered by name. The local dev login screen uses this list.
export async function listUsers(db: Db): Promise<User[]> {
  const result = await db.query("SELECT id, name, email, role FROM users ORDER BY name");
  return result.rows.map((row) => UserSchema.parse(row));
}

// Finds one user by id. Returns null when no user has that id.
export async function findUserById(db: Db, id: number): Promise<User | null> {
  const result = await db.query("SELECT id, name, email, role FROM users WHERE id = $1", [id]);
  return result.rows.length > 0 ? UserSchema.parse(result.rows[0]) : null;
}
