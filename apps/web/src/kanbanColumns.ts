import type { Goal, Item, Member, Prefs, Settings } from "@platform/shared";
import { findDueBucket, findPeriodKey, isCheckedInToday, isOverdue } from "./dates";
import { adHocGoalLabel, listGoalGroups } from "./goalOptions";
import { cadenceLabels, healthLabels, priorityLabels, statusLabels } from "./itemLabels";
import { findRoutineState } from "./routineLog";
import { readTextPref } from "./usePrefs";

// One Kanban column: its key ("" for nothing set), its legacy label, and whether it starts folded (legacy board, line 5050).
export type KanbanColumn = { key: string; label: string; folds: boolean };

// A column with its cards in board order.
export type BoardColumn = KanbanColumn & { items: Item[] };

// The saved card order of one board and grouping: column key → item ids (legacy kord, line 5048).
type ColumnOrders = Record<string, number[]>;

// The "Group by" choices of each page and their legacy keys and labels (legacy lines 2668, 2721 and GBX, line 5035).
const workPlanGroupings = [
  { value: "status", label: "Status" },
  { value: "health", label: "Status light" },
  { value: "owner", label: "Person" },
  { value: "type", label: "Work type" },
  { value: "cadence", label: "Cadence" },
  { value: "brand", label: "Brand" },
  { value: "goal", label: "Goal" },
  { value: "init", label: "Initiative" },
  { value: "priority", label: "Priority" },
  { value: "due", label: "Due date" },
];
const projectGroupings = workPlanGroupings.filter((grouping) => grouping.value !== "cadence" && grouping.value !== "init");

// Gives the "Group by" choices of a page.
export function findGroupings(isProjects: boolean) {
  return isProjects ? projectGroupings : workPlanGroupings;
}

// The legacy due-date columns (legacy DUEC, line 5022).
export const dueColumns: KanbanColumn[] = [
  { key: "past", label: "Past date", folds: false },
  { key: "week", label: "This week", folds: false },
  { key: "next", label: "Next week", folds: false },
  { key: "later", label: "Later", folds: false },
  { key: "none", label: "No date", folds: false },
];

// The priority columns, Urgent first (legacy prioCols, line 5025).
export const priorityColumns: KanbanColumn[] = Object.entries(priorityLabels).map(([priority, label]) => ({ key: priority, label, folds: false }));

// The Status light columns (legacy lines 2679 and 2734): the lights worst first, then work with no light today.
const lightColumns: KanbanColumn[] = [
  ...(["blocked", "late", "risk", "on"] as const).map((light) => ({ key: light, label: healthLabels[light], folds: false })),
  { key: "", label: "No status yet", folds: false },
];

// The status columns. Both pages show every status but Dropped; the Work plan's "Waiting / blocked" column is decision 2.
const statusColumns: KanbanColumn[] = (["todo", "doing", "waiting", "review", "revise", "done"] as const).map((status) => ({
  key: status,
  label: statusLabels[status],
  folds: false,
}));

// Builds an open column per value of a settings list, after a folded "nothing set" column (legacy listCols, line 1566).
export function buildListColumns(values: Settings["brands"], noneLabel: string): KanbanColumn[] {
  const shown = values.filter((value) => !value.hidden).map((value) => ({ key: value.id, label: value.name, folds: false }));
  return [{ key: "", label: noneLabel, folds: true }, ...shown];
}

// Builds an open column per member, after a folded column for nobody with the given label (legacy personCols, line 1562).
export function buildPersonColumns(members: Member[], noneLabel: string): KanbanColumn[] {
  return [{ key: "", label: noneLabel, folds: true }, ...members.map((member) => ({ key: String(member.id), label: member.name, folds: false }))];
}

// Builds the Goal columns (legacy goalCols, line 1564): a folded "No goal", Ad hoc, one column per pickable goal, then
// one per archived, deleted or unknown goal that a card still links to, so that card keeps its own column.
function buildGoalColumns(goals: Goal[], items: Item[]): KanbanColumn[] {
  const goalColumns = listGoalGroups(goals, items).map((group) => ({ ...group, folds: false }));
  return [{ key: "", label: "No goal", folds: true }, { key: "_adhoc", label: adHocGoalLabel, folds: false }, ...goalColumns];
}

// Builds the columns of a grouping, in the legacy order (legacy lines 2679 and 2734, and prioCols, line 5025).
function buildColumns(groupBy: string, items: Item[], members: Member[], settings: Settings, goals: Goal[], initiativeCodes: string[]): KanbanColumn[] {
  if (groupBy === "owner") return buildPersonColumns(members, "No owner");
  if (groupBy === "type") return buildListColumns(settings.workTypes, "No work type");
  if (groupBy === "brand") return buildListColumns(settings.brands, "No brand");
  if (groupBy === "goal") return buildGoalColumns(goals, items);
  if (groupBy === "init") {
    return [{ key: "", label: "Not linked yet", folds: true }, ...initiativeCodes.map((code) => ({ key: code, label: code, folds: false }))];
  }
  if (groupBy === "cadence") {
    const cadences = Object.entries(cadenceLabels).map(([cadence, label]) => ({ key: cadence, label, folds: false }));
    return [{ key: "", label: "One-off tasks", folds: false }, ...cadences];
  }
  if (groupBy === "priority") return priorityColumns;
  if (groupBy === "due") return dueColumns;
  if (groupBy === "health") return lightColumns;
  return statusColumns;
}

