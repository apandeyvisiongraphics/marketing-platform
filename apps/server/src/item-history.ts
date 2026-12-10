import type { Health, HistoryEntry, RoutineLogEntry, HistoryFeedEntry, HistoryQuery } from "@platform/shared";
import type { Db } from "./db";

// The artifact's labels for status, priority, cadence and content stage values (legacy STATUS, PRIORITY, CADENCE, CSTAGE).
export const valueLabels: Record<string, Record<string, string>> = {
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
  cstage: {
    planned: "Planned",
    inprogress: "In progress",
    submitted: "Submitted",
    revise: "Revision required",
    approved: "Approved",
    published: "Published",
  },
};

// The artifact's labels of the check-in status lights (legacy CKL).
export const healthLabels: Record<Health, string> = { on: "On track", risk: "At risk", blocked: "Blocked", late: "Late" };

// The artifact's labels of the routine states (legacy RSTATE).
export const routineStateLabels: Record<RoutineLogEntry["s"], string> = { todo: "To do", doing: "In progress", done: "Done", skip: "Skipped" };

// The label of each item field in history text, as the artifact's drawer names it (legacy FLBL),
// and "Archive" for the archive flag, which only an undo line names ("Archive undone").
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
  contentType: "Content type",
  channel: "Channel",
  publishDate: "Publish date",
  cstage: "Content stage",
  publishedUrl: "Published link",
  publishedOn: "Published on",
  actType: "Activity type",
  qty: "Quantity",
  status: "Status",
  blockNote: "Blocker",
  blockWho: "Blocker owner",
  blockDept: "Blocker department",
  blockEta: "Expected fix date",
  archived: "Archive",
  requestId: "Pipeline request",
};

// The settings list that names the codes of each list-coded field.
const listOfField: Record<string, string> = {
  type: "workTypes",
  brand: "brands",
  actType: "activityTypes",
  contentType: "contentTypes",
  channel: "channels",
};

// The names history text needs: team members by id, goal titles by id, and list values by "list:code".
export type Names = { members: Map<number, string>; goals: Map<number, string>; listValues: Map<string, string> };

// Reads an item's history, newest first, with the display text for each line.
export async function readItemHistory(db: Db, itemId: number): Promise<HistoryEntry[]> {
  const result = await db.query(
    `SELECT id, at, "by", action, field, old_value, new_value, legacy_text FROM record_history
     WHERE record_type = 'items' AND record_id = $1 ORDER BY at DESC, id DESC`,
    [itemId],
  );
  const names = await readNames(db);
  return result.rows.map((row) => toHistoryEntry(row, describeHistoryRow(row, names)));
}

// Reads the history of items that are not deleted written since a moment, newest first, optionally only
// the lines one member wrote (GET /api/history). The review queue's "Reviewed in the last 14 days" uses it (Q34).
export async function readItemHistoryFeed(db: Db, query: HistoryQuery): Promise<HistoryFeedEntry[]> {
  const rows = await readHistoryFeedRows(db, "items", query);
  const names = await readNames(db);
  return rows.map((row) => ({
    ...toHistoryEntry(row, describeHistoryRow(row, names)),
    ref: { type: "items" as const, id: Number(row.record_id) },
  }));
}

// The fixed SQL that lists the ids of the records of each history feed type that are not deleted.
const notDeletedIdsOfType = {
  items: "SELECT id FROM items WHERE deleted_at IS NULL",
  goals: "SELECT id FROM goals WHERE deleted_at IS NULL",
  requests: "SELECT id FROM requests WHERE deleted_at IS NULL",
} as const;

// Reads the history rows of one record type written since a moment, newest first, leaving out the lines of deleted
// records, optionally only the lines one member wrote.
export async function readHistoryFeedRows(db: Db, recordType: keyof typeof notDeletedIdsOfType, query: HistoryQuery) {
  const result = await db.query(
    `SELECT id, record_id, at, "by", action, field, old_value, new_value, legacy_text FROM record_history
     WHERE record_type = $3 AND at >= $1 AND ($2::int IS NULL OR "by" = $2)
       AND record_id IN (${notDeletedIdsOfType[recordType]})
     ORDER BY at DESC, id DESC`,
    [query.since, query.memberId ?? null, recordType],
  );
  return result.rows;
}

