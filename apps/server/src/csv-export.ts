import {
  ExportCsvCollectionSchema,
  type Checkin,
  type Goal,
  type Item,
  type Kpi,
  type KpiValue,
  type ListValue,
  type Request,
  type Settings,
} from "@platform/shared";
import { listAllCheckins } from "./checkins";
import type { Db } from "./db";
import { listGoals } from "./goals";
import { listItems } from "./items";
import { listKpis, listKpiValuesForExport } from "./kpis";
import { listMembers } from "./members";
import { listRequests } from "./requests";
import { readSettings } from "./settings";
import { findRoutineState, indiaDay, showMentions } from "./weekly-sheet";

// A collection with a CSV download.
type CsvCollection = (typeof ExportCsvCollectionSchema.options)[number];

// One CSV cell before it is written: null and undefined are written as an empty cell.
type CsvValue = string | number | boolean | null | undefined;

// The columns of each CSV, exactly as the artifact writes them (SPEC:555).
const csvColumns = {
  items: [
    "id", "kind", "title", "status", "health", "priority", "owner", "helpers", "cadence", "start", "due", "workType",
    "brand", "goal", "contentType", "publishDate", "progressPct", "subtasks", "milestones", "requestId", "archived",
    "createdAt", "details",
  ],
  goals: ["id", "title", "quarter", "status", "owner", "brand", "progressPct", "metric", "target", "current", "linkedWork"],
  requests: [
    "id", "title", "type", "stage", "brand", "requester", "account", "neededBy", "priority", "assignee", "convertedTo",
    "source", "createdAt",
  ],
  checkins: ["date", "member", "item", "status", "note"],
  kpis: ["kpi", "group", "month", "value", "target", "unit"],
} as const satisfies Record<CsvCollection, readonly string[]>;

// One CSV row of a collection: a value for each of its columns.
type CsvRow<Collection extends CsvCollection> = Record<(typeof csvColumns)[Collection][number], CsvValue>;

// What the rows need to show names instead of ids, as the artifact's CSVs do: member first names, the settings
// lists, every item and goal that is not deleted, and India today.
type CsvContext = { memberNames: Map<number, string>; settings: Settings; items: Item[]; goals: Goal[]; today: string };

// Builds one CSV download (F46, legacy expcsv) of the records that are not deleted: the artifact's columns and values,
// RFC 4180 quoting, UTF-8 text.
export async function buildCsvExport(db: Db, collection: CsvCollection): Promise<string> {
  if (collection === "kpis") {
    const kpis = await listKpis(db);
    return writeCsv(csvColumns.kpis, toKpiRows(kpis, await listKpiValuesForExport(db, kpis)));
  }
  const context = await readCsvContext(db);
  if (collection === "items") return writeCsv(csvColumns.items, context.items.map((item) => toItemRow(item, context)));
  if (collection === "goals") return writeCsv(csvColumns.goals, context.goals.map((goal) => toGoalRow(goal, context)));
  if (collection === "requests") {
    return writeCsv(csvColumns.requests, (await listRequests(db)).map((request) => toRequestRow(request, context)));
  }
  return writeCsv(csvColumns.checkins, (await listAllCheckins(db)).flatMap((checkin) => toCheckinRows(checkin, context)));
}

// Reads the member names, lists, items and goals the rows show, and India today.
async function readCsvContext(db: Db): Promise<CsvContext> {
  const members = await listMembers(db, true);
  return {
    memberNames: new Map(members.map((member) => [member.id, member.name])),
    settings: await readSettings(db),
    items: await listItems(db, {}),
    goals: await listGoals(db),
    today: indiaDay(new Date().toISOString()),
  };
}

// An item's row (legacy expcsv items): names for people, lists and the goal; a routine's status is its state in
// the current period; milestones as "name date (done)"; details with @mentions written as names.
function toItemRow(item: Item, context: CsvContext): CsvRow<"items"> {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    status: item.kind === "routine" ? findRoutineState(item, context.today) : item.status,
    health: item.health,
    priority: item.priority,
    owner: findMemberName(item.owner, context),
    helpers: item.helpers.map((helper) => findMemberName(helper, context)).join("; "),
    cadence: item.cadence,
    start: item.start,
    due: item.due,
    workType: findListName(context.settings.workTypes, item.type),
    brand: findListName(context.settings.brands, item.brand),
    goal: context.goals.find((goal) => goal.id === item.goalId)?.title,
    contentType: findListName(context.settings.contentTypes, item.contentType),
    publishDate: item.publishDate,
    progressPct: findItemProgress(item),
    subtasks: item.subtasks.length,
    milestones: item.milestones
      .map((milestone) => `${milestone.name} ${milestone.date ?? "no date"}${milestone.done ? " (done)" : ""}`)
      .join("; "),
    requestId: item.requestId,
    archived: item.archived,
    createdAt: item.createdAt,
    details: showMentions(item.desc, context.memberNames),
  };
}

// A goal's row (legacy expcsv goals): owner and brand names, progress, the metric's name, target and current, and
// the number of items linked to it that are not archived.
function toGoalRow(goal: Goal, context: CsvContext): CsvRow<"goals"> {
  return {
    id: goal.id,
    title: goal.title,
    quarter: goal.quarter,
    status: goal.gstatus,
    owner: findMemberName(goal.owner, context),
    brand: findListName(context.settings.brands, goal.brand),
    progressPct: findGoalProgress(goal, context.items),
    metric: goal.metric.name,
    target: goal.metric.target,
    current: goal.metric.current,
    linkedWork: listGoalWork(goal, context.items).length,
  };
}

