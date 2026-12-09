import type { Member, Prefs, Request as PipelineRequest, Settings } from "@platform/shared";
import { findDueBucket } from "./dates";
import { buildListColumns, dueColumns, priorityColumns, type KanbanColumn } from "./kanbanColumns";
import { requestStageLabels } from "./requestLabels";
import { readTextPref } from "./usePrefs";

// A Pipeline board column with its requests in board order.
export type RequestColumn = KanbanColumn & { items: PipelineRequest[] };

// The "Kanban by" choices of the Pipeline, their legacy keys and the label of a move's toast (legacy lines 2867 and 2888,
// GBX, line 5038).
export const requestGroupings = [
  { value: "stage", label: "Stage" },
  { value: "reqType", label: "Request type" },
  { value: "brand", label: "Brand" },
  { value: "assignee", label: "Assigned to" },
  { value: "priority", label: "Priority" },
  { value: "neededBy", label: "Needed by" },
];

// The stage columns in the legacy order, with Declined folded (legacy line 2885).
const stageColumns: KanbanColumn[] = Object.entries(requestStageLabels).map(([stage, label]) => ({ key: stage, label, folds: stage === "declined" }));

// Builds the columns of a grouping (legacy lines 2885 and 5243): list columns after a folded "No type" or "No brand",
// people after a folded "Not assigned", the priorities, the needed-by date buckets, or the stages.
function buildRequestColumns(groupBy: string, members: Member[], settings: Settings): KanbanColumn[] {
  if (groupBy === "reqType") return buildListColumns(settings.requestTypes, "No type");
  if (groupBy === "brand") return buildListColumns(settings.brands, "No brand");
  if (groupBy === "assignee") {
    return [{ key: "", label: "Not assigned", folds: true }, ...members.map((member) => ({ key: String(member.id), label: member.name, folds: false }))];
  }
  if (groupBy === "priority") return priorityColumns;
  if (groupBy === "neededBy") return dueColumns;
  return stageColumns;
}

// Gives the key of the column a request belongs in for a grouping (legacy lines 2886 and 5243).
export function findRequestColumnKey(request: PipelineRequest, groupBy: string): string {
  if (groupBy === "reqType") return request.reqType ?? "";
  if (groupBy === "brand") return request.brand ?? "";
  if (groupBy === "assignee") return request.assignee === null ? "" : String(request.assignee);
  if (groupBy === "priority") return request.priority;
  if (groupBy === "neededBy") return findDueBucket(request.neededBy);
  return request.stage;
}

// Builds the Pipeline board: the saved grouping (Stage when none is saved or it is not offered), its columns, and the
// requests in each, sorted by needed-by date with undated ones last (legacy sort, line 2887). A request whose column is
// missing goes into the first.
export function buildRequestBoard(requests: PipelineRequest[], prefs: Prefs["prefs"], members: Member[], settings: Settings) {
  const savedGroupBy = readTextPref(prefs, "plBy", "stage");
  const groupBy = requestGroupings.some((grouping) => grouping.value === savedGroupBy) ? savedGroupBy : "stage";
  const columns: RequestColumn[] = buildRequestColumns(groupBy, members, settings).map((column) => ({ ...column, items: [] }));
  const sorted = [...requests].sort((first, second) => ((first.neededBy ?? "9") < (second.neededBy ?? "9") ? -1 : 1));
  for (const request of sorted) {
    const key = findRequestColumnKey(request, groupBy);
    (columns.find((column) => column.key === key) ?? columns[0]).items.push(request);
  }
  return { groupBy, columns };
}
