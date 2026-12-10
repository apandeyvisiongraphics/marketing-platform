import type { HistoryFeedEntry, HistoryQuery } from "@platform/shared";
import type { Db } from "./db";
import { describeMenuChange, readHistoryFeedRows, readNames, toHistoryEntry, type Names } from "./item-history";

// The label of each goal field in history text, as the artifact's goal drawer names it.
const fieldLabels: Record<string, string> = {
  title: "Title",
  quarter: "Quarter",
  owner: "Owner",
  gstatus: "Status",
  brand: "Brand",
  stratId: "Strategy",
  kpiIds: "Linked KPIs",
  "metric.name": "Metric",
  "metric.unit": "Unit",
  "metric.dir": "Better when",
  "metric.base": "Starting value",
  "metric.target": "Target",
};

// The artifact's labels of the goal statuses (legacy GSTATUS) and of the metric units and directions.
const valueLabels: Record<string, Record<string, string>> = {
  gstatus: { not: "Not started", on: "On track", risk: "At risk", off: "Off track", done: "Achieved" },
  "metric.unit": { "#": "Count", $: "Dollars", "%": "Percent", dec: "Score" },
  "metric.dir": { up: "Higher", down: "Lower" },
};

// The names goal history text needs: those of item history and every KPI's name by id.
type GoalNames = Names & { kpis: Map<number, string> };

// Reads the history of goals that are not deleted written since a moment, newest first, optionally only the lines
// one member wrote (GET /api/history?type=goals). The goal drawer shows the lines of its goal (F16).
export async function readGoalHistoryFeed(db: Db, query: HistoryQuery): Promise<HistoryFeedEntry[]> {
  const rows = await readHistoryFeedRows(db, "goals", query);
  const kpis = await db.query("SELECT id, name FROM kpis");
  const names = { ...(await readNames(db)), kpis: new Map(kpis.rows.map((row) => [Number(row.id), String(row.name)])) };
  return rows.map((row) => ({
    ...toHistoryEntry(row, describeGoalHistoryRow(row, names)),
    ref: { type: "goals" as const, id: Number(row.record_id) },
  }));
}

// Makes the display text of one goal history line, for example "Status: Not started → On track". Imported lines
// keep the artifact's text. As in the artifact, the description only says it was edited and a new current value
// reads "Goal metric now <value>"; the artifact wrote no line for a new order, so "Re-ordered" is ours.
function describeGoalHistoryRow(row: Record<string, unknown>, names: GoalNames): string {
  if (row.legacy_text !== null) return String(row.legacy_text);
  if (row.action === "created") return "Created";
  if (row.action === "deleted") return "Moved to trash";
  if (row.action === "restored") return "Restored from trash";
  const field = String(row.field);
  if (field === "archived" || field === "demo") return describeMenuChange(field, row.new_value);
  if (field === "order") return "Re-ordered";
  if (field === "desc") return "Details edited";
  if (field === "metric.current") return `Goal metric now ${formatGoalValue(field, row.new_value, names)}`;
  const label = fieldLabels[field] ?? field;
  return `${label}: ${formatGoalValue(field, row.old_value, names)} → ${formatGoalValue(field, row.new_value, names)}`;
}

// Turns one stored goal value into words: names for people, KPIs and brands, a quarter's code as it is
// (slice 6 brief, decision 5), labels for fixed values. A member or KPI no longer in its table shows as "Someone" or "KPI <id>".
function formatGoalValue(field: string, value: unknown, names: GoalNames): string {
  if (field === "owner") return value === null ? "No owner" : (names.members.get(Number(value)) ?? "Someone");
  if (field === "quarter") return value === null ? "No quarter" : String(value);
  if (field === "kpiIds") return (value as number[]).map((kpiId) => names.kpis.get(kpiId) ?? `KPI ${kpiId}`).join(", ") || "None";
  if (value === null) return "—";
  if (field === "brand") return names.listValues.get(`brands:${value}`) ?? String(value);
  return valueLabels[field]?.[String(value)] ?? String(value);
}