// Gives a routine's column on the Status board: its state this period, with Skipped shown as done (legacy wpCol, line 2662).
function findRoutineColumn(item: Item): string {
  const state = findRoutineState(item, findPeriodKey(item.cadence ?? "daily"));
  return state === "skip" ? "done" : state;
}

// Gives the key of the column a card belongs in for a grouping (legacy colOf, lines 2681 and 2736).
export function findColumnKey(item: Item, groupBy: string): string {
  if (groupBy === "owner") return item.owner === null ? "" : String(item.owner);
  if (groupBy === "type") return item.type ?? "";
  if (groupBy === "brand") return item.brand ?? "";
  if (groupBy === "goal") return item.goalId === null ? "" : String(item.goalId);
  if (groupBy === "init") return item.initId ?? "";
  if (groupBy === "cadence") return item.kind === "routine" ? (item.cadence ?? "") : "";
  if (groupBy === "priority") return item.priority;
  if (groupBy === "due") return item.kind === "routine" ? "none" : findDueBucket(item.due);
  if (groupBy === "health") return item.kind !== "routine" && item.lastCheck && isCheckedInToday(item) ? item.lastCheck.h : "";
  return item.kind === "routine" ? findRoutineColumn(item) : item.status;
}

// The legacy priority rank for sorting: Urgent first (legacy line 2683).
const priorityRanks: Record<Item["priority"], number> = { urgent: 0, high: 1, medium: 2, low: 3 };

// Orders cards like legacy (line 2683): overdue first, then priority, then due date, undated last.
function compareCards(first: Item, second: Item): number {
  const overdueOrder = Number(isOverdue(second)) - Number(isOverdue(first));
  const priorityOrder = priorityRanks[first.priority] - priorityRanks[second.priority];
  return overdueOrder || priorityOrder || ((first.due ?? "9") < (second.due ?? "9") ? -1 : 1);
}

// Puts the saved order first: saved ids in their saved order, then the others in the order they had (legacy board, line 5062).
function applySavedOrder(items: Item[], savedIds: number[] | undefined): Item[] {
  if (!savedIds || savedIds.length === 0) return items;
  // Gives a card's saved place, or a place after every saved card.
  const findPlace = (item: Item) => (savedIds.includes(item.id) ? savedIds.indexOf(item.id) : Number.MAX_SAFE_INTEGER);
  return [...items].sort((first, second) => findPlace(first) - findPlace(second));
}

// Reads the saved card orders of one board and grouping from the `kord` preference, keyed "<board>|<groupBy>".
export function readColumnOrders(prefs: Prefs["prefs"], boardKey: string): ColumnOrders {
  const allOrders = prefs.kord;
  if (typeof allOrders !== "object" || allOrders === null) return {};
  const orders = (allOrders as Record<string, unknown>)[boardKey];
  return typeof orders === "object" && orders !== null ? (orders as ColumnOrders) : {};
}

// Builds the board of a page: the saved grouping (Status when none is saved or it is not offered), its columns, and
// the cards in each, sorted the legacy way and then by the saved order. A card whose column is missing goes into the first.
export function buildKanbanBoard(
  items: Item[],
  isProjects: boolean,
  prefs: Prefs["prefs"],
  members: Member[],
  settings: Settings,
  goals: Goal[],
  initiativeCodes: string[],
) {
  const boardName = isProjects ? "pj" : "wp";
  const savedGroupBy = readTextPref(prefs, `${boardName}By`, "status");
  const groupBy = findGroupings(isProjects).some((grouping) => grouping.value === savedGroupBy) ? savedGroupBy : "status";
  const boardKey = `${boardName}|${groupBy}`;
  const columns = buildColumns(groupBy, items, members, settings, goals, initiativeCodes);
  const orders = readColumnOrders(prefs, boardKey);
  const boardColumns: BoardColumn[] = columns.map((column) => ({ ...column, items: [] }));
  for (const item of [...items].sort(compareCards)) {
    const key = findColumnKey(item, groupBy);
    (boardColumns.find((column) => column.key === key) ?? boardColumns[0]).items.push(item);
  }
  const ordered = boardColumns.map((column) => ({ ...column, items: applySavedOrder(column.items, orders[column.key]) }));
  return { groupBy, boardKey, columns: ordered };
}