// Turns one record_history row and its display text into a history line.
export function toHistoryEntry(row: Record<string, unknown>, text: string): HistoryEntry {
  return {
    id: Number(row.id),
    at: (row.at as Date).toISOString(),
    by: row.by === null ? null : Number(row.by),
    action: row.action === null ? null : String(row.action),
    field: row.field === null ? null : String(row.field),
    old: row.old_value,
    new: row.new_value,
    t: text,
  };
}

// Reads every team member's name, every goal's title (deleted goals too, so old lines still read well) and every
// list value's name, to turn ids and codes into words.
export async function readNames(db: Db): Promise<Names> {
  const members = await db.query("SELECT id, name FROM team_members");
  const goals = await db.query("SELECT id, title FROM goals");
  const listValues = await db.query("SELECT list, code, name FROM list_values");
  return {
    members: new Map(members.rows.map((row) => [Number(row.id), String(row.name)])),
    goals: new Map(goals.rows.map((row) => [Number(row.id), String(row.title)])),
    listValues: new Map(listValues.rows.map((row) => [`${row.list}:${row.code}`, String(row.name)])),
  };
}

// Makes the display text of one history line, for example "Owner: Asha → Mira", or "Status undone" for an undo (F48).
// Imported lines keep the artifact's text; details, deliverables and the blocker text only say they were edited,
// as in the artifact.
function describeHistoryRow(row: Record<string, unknown>, names: Names): string {
  if (row.legacy_text !== null) return String(row.legacy_text);
  if (row.action === "created") return "Created";
  if (row.action === "subtask_updated") return describeSubtaskChange(String(row.field), row.old_value, row.new_value, names);
  if (row.action === "milestone_updated") return describeMilestoneChange(String(row.field), row.old_value, row.new_value);
  if (row.action === "updated" && row.field === "dependsOn") return describeDependencyChange(row.old_value, row.new_value);
  if (row.action === "updated" && String(row.field) in menuChangeTexts) return describeMenuChange(String(row.field), row.new_value);
  if (row.action === "undone") return `${fieldLabels[String(row.field)] ?? row.field} undone`;
  if (row.action === "approval_undone") return "Approval undone";
  if (row.action === "checkin") return describeCheckin(row.new_value as CheckinEvent, names);
  if (row.action === "routine_tick") return describeRoutineTick(row.new_value as RoutineTick);
  if (row.action !== "updated") return describeListOrDateAction(String(row.action), String(row.field), row.new_value);
  const field = String(row.field);
  const label = fieldLabels[field] ?? field;
  if (field === "desc" || field === "deliverables" || field === "blockNote") return `${label} edited`;
  return `${label}: ${formatValue(field, row.old_value, names)} → ${formatValue(field, row.new_value, names)}`;
}

// What a check-in keeps in new_value: the light and the saved note and blocker.
type CheckinEvent = { h: Health; note: string; blocker: string };

// Makes the artifact's text for a check-in (legacy recordCheckin): "Check-in: <Label>", then " · <note>" when there
// is a note and " · Blocker: <blocker>" when the blocker is not the note. Mentions show as "@<name>".
function describeCheckin(checkin: CheckinEvent, names: Names): string {
  const note = checkin.note ? ` · ${showMentionNames(checkin.note, names)}` : "";
  const showsBlocker = checkin.blocker !== "" && checkin.blocker !== checkin.note;
  const blocker = showsBlocker ? ` · Blocker: ${showMentionNames(checkin.blocker, names)}` : "";
  return `Check-in: ${healthLabels[checkin.h]}${note}${blocker}`;
}

// What a routine tick keeps in new_value: the period key, the new state and the period's label at that moment.
type RoutineTick = { periodKey: string; s: RoutineLogEntry["s"]; period: string };

// Makes the artifact's text for a routine tick (legacy rlog): "<period>: <state>", for example "Week of Dec 7: Done".
function describeRoutineTick(tick: RoutineTick): string {
  return `${tick.period}: ${routineStateLabels[tick.s]}`;
}

// Turns each `@{memberId}` in text into "@<name>", or "@someone" for a member no longer in the table (legacy toDisplay).
function showMentionNames(text: string, names: Names): string {
  return text.replace(/@\{(\d+)\}/g, (_mention, memberId: string) => `@${names.members.get(Number(memberId)) ?? "someone"}`);
}

// What a sub-task or milestone change keeps in old_value and new_value: which one, its text or name
// at that moment, and the value of the changed field.
type PartChange = { id: number; text?: string; name?: string; value: unknown };

