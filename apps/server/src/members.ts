import { MemberSchema, type Member, type MemberCreate, type MemberUpdate } from "@platform/shared";
import { runInTransaction, type Db, type DbWithTransactions } from "./db";

// The team_members columns that make up a Member.
const memberColumns =
  "id, name, full_name, email, role, color, active, is_manager, sort_order, user_id, linked_at, linked_by";

// The colours a new member gets in turn, by the number of members already on the team (legacy `madd`).
const newMemberColors = ["#3f6b00", "#2f6f9f", "#8f5600", "#7b3fa0", "#b42318", "#0f766e", "#c2185b", "#475569"];

// The member fields a PATCH sets directly, each with its team_members column. Email is changed apart,
// because a new email also unlinks the login.
const columnsByField = {
  name: "name",
  fullName: "full_name",
  role: "role",
  color: "color",
  active: "active",
  mgr: "is_manager",
  order: "sort_order",
} as const;
type DirectField = keyof typeof columnsByField;

// Lists the team in the artifact's order: by order, then by name (legacy `members()`).
// Members removed from the team are left out unless includeInactive is true.
export async function listMembers(db: Db, includeInactive: boolean): Promise<Member[]> {
  const result = await db.query(
    `SELECT ${memberColumns} FROM team_members WHERE active OR $1 ORDER BY COALESCE(sort_order, 0), name, id`,
    [includeInactive],
  );
  return result.rows.map(toMember);
}

// Adds a member to the team (F21, legacy `madd`) with its "created" history line, in one transaction.
// The first name is the first word typed; the full name is the full-name field or the whole typed name.
// The member is active with role member, the next palette colour by team size, and goes last in the order.
export async function createMember(db: DbWithTransactions, body: MemberCreate, createdBy: number): Promise<Member> {
  return runInTransaction(db, async (transaction) => {
    // Two admins adding at once would read the same size and last order and get the same colour and place.
    // This lock lets one add (or member change) at a time through until the transaction ends; reads still run.
    await transaction.query("LOCK TABLE team_members IN SHARE ROW EXCLUSIVE MODE");
    const team = await transaction.query(
      "SELECT count(*)::int AS size, COALESCE(max(sort_order), 0) AS last_order FROM team_members",
    );
    const { size, last_order: lastOrder } = team.rows[0] as { size: number; last_order: number };
    const result = await transaction.query(
      `INSERT INTO team_members (name, full_name, email, role, color, active, sort_order, created_by, updated_by)
       VALUES ($1, $2, $3, 'member', $4, true, $5, $6, $6)
       RETURNING ${memberColumns}`,
      [
        body.name.split(/\s+/)[0],
        body.fullName || body.name,
        body.email ?? null,
        newMemberColors[size % newMemberColors.length],
        lastOrder + 1,
        createdBy,
      ],
    );
    const member = toMember(result.rows[0]);
    await writeMemberCreatedHistory(transaction, member.id, createdBy);
    return member;
  });
}

// Changes the sent fields of a member in one transaction, writing each real change to history.
// Answers "not found" when no member has this id, and "last admin" when the change would leave
// the team without an admin who can sign in.
export async function updateMember(
  db: DbWithTransactions,
  id: number,
  changes: MemberUpdate,
  changedBy: number,
): Promise<Member | "not found" | "last admin"> {
  return runInTransaction(db, async (transaction) => {
    if ((await countUsableAdminsAfterChange(transaction, id, changes)) === 0) return "last admin";
    const before = await lockMemberById(transaction, id);
    if (!before) return "not found";
    if (changes.email !== undefined && changes.email !== before.email) {
      await changeEmail(transaction, before, changes.email, changedBy);
    }
    for (const field of Object.keys(columnsByField) as DirectField[]) {
      const value = changes[field];
      if (value !== undefined && value !== before[field]) {
        await changeField(transaction, before, field, value, changedBy);
      }
    }
    return (await lockMemberById(transaction, id)) ?? "not found";
  });
}

// Counts the admins who could still sign in (active, with an email) once the change is made to the member.
// It locks those admins' rows first, so two admins cannot remove each other at the same moment.
async function countUsableAdminsAfterChange(db: Db, memberId: number, changes: MemberUpdate): Promise<number> {
  const result = await db.query(
    "SELECT id FROM team_members WHERE role = 'admin' AND active AND email IS NOT NULL ORDER BY id FOR UPDATE",
  );
  const changeRemovesAdmin =
    changes.active === false || changes.email === null || (changes.role !== undefined && changes.role !== "admin");
  return result.rows.filter((row) => !(row.id === memberId && changeRemovesAdmin)).length;
}

// Reads one member and locks its row until the transaction ends, so two admins cannot change it at once.
async function lockMemberById(db: Db, id: number): Promise<Member | null> {
  const result = await db.query(`SELECT ${memberColumns} FROM team_members WHERE id = $1 FOR UPDATE`, [id]);
  return result.rows.length > 0 ? toMember(result.rows[0]) : null;
}

// Sets or clears the email and writes the change to history. Emails are compared without regard to
// capital letters, so a change of capitals only keeps the login; any other change unlinks it (spec Q52).
async function changeEmail(db: Db, member: Member, email: string | null, changedBy: number) {
  await db.query("UPDATE team_members SET email = $2, updated_at = now(), updated_by = $3 WHERE id = $1", [
    member.id,
    email,
    changedBy,
  ]);
  await writeMemberHistory(db, member.id, changedBy, "email", member.email, email);
  if (email?.toLowerCase() !== member.email?.toLowerCase()) {
    await unlinkLogin(db, member.id);
  }
}

// Clears a member's login link, so the old account no longer reaches this member
// and the account with the new email links at its next sign-in.
async function unlinkLogin(db: Db, memberId: number) {
  await db.query("UPDATE team_members SET user_id = NULL, linked_at = NULL, linked_by = NULL WHERE id = $1", [memberId]);
}

// Sets one field of a member and writes the change to history. `active` false is Remove from team and true is
// Reactivate, as the artifact's `ACT.mactive`; members are never deleted.
async function changeField(
  db: Db,
  member: Member,
  field: DirectField,
  value: string | number | boolean | null,
  changedBy: number,
) {
  await db.query(
    `UPDATE team_members SET ${columnsByField[field]} = $2, updated_at = now(), updated_by = $3 WHERE id = $1`,
    [member.id, value, changedBy],
  );
  await writeMemberHistory(db, member.id, changedBy, field, member[field], value);
}

// Records that a member was added to the team in record_history, with who added them.
async function writeMemberCreatedHistory(db: Db, memberId: number, createdBy: number) {
  await db.query(
    `INSERT INTO record_history (record_type, record_id, at, "by", action) VALUES ('members', $1, now(), $2, 'created')`,
    [memberId, createdBy],
  );
}

// Records one changed field of a member in record_history: who, old value and new value.
async function writeMemberHistory(
  db: Db,
  memberId: number,
  changedBy: number,
  field: DirectField | "email",
  oldValue: string | number | boolean | null,
  newValue: string | number | boolean | null,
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