// A request's row (legacy expcsv requests): type, brand and assignee names, and convertedTo as "items:<id>".
function toRequestRow(request: Request, context: CsvContext): CsvRow<"requests"> {
  return {
    id: request.id,
    title: request.title,
    type: findListName(context.settings.requestTypes, request.reqType),
    stage: request.stage,
    brand: findListName(context.settings.brands, request.brand),
    requester: request.requester,
    account: request.account,
    neededBy: request.neededBy,
    priority: request.priority,
    assignee: findMemberName(request.assignee, context),
    convertedTo: request.convertedTo === null ? "" : `items:${request.convertedTo}`,
    source: request.source,
    createdAt: request.createdAt,
  };
}

// One row per entry of a check-in (legacy expcsv checkins): the member's name, the item's title, the light and the
// note with @mentions written as names.
function toCheckinRows(checkin: Checkin, context: CsvContext): CsvRow<"checkins">[] {
  return checkin.entries.map((entry) => ({
    date: checkin.date,
    member: findMemberName(checkin.member, context),
    item: context.items.find((item) => item.id === entry.itemId)?.title ?? entry.itemId,
    status: entry.h,
    note: showMentions(entry.note, context.memberNames),
  }));
}

// One row per KPI and month with a value (legacy expcsv kpis, slice 9 brief decision 15), typed or automatic, in the
// KPIs' order then by month: the KPI's name, group, target and unit.
function toKpiRows(kpis: Kpi[], values: KpiValue[]): CsvRow<"kpis">[] {
  return kpis.flatMap((kpi) =>
    values
      .filter((value) => value.kpiId === kpi.id && value.v !== null)
      .sort((first, second) => first.month.localeCompare(second.month))
      .map((value) => ({ kpi: kpi.name, group: kpi.group, month: value.month, value: value.v, target: kpi.target, unit: kpi.unit })),
  );
}

// A member's first name, or "" when none is set (legacy mname(id, '')).
function findMemberName(memberId: number | null, context: CsvContext): string {
  return memberId === null ? "" : (context.memberNames.get(memberId) ?? "");
}

// The name of a list value, hidden ones too, or "" when the code is not set or not in the list (legacy Ln).
function findListName(values: ListValue[], code: string | null): string {
  return values.find((value) => value.id === code)?.name ?? "";
}

// An item's progress in whole percent (legacy progress): a project's milestones done, else its sub-tasks done,
// else 100 when it is done; null when none of these applies.
export function findItemProgress(item: Item): number | null {
  if (item.kind === "project" && item.milestones.length > 0) return findDonePercent(item.milestones);
  if (item.subtasks.length > 0) return findDonePercent(item.subtasks);
  return item.status === "done" ? 100 : null;
}

// The share of done entries in whole percent.
function findDonePercent(entries: { done: boolean }[]): number {
  return Math.round((entries.filter((entry) => entry.done).length / entries.length) * 100);
}

// The items linked to a goal that are not archived (legacy goalWork).
function listGoalWork(goal: Goal, items: Item[]): Item[] {
  return items.filter((item) => item.goalId === goal.id && !item.archived);
}

// A goal's progress in whole percent (legacy goalProgress): from base to target when the metric has a target and a
// current value, else the average progress of its linked projects and tasks that are not dropped (done counts 100,
// no progress 0); null when there is neither.
function findGoalProgress(goal: Goal, items: Item[]): number | null {
  const { target, current, dir } = goal.metric;
  if (target && current !== null) {
    const base = goal.metric.base ?? 0;
    const share = dir === "down" ? (base - current) / (base - target || 1) : (current - base) / (target - base || 1);
    return Math.max(0, Math.min(100, Math.round(share * 100)));
  }
  const work = listGoalWork(goal, items).filter((item) => item.kind !== "routine" && item.status !== "dropped");
  if (work.length === 0) return null;
  const total = work.reduce((sum, item) => sum + (item.status === "done" ? 100 : (findItemProgress(item) ?? 0)), 0);
  return Math.round(total / work.length);
}

// Writes the header line and the rows as CSV (RFC 4180): lines end with CRLF, and each cell is quoted when needed.
function writeCsv<Column extends string>(columns: readonly Column[], rows: Record<Column, CsvValue>[]): string {
  const lines = [columns.join(","), ...rows.map((row) => columns.map((column) => writeCsvCell(row[column])).join(","))];
  return `${lines.join("\r\n")}\r\n`;
}

// Writes one cell. Text is guarded against formulas; numbers such as -5 stay numbers. A cell with a comma, quote or
// line break is put in quotes, its quotes doubled.
function writeCsvCell(value: CsvValue): string {
  const text = value === null || value === undefined ? "" : String(value);
  const safeText = typeof value === "string" ? guardFormulaText(value) : text;
  return /[",\r\n]/.test(safeText) ? `"${safeText.replace(/"/g, '""')}"` : safeText;
}

// Gives text starting with =, +, -, @, a tab or a carriage return a leading ' so a spreadsheet never runs it as a
// formula (decision 2026-12-10). The CSV files and the Excel report use it.
export function guardFormulaText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}