// Makes the artifact's text for a sub-task change (legacy subdone, subown, subdel), for example
// "Sub-task done: Draft". The artifact wrote no line for a new text or due date, so those texts are ours.
function describeSubtaskChange(field: string, oldValue: unknown, newValue: unknown, names: Names): string {
  const before = oldValue as PartChange;
  const after = newValue as PartChange;
  if (field === "done") return `${after.value ? "Sub-task done" : "Sub-task reopened"}: ${after.text}`;
  if (field === "deleted") return after.value ? `Sub-task removed: ${after.text}` : "Sub-task restored";
  if (field === "owner") return `Sub-task owner: ${after.value === null ? "No owner" : (names.members.get(Number(after.value)) ?? "Someone")}`;
  if (field === "text") return `Sub-task: ${before.value} → ${after.value}`;
  return `Sub-task ${after.text} due: ${before.value ?? "—"} → ${after.value ?? "—"}`;
}

// Makes the artifact's text for a milestone change (legacy msdone, msdate, msdel), for example
// "Milestone Go-live: 2026-12-01 → 2026-12-08". The artifact wrote no line for a new name, so that text is ours.
function describeMilestoneChange(field: string, oldValue: unknown, newValue: unknown): string {
  const before = oldValue as PartChange;
  const after = newValue as PartChange;
  if (field === "done") return `${after.value ? "Milestone done" : "Milestone reopened"}: ${after.name}`;
  if (field === "deleted") return after.value ? `Milestone removed: ${after.name}` : "Milestone restored";
  if (field === "name") return `Milestone: ${before.value} → ${after.value}`;
  return `Milestone ${after.name}: ${before.value ?? "—"} → ${after.value ?? "—"}`;
}

// The artifact's history text of each ⋯ menu field (F28, legacy tokind, archive, demotog), by its new value.
const menuChangeTexts: Record<string, Record<string, string>> = {
  kind: { task: "Changed to One-off task", project: "Changed to Project" },
  archived: { true: "Archived", false: "Restored from archive" },
  demo: { true: "Marked as DEMO / placeholder", false: "DEMO label removed" },
};

// Makes the artifact's text for a change of an item's kind, or of an item's or goal's archive flag or DEMO label,
// for example "Archived".
// A value without an artifact text (a kind the menu cannot set) shows as "<field>: <value>", never as nothing.
export function describeMenuChange(field: string, newValue: unknown): string {
  return menuChangeTexts[field][String(newValue)] ?? `${field}: ${String(newValue)}`;
}

// An item an item waits on, as its history line keeps it: its id and its title at that moment.
type Dependency = { id: number; title: string };

// Makes the artifact's text for a change of the items an item waits on (legacy depadd, depdel):
// "Now waits on: <title>" for one added, "No longer waits on: <title>" for one removed.
// The artifact changed one at a time; for any other change the text is ours: "Waiting on: A, B → C".
function describeDependencyChange(oldValue: unknown, newValue: unknown): string {
  const before = oldValue as Dependency[];
  const after = newValue as Dependency[];
  const added = after.filter((item) => !before.some((old) => old.id === item.id));
  const removed = before.filter((item) => !after.some((now) => now.id === item.id));
  if (added.length === 1 && removed.length === 0) return `Now waits on: ${added[0].title}`;
  if (removed.length === 1 && added.length === 0) return `No longer waits on: ${removed[0].title}`;
  // Lists the titles, or "None" for an empty list.
  const titles = (items: Dependency[]) => items.map((item) => item.title).join(", ") || "None";
  return `Waiting on: ${titles(before)} → ${titles(after)}`;
}

// The details a date action keeps in new_value: the dates, the reason, the label of a milestone or publish
// date (null for the due date; older lines have none), and the note of a decline.
type DateEvent = { from: string; to: string; reason: string; label?: string | null; note?: string | null };

