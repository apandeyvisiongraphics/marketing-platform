import type { HistoryEntry } from "@platform/shared";
import type { Db } from "./db";

// The artifact's labels for status, priority and cadence values (legacy STATUS, PRIORITY, CADENCE).
const valueLabels: Record<string, Record<string, string>> = {
  status: {
    todo: "Assigned",
    doing: "In progress",
    waiting: "Waiting / blocked",
    review: "Submitted for review",
    revise: "Revision required",
    done: "Approved & closed",
    dropped: "Dropped",
  },
  priority: { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" },
  cadence: { daily: "Daily", weekly: "Weekly", monthly: "Monthly", quarterly: "Quarterly" },
};

// The label of each item field in history text, as the artifact's drawer names it (legacy FLBL).
const fieldLabels: Record<string, string> = {
  title: "Title",
  owner: "Owner",
  helpers: "Helpers",
  priority: "Priority",
  type: "Work type",
  brand: "Brand",
  goalId: "Goal",
  initId: "Initiative",
  cadence: "Cadence",
  when: "When",
  active: "Active",
  start: "Start",
  due: "Due",
  estHours: "Estimate (hours)",
  desc: "Details",
  deliverables: "Deliverables",
  actType: "Activity type",
  qty: "Quantity",
  status: "Status",
};

// The settings list that names the codes of each list-coded field.
const listOfField: Record<string, string> = { type: "workTypes", brand: "brands", actType: "activityTypes" };

// The names history text needs: team members by id, and list values by "list:code".
type Names = { members: Map<number, string>; listValues: Map<string, string> };

// Reads an item's history, newest first, with the display text for each line.
export async function readItemHistory(db: Db, itemId: number): Promise<HistoryEntry[]> {
  const result = await db.query(
    `SELECT id, at, "by", action, field, old_value, new_value, legacy_text FROM record_history
     WHERE record_type = 'items' AND record_id = $1 ORDER BY at DESC, id DESC`,
    [itemId],
  );
  const names = await readNames(db);
  return result.rows.map((row) => ({
    id: Number(row.id),
    at: (row.at as Date).toISOString(),
    by: row.by === null ? null : Number(row.by),
    action: row.action === null ? null : String(row.action),
    field: row.field === null ? null : String(row.field),
    old: row.old_value,
    new: row.new_value,
    t: describeHistoryRow(row, names),
  }));
}

// Reads every team member's name and every list value's name, to turn ids and codes into words.
async function readNames(db: Db): Promise<Names> {
  const members = await db.query("SELECT id, name FROM team_members");
  const listValues = await db.query("SELECT list, code, name FROM list_values");
  return {
    members: new Map(members.rows.map((row) => [Number(row.id), String(row.name)])),
    listValues: new Map(listValues.rows.map((row) => [`${row.list}:${row.code}`, String(row.name)])),
  };
}

// Makes the display text of one history line, for example "Owner: Asha → Mira".
// Imported lines keep the artifact's text; details and deliverables only say they were edited, as in the artifact.
function describeHistoryRow(row: Record<string, unknown>, names: Names): string {
  if (row.legacy_text !== null) return String(row.legacy_text);
  if (row.action === "created") return "Created";
  const field = String(row.field);
  const label = fieldLabels[field] ?? field;
  if (field === "desc" || field === "deliverables") return `${label} edited`;
  return `${label}: ${formatValue(field, row.old_value, names)} → ${formatValue(field, row.new_value, names)}`;
}

// Names a goal in history text. There is no goals table until slice 6, so a real goal shows its id.
function describeGoal(value: unknown): string {
  if (value === "_adhoc") return "Ad hoc / business as usual";
  return value === null ? "No goal" : `Goal ${value}`;
}

// Turns one stored value into words: names for people and list codes, labels for fixed values.
function formatValue(field: string, value: unknown, names: Names): string {
  // Names one team member by id; a member no longer in the table shows as "Someone".
  const memberName = (id: unknown) => names.members.get(Number(id)) ?? "Someone";
  if (field === "owner") return value === null ? "No owner" : memberName(value);
  if (field === "helpers") return (value as number[]).map(memberName).join(", ") || "None";
  if (field === "goalId") return describeGoal(value);
  if (value === null) return "—";
  if (field === "active") return value ? "Active" : "Paused";
  if (field in listOfField) return names.listValues.get(`${listOfField[field]}:${value}`) ?? String(value);
  return valueLabels[field]?.[String(value)] ?? String(value);
}
