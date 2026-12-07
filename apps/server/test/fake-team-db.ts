import type { Db, DbWithTransactions } from "../src/db";
import { defaultAppSettings } from "../src/defaults";

// The dev login users, as the dev seed makes them: Asha is admin, Manu ops, Mira member.
export const devUsers = {
  asha: { id: 1, name: "Asha Admin", email: "asha@example.com" },
  manu: { id: 2, name: "Manu Manager", email: "manu@example.com" },
  mira: { id: 3, name: "Mira Member", email: "mira@example.com" },
};

// When the three dev users were linked to their team members.
const linkedAt = new Date("2026-12-01T09:00:00.000Z");

// Builds a fake database that keeps a small team in memory and changes it as the SQL asks.
// Members 1–3 belong to the dev users; member 4, Ravi, was removed from the team and has no
// full name, colour or order; member 5, Bea, is a second admin with no login yet.
// It records every statement and every record_history row written. A test can set
// hooks.onBegin to change the team just as a transaction starts, like another admin at the same moment.
export function createFakeTeamDb() {
  const members: Record<string, unknown>[] = [
    linkedMemberRow(1, "Asha", devUsers.asha.email, "admin"),
    linkedMemberRow(2, "Manu", devUsers.manu.email, "ops"),
    linkedMemberRow(3, "Mira", devUsers.mira.email, "member"),
    {
      id: 4, name: "Ravi", full_name: null, email: "ravi@example.com", role: "member", color: null, active: false,
      is_manager: false, sort_order: null, user_id: null, linked_at: null, linked_by: null, updated_by: null,
    },
    { ...linkedMemberRow(5, "Bea", "bea@example.com", "admin"), user_id: null, linked_at: null, linked_by: null },
  ];
  const hooks = { onBegin: () => {} };
  const history: unknown[][] = [];
  const statements: string[] = [];

  // Answers one SQL statement from the in-memory team, the dev users and the default permissions.
  const query: Db["query"] = async (sql, values = []) => {
    statements.push(sql);
    if (sql === "BEGIN") hooks.onBegin();
    const member = members.find((row) => row.id === values[0]);
    if (sql.includes("FROM users WHERE id")) {
      return { rows: Object.values(devUsers).filter((user) => user.id === values[0]) };
    }
    if (sql.includes("WHERE lower(email) = lower(btrim($1))")) {
      const email = String(values[0]).trim().toLowerCase();
      return { rows: members.filter((row) => String(row.email).toLowerCase() === email) };
    }
    if (sql.includes("WHERE key = 'perms'")) return { rows: [{ value: defaultAppSettings.perms }] };
    if (sql.includes("WHERE role = 'admin' AND active AND email IS NOT NULL")) {
      return { rows: members.filter((row) => row.role === "admin" && row.active && row.email !== null) };
    }
    if (sql.includes("WHERE active OR $1")) return { rows: members.filter((row) => row.active || values[0]) };
    if (sql.includes("WHERE id = $1 FOR UPDATE")) return { rows: member ? [{ ...member }] : [] };
    if (sql.includes("SET user_id = $2")) Object.assign(member!, { user_id: values[1], linked_at: new Date(), linked_by: "email" });
    if (sql.includes("SET email = $2")) setEmail(member!, values[1] as string | null, values[2]);
    if (sql.includes("SET user_id = NULL")) Object.assign(member!, { user_id: null, linked_at: null, linked_by: null });
    if (sql.includes("SET active = $2")) Object.assign(member!, { active: values[1], updated_by: values[2] });
    if (sql.includes("INSERT INTO record_history")) history.push(values);
    return { rows: [] };
  };

  // Sets a member's email, refusing an email another member has (any case)
  // the way the unique index on lower(email) does.
  function setEmail(member: Record<string, unknown>, email: string | null, changedBy: unknown) {
    const taken = members.some(
      (row) => row !== member && email !== null && String(row.email).toLowerCase() === email.toLowerCase(),
    );
    if (taken) {
      throw Object.assign(new Error("duplicate key value"), { constraint: "team_members_email_lower_key" });
    }
    Object.assign(member, { email, updated_by: changedBy });
  }

  const db: DbWithTransactions = { query, connect: async () => ({ query, release: () => {} }) };
  return { db, members, history, statements, hooks };
}

// A team_members row for an active member who is linked by email to the dev user with the same id.
function linkedMemberRow(id: number, name: string, email: string, role: string) {
  return {
    id, name, full_name: `${name} Full`, email, role, color: "#3f6b00", active: true,
    is_manager: false, sort_order: id, user_id: id, linked_at: linkedAt, linked_by: "email", updated_by: null,
  };
}
