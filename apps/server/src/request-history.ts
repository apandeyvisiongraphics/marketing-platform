import type { HistoryEntry, HistoryFeedEntry, HistoryQuery } from "@platform/shared";
import type { Db } from "./db";
import {
  describeAttachmentAction,
  describeGoal,
  readHistoryFeedRows,
  readNames,
  toHistoryEntry,
  valueLabels,
  type Names,
} from "./item-history";

// The label of each request field in history text, as the artifact's request drawer names it (legacy FLBL).
const fieldLabels: Record<string, string> = {
  title: "Title",
  reqType: "Request type",
  stage: "Stage",
  brand: "Brand",
  priority: "Priority",
  salesperson: "Salesperson",
  requester: "Requested by",
  account: "Customer / account",
  neededBy: "Needed by",
  assignee: "Assigned to",
  goalId: "Goal",
  purpose: "Purpose",
  details: "Details",
  brief: "Creative brief",
  deliverableUrl: "Deliverable link",
  completedOn: "Completed on",
  convertedTo: "Converted to",
};

// The artifact's labels of the request stages (legacy RSTAGE).
const stageLabels: Record<string, string> = {
  new: "New",
  review: "Reviewing",
  accepted: "Accepted",
  hold: "On hold",
  converted: "In work",
  done: "Delivered",
  declined: "Declined",
};

// The settings list that names the codes of each list-coded request field.
const listOfField: Record<string, string> = { reqType: "requestTypes", brand: "brands", salesperson: "salespeople" };

// Reads a request's history, newest first, with the display text for each line.
export async function readRequestHistory(db: Db, requestId: number): Promise<HistoryEntry[]> {
  const result = await db.query(
    `SELECT id, at, "by", action, field, old_value, new_value, legacy_text FROM record_history
     WHERE record_type = 'requests' AND record_id = $1 ORDER BY at DESC, id DESC`,
    [requestId],
  );
  const names = await readNames(db);
  return result.rows.map((row) => toHistoryEntry(row, describeRequestHistoryRow(row, names)));
}

// Reads the history of requests that are not deleted written since a moment, newest first, optionally only the lines
// one member wrote (GET /api/history?type=requests). Home "Recent activity" shows them with the items' and goals' (F22).
export async function readRequestHistoryFeed(db: Db, query: HistoryQuery): Promise<HistoryFeedEntry[]> {
  const rows = await readHistoryFeedRows(db, "requests", query);
  const names = await readNames(db);
  return rows.map((row) => ({
    ...toHistoryEntry(row, describeRequestHistoryRow(row, names)),
    ref: { type: "requests" as const, id: Number(row.record_id) },
  }));
}

// Makes the display text of one request history line, for example "Stage: New → Reviewing".
// Imported lines keep the artifact's text; long texts only say they were edited, as in the artifact.
function describeRequestHistoryRow(row: Record<string, unknown>, names: Names): string {
  if (row.legacy_text !== null) return String(row.legacy_text);
  if (row.action === "created") return "Request added";
  if (row.action === "deleted") return "Moved to trash";
  if (row.action === "restored") return "Restored from trash";
  if (row.action === "converted") return "Converted to work";
  if (row.action === "delivered") return "Delivered: the linked work was approved";
  const attachmentText = describeAttachmentAction(String(row.action), row.new_value);
  if (attachmentText !== null) return attachmentText;
  const field = String(row.field);
  if (field === "demo") return row.new_value ? "Marked as DEMO / placeholder" : "DEMO label removed";
  const label = fieldLabels[field] ?? field;
  if (field === "purpose" || field === "details" || field === "brief") return `${label} edited`;
  if (field === "completedOn") return `${label}: ${row.new_value ?? "cleared"}`;
  return `${label}: ${formatValue(field, row.old_value, names)} → ${formatValue(field, row.new_value, names)}`;
}

// Turns one stored request value into words: names for people and list codes, labels for fixed values.
function formatValue(field: string, value: unknown, names: Names): string {
  if (field === "assignee") return value === null ? "Not assigned" : (names.members.get(Number(value)) ?? "Someone");
  if (field === "goalId") return describeGoal(value, names);
  if (value === null) return "—";
  if (field === "stage") return stageLabels[String(value)] ?? String(value);
  if (field === "priority") return valueLabels.priority[String(value)] ?? String(value);
  if (field in listOfField) return names.listValues.get(`${listOfField[field]}:${value}`) ?? String(value);
  return String(value);
}
