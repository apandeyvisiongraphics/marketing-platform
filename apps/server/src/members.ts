import { MemberSchema, type Member, type MemberUpdate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";

// The team_members columns that make up a Member.
const memberColumns =
  "id, name, full_name, email, role, color, active, is_manager, sort_order, user_id, linked_at, linked_by";

// Lists the team in the artifact's order: by order, then by name (legacy `members()`).
// Members removed from the team are left out unless includeInactive is true.
export async function listMembers(db: Db, includeInactive: boolean): Promise<Member[]> {
  const result = await db.query(
    `SELECT ${memberColumns} FROM team_members WHERE active OR $1 ORDER BY COALESCE(sort_order, 0), name, id`,
    [includeInactive],
  );
  return result.rows.map(toMember);
}

// Changes a member's email and active flag in one transaction, writing each real change to history.
// Returns null when no member has this id.
export async function updateMember(
  db: DbWithTransactions,
  id: number,
  changes: MemberUpdate,
  changedBy: number,
): Promise<Member | null> {
  return runInTransaction(db, async (transaction) => {
    const before = await lockMemberById(transaction, id);
    if (!before) return null;
    if (changes.email !== undefined && changes.email !== before.email) {
      await changeEmail(transaction, before, changes.email, changedBy);
    }
    if (changes.active !== undefined && changes.active !== before.active) {
      await changeActive(transaction, before, changes.active, changedBy);
    }
    return lockMemberById(transaction, id);
  });
}

// Reads one member and locks its row until the transaction ends, so two admins cannot change it at once.
async function lockMemberById(db: Db, id: number): Promise<Member | null> {
  const result = await db.query(`SELECT ${memberColumns} FROM team_members WHERE id = $1 FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toMember(result.rows[0]) : null;
}

// Sets or clears the email and unlinks the login, so the old account no longer reaches this member
// and the account with the new email links at its next sign-in (spec Q52).
async function changeEmail(db: Db, member: Member, email: string | null, changedBy: number) {
  await db.query(
    "UPDATE team_members SET email = $2, user_id = NULL, linked_at = NULL, linked_by = NULL, updated_at = now(), updated_by = $3 WHERE id = $1",
    [member.id, email, changedBy],
  );
  await writeMemberHistory(db, member.id, changedBy, "email", member.email, email);
}

// Removes the member from the team (false) or reactivates them (true), as the artifact's `ACT.mactive` does.
async function changeActive(db: Db, member: Member, active: boolean, changedBy: number) {
  await db.query("UPDATE team_members SET active = $2, updated_at = now(), updated_by = $3 WHERE id = $1", [
    member.id,
    active,
    changedBy,
  ]);
  await writeMemberHistory(db, member.id, changedBy, "active", member.active, active);
}

// Records one changed field of a member in record_history: who, old value and new value.
async function writeMemberHistory(
  db: Db,
  memberId: number,
  changedBy: number,
  field: "email" | "active",
  oldValue: string | boolean | null,
  newValue: string | boolean | null,
) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action, field, old_value, new_value)
     VALUES ('members', $1, now(), $2, 'updated', $3, $4, $5)`,
    [memberId, changedBy, field, JSON.stringify(oldValue), JSON.stringify(newValue)],
  );
}

// Turns a team_members row into the Member contract. Empty values fall back as the artifact shows them:
// full name to the first name (`fullName || name`), colour to its grey '#626265', order to 0.
function toMember(row: Record<string, unknown>): Member {
  return MemberSchema.parse({
    id: row.id,
    name: row.name,
    fullName: row.full_name || row.name,
    email: row.email,
    role: row.role,
    color: row.color || "#626265",
    active: row.active,
    mgr: row.is_manager,
    order: row.sort_order ?? 0,
    userId: row.user_id,
    linkedAt: row.linked_at instanceof Date ? row.linked_at.toISOString() : null,
    linkedBy: row.linked_by,
  });
}