// Makes the artifact's text for a sub-task, milestone, attachment, escalation, duplicate, trash, review or date action
// (legacy addSubs, msadd, tplapply, tpldates, linkadd, upload, filedel, escalation, dup, askreview, approve, sendback,
// dueChange, date requests, drok, drno; the artifact wrote no line when moving to or from the trash, so those
// texts are ours), for example
// "Revision required: Add the logo" or "Due moved … → …: reason". Review actions keep the ask or note
// in new_value; date actions keep a DateEvent.
function describeListOrDateAction(action: string, field: string, newValue: unknown): string {
  if (action === "subtasks_added") return describeAddedSubtasks(newValue as { text: string }[]);
  if (action === "subtasks_reordered") return "Sub-tasks re-ordered";
  if (action === "milestone_added") return describeAddedMilestone(newValue as { name: string; date: string | null });
  if (action === "template_applied") return `Template applied: ${(newValue as { name: string }).name}`;
  if (action === "milestones_dated") return "Milestone dates set from the start date";
  const attachmentText = describeAttachmentAction(action, newValue);
  if (attachmentText !== null) return attachmentText;
  if (action === "escalated") return `Escalated to Amit: ${(newValue as { reason: string }).reason}`;
  if (action === "duplicated") return `Duplicated from ${(newValue as { title: string }).title}`;
  if (action === "deleted") return "Moved to trash";
  if (action === "restored") return "Restored from trash";
  if (action === "submitted") return withText("Sent for review", newValue);
  if (action === "approved") return withText("Approved", newValue);
  if (action === "sent_back") return withText("Revision required", newValue);
  const event = newValue as DateEvent;
  const label = event.label ?? (field === "due" ? null : "Publish date");
  const moved = label ?? "Due";
  if (action === "date_changed") return `${moved} moved ${event.from} → ${event.to}: ${event.reason}`;
  if (action === "date_change_requested") {
    return `${label ?? "Due date"} change requested: ${event.from} → ${event.to}: ${event.reason}`;
  }
  if (action === "date_request_approved") return `${moved} moved ${event.from} → ${event.to} (request approved): ${event.reason}`;
  return withText(`Date change to ${event.to} declined`, event.note ?? null);
}

// Makes the artifact's text for a link or file action on an item or request (legacy linkadd, upload, filedel and its
// undo), or null for any other action.
export function describeAttachmentAction(action: string, newValue: unknown): string | null {
  if (action === "link_added") return describeAddedLink(newValue as { url: string; label: string | null });
  if (action === "file_added") return `File added: ${(newValue as { name: string }).name}`;
  if (action === "attachment_removed") return (newValue as { kind: string }).kind === "file" ? "File removed" : "Link removed";
  if (action === "attachment_restored") return "Restored";
  return null;
}

// The artifact's text for an added link: "Link added: <label>", or the address when it has no label.
function describeAddedLink(link: { url: string; label: string | null }): string {
  return `Link added: ${link.label || link.url}`;
}

// The artifact's text for added sub-tasks: "Sub-task added: <text>" for one, "<n> sub-tasks added" for more.
function describeAddedSubtasks(added: { text: string }[]): string {
  return added.length === 1 ? `Sub-task added: ${added[0].text}` : `${added.length} sub-tasks added`;
}

// The artifact's text for an added milestone: "Milestone added: <name>", with " (<date>)" when it has a date.
function describeAddedMilestone(milestone: { name: string; date: string | null }): string {
  return `Milestone added: ${milestone.name}${milestone.date ? ` (${milestone.date})` : ""}`;
}

// Adds ": <text>" after a history label when there is text.
function withText(label: string, text: unknown): string {
  return text ? `${label}: ${text}` : label;
}

// Names a goal in item or request history text: Ad hoc, no goal, or the goal's title (its id if it is gone).
export function describeGoal(value: unknown, names: Names): string {
  if (value === "_adhoc") return "Ad hoc / business as usual";
  return value === null ? "No goal" : (names.goals.get(Number(value)) ?? `Goal ${value}`);
}

// Turns one stored value into words: names for people and list codes, labels for fixed values.
function formatValue(field: string, value: unknown, names: Names): string {
  // Names one team member by id; a member no longer in the table shows as "Someone".
  const memberName = (id: unknown) => names.members.get(Number(id)) ?? "Someone";
  if (field === "owner") return value === null ? "No owner" : memberName(value);
  if (field === "blockWho") return value === null ? "Not a team member" : memberName(value);
  if (field === "helpers") return (value as number[]).map(memberName).join(", ") || "None";
  if (field === "goalId") return describeGoal(value, names);
  if (value === null) return "—";
  if (field === "active") return value ? "Active" : "Paused";
  if (field in listOfField) return names.listValues.get(`${listOfField[field]}:${value}`) ?? String(value);
  return valueLabels[field]?.[String(value)] ?? String(value);
}
