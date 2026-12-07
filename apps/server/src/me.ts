import { PermissionSchema, RoleSchema, SettingsSchema, type Me, type Role, type User } from "@platform/shared";
import type { Db } from "./db";

// Every permission set to false: what an unlinked or inactive account gets.
const noPermissions = Object.fromEntries(PermissionSchema.options.map((permission) => [permission, false])) as Me["can"];

// Works out who the signed-in user is on the team and what they may do (spec sections 5 and 6).
// The first time a team member's email matches, the member is linked to this login.
export async function resolveMe(db: Db, user: User): Promise<Me> {
  const member = await findTeamMemberByEmail(db, user.email);
  if (!member) {
    return { user, status: "unlinked", memberId: null, role: null, mgr: false, can: noPermissions };
  }
  if (member.userId === null) {
    await linkTeamMemberToUser(db, member.id, user.id);
  }
  if (!member.active) {
    return { user, status: "inactive", memberId: member.id, role: null, mgr: false, can: noPermissions };
  }
  const can = await readPermissionsForRole(db, member.role);
  return { user, status: "linked", memberId: member.id, role: member.role, mgr: member.isManager, can };
}

// Finds the team member whose email matches, trimmed and without regard to capital letters.
async function findTeamMemberByEmail(db: Db, email: string) {
  const result = await db.query(
    "SELECT id, role, is_manager, active, user_id FROM team_members WHERE lower(email) = lower(btrim($1))",
    [email],
  );
  if (result.rows.length === 0) return null;
  const row = result.rows[0];
  return {
    id: Number(row.id),
    role: RoleSchema.parse(row.role),
    isManager: row.is_manager === true,
    active: row.active === true,
    userId: row.user_id === null ? null : Number(row.user_id),
  };
}

// Ties a team member to a login, recording that the link was made by email (spec Q50).
async function linkTeamMemberToUser(db: Db, memberId: number, userId: number) {
  await db.query(
    "UPDATE team_members SET user_id = $2, linked_at = now(), linked_by = 'email', updated_at = now() WHERE id = $1",
    [memberId, userId],
  );
}

// Reads what a role may do from the permission matrix in app_settings. Admin may do everything.
async function readPermissionsForRole(db: Db, role: Role): Promise<Me["can"]> {
  const result = await db.query("SELECT value FROM app_settings WHERE key = 'perms'");
  const matrix = SettingsSchema.shape.perms.parse(result.rows[0]?.value);
  const entries = PermissionSchema.options.map((permission) => [
    permission,
    role === "admin" || matrix[permission][role] === 1,
  ]);
  return Object.fromEntries(entries) as Me["can"];
}
