import type { Goal, Member, QuarterSetting } from "@platform/shared";
import { goalStatusLabels } from "./goalLabels";
import { buildPersonColumns, type KanbanColumn } from "./kanbanColumns";

// A Goals board column with its goals in board order.
export type GoalColumn = KanbanColumn & { items: Goal[] };

// The "Group by" choices of the Goals board, their legacy keys, and the field name of a move's toast (legacy line 5251).
export const goalGroupings = [
  { value: "quarter", label: "Quarter" },
  { value: "owner", label: "Owner" },
  { value: "status", label: "Status" },
];

// The key of the "Other quarters" column, for goals whose quarter is not a shown column (legacy line 2591).
export const otherQuartersKey = "_none";

// The Goals board filters, kept in memory only like legacy F('gl') (line 2585). "" means no filter.
export type GoalFilters = { search: string; owner: string; brand: string; status: string; showArchived: boolean };

// No filter set and archived goals hidden: how the board opens and what "Clear filters" goes back to.
export const emptyGoalFilters: GoalFilters = { search: "", owner: "", brand: "", status: "", showArchived: false };

// Tells whether a filter other than "Show archived goals" is set, which shows "Clear filters" (legacy fActive, line 1465).
export function hasActiveGoalFilters(filters: GoalFilters): boolean {
  return filters.search !== "" || filters.owner !== "" || filters.brand !== "" || filters.status !== "";
}

// Tells whether a goal passes the top-bar brand (no brand, or that brand, legacy withBrand, line 3920) and the board
// filters (legacy line 2590): archived goals only with "Show archived goals", search in the title and description,
// owner, brand and status.
export function passesGoalFilters(goal: Goal, filters: GoalFilters, topBarBrand: string): boolean {
  if (topBarBrand && goal.brand && goal.brand !== topBarBrand) return false;
  if (goal.archived && !filters.showArchived) return false;
  if (filters.search && !`${goal.title} ${goal.desc}`.toLowerCase().includes(filters.search.toLowerCase())) return false;
  if (filters.owner && String(goal.owner) !== filters.owner) return false;
  if (filters.brand && goal.brand !== filters.brand) return false;
  return !filters.status || goal.gstatus === filters.status;
}

// Lists the quarter columns to show, in their saved order: all with "Show hidden and archived quarters", else those
// neither hidden nor archived (legacy line 2589).
export function findShownQuarters(quarters: QuarterSetting[], showHidden: boolean): QuarterSetting[] {
  return quarters.filter((quarter) => showHidden || (!quarter.hidden && !quarter.archived));
}

// Gives a quarter column's label: its code (brief decision 5), with " · archived" or " · hidden" (legacy line 2590).
function describeQuarter(quarter: QuarterSetting): string {
  return `${quarter.id}${quarter.archived ? " · archived" : quarter.hidden ? " · hidden" : ""}`;
}

// Builds the columns of a grouping (legacy lines 2590-2591 and 5255): the shown quarters after "Other quarters" when a
// goal's quarter is not shown, "No owner" (folded) and the active members, or the five statuses.
function buildGoalColumns(goals: Goal[], groupBy: string, shownQuarters: QuarterSetting[], members: Member[]): KanbanColumn[] {
  if (groupBy === "owner") return buildPersonColumns(members.filter((member) => member.active), "No owner");
  if (groupBy === "status") return Object.entries(goalStatusLabels).map(([status, label]) => ({ key: status, label, folds: false }));
  const quarterColumns = shownQuarters.map((quarter) => ({ key: quarter.id, label: describeQuarter(quarter), folds: false }));
  const hasOtherQuarters = goals.some((goal) => !shownQuarters.some((quarter) => quarter.id === goal.quarter));
  return hasOtherQuarters ? [{ key: otherQuartersKey, label: "Other quarters", folds: false }, ...quarterColumns] : quarterColumns;
}

// Gives the key of the column a goal belongs in for a grouping (legacy lines 2593 and 5257).
function findGoalColumnKey(goal: Goal, groupBy: string, shownQuarters: QuarterSetting[]): string {
  if (groupBy === "owner") return goal.owner === null ? "" : String(goal.owner);
  if (groupBy === "status") return goal.gstatus;
  return shownQuarters.some((quarter) => quarter.id === goal.quarter) ? goal.quarter! : otherQuartersKey;
}

// Builds the Goals board: the columns of the grouping and the goals in each, sorted by order (brief decision 8).
// A goal whose column is missing, such as a removed owner's, goes into the first.
export function buildGoalBoard(goals: Goal[], groupBy: string, shownQuarters: QuarterSetting[], members: Member[]): GoalColumn[] {
  const columns: GoalColumn[] = buildGoalColumns(goals, groupBy, shownQuarters, members).map((column) => ({ ...column, items: [] }));
  for (const goal of [...goals].sort((first, second) => first.order - second.order)) {
    const key = findGoalColumnKey(goal, groupBy, shownQuarters);
    (columns.find((column) => column.key === key) ?? columns[0]).items.push(goal);
  }
  return columns;
}
