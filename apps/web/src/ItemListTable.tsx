import type { ReactNode } from "react";
import type { Goal, Item, Member, Settings } from "@platform/shared";
import { findIndiaDay, findPeriodKey, formatDay, isOverdue } from "./dates";
import { findGoalName } from "./goalOptions";
import { cadenceLabels, findProgress, healthLabels, kindLabels, routineStateLabels, statusLabels } from "./itemLabels";
import { findRoutineState } from "./routineLog";

// One List column: its sort key, header, the value it sorts by and how a cell shows (legacy LCOL, lines 2645-2657).
type ListColumn = {
  key: string;
  label: string;
  sortValue: (item: Item) => string | number;
  render: (item: Item) => ReactNode;
};

// Finds the next milestone that is not done and has a date (legacy nextMs, line 1324).
export function findNextMilestone(item: Item) {
  return item.milestones.filter((milestone) => !milestone.done && milestone.date).sort((a, b) => (a.date! < b.date! ? -1 : 1))[0] ?? null;
}

// Gives a routine's state for its current period (legacy rState, line 1317).
function findCurrentRoutineState(item: Item) {
  return findRoutineState(item, findPeriodKey(item.cadence ?? "daily"));
}

// Builds every legacy List column. A routine's Status is its state for the current period, from its log.
function buildColumns(members: Member[], settings: Settings, goals: Goal[]): Record<string, ListColumn> {
  // Finds a member's name, or the fallback.
  const findMemberName = (memberId: number | null, fallback: string) => members.find((member) => member.id === memberId)?.name ?? fallback;
  // Finds the name of a work type, or the fallback.
  const findWorkTypeName = (code: string | null, fallback: string) => settings.workTypes.find((value) => value.id === code)?.name ?? fallback;
  // Finds a brand of the settings list.
  const findBrand = (code: string | null) => settings.brands.find((value) => value.id === code);
  return {
    title: {
      key: "title",
      label: "Title",
      sortValue: (item) => item.title.toLowerCase(),
      render: (item) => (
        <>
          <a href={`#item-${item.id}`}>{item.title}</a>
          {item.demo && <span className="tag demo">DEMO</span>}
        </>
      ),
    },
    kind: { key: "kind", label: "Kind", sortValue: (item) => item.kind, render: (item) => kindLabels[item.kind] },
    owner: { key: "owner", label: "Owner", sortValue: (item) => findMemberName(item.owner, "~"), render: (item) => findMemberName(item.owner, "No owner") },
    status: {
      key: "status",
      label: "Status",
      sortValue: (item) => (item.kind === "routine" ? findCurrentRoutineState(item) : item.status),
      render: (item) =>
        item.kind === "routine" ? (
          <>
            {routineStateLabels[findCurrentRoutineState(item)]} <span className="muted">this period</span>
          </>
        ) : (
          statusLabels[item.status]
        ),
    },
    health: {
      key: "health",
      label: "Light",
      sortValue: (item) => item.health ?? "z",
      render: (item) => item.kind !== "routine" && item.health && <span className={`pill health-${item.health}`}>{healthLabels[item.health]}</span>,
    },
    when: {
      key: "when",
      label: "Cadence / due",
      sortValue: (item) => (item.kind === "routine" ? `0${item.cadence}` : (item.due ?? "9")),
      render: (item) =>
        item.kind === "routine" && item.cadence ? (
          cadenceLabels[item.cadence]
        ) : item.due ? (
          <span className={isOverdue(item) ? "overdue" : undefined}>{formatDay(item.due)}</span>
        ) : (
          <span className="muted">—</span>
        ),
    },
    type: { key: "type", label: "Work type", sortValue: (item) => findWorkTypeName(item.type, "~"), render: (item) => findWorkTypeName(item.type, "") },
    brand: {
      key: "brand",
      label: "Brand",
      sortValue: (item) => findBrand(item.brand)?.name ?? "~",
      render: (item) => {
        const brand = findBrand(item.brand);
        return (
          brand && (
            <span className="tag">
              <span className="dot" style={{ background: brand.color ?? "#8e8e92" }} />
              {brand.name}
            </span>
          )
        );
      },
    },
    goal: {
      key: "goal",
      label: "Goal",
      sortValue: (item) => (item.goalId === null ? "~" : findGoalName(goals, item.goalId)),
      render: (item) => (item.goalId === null ? <span className="muted">—</span> : findGoalName(goals, item.goalId)),
    },
    prog: {
      key: "prog",
      label: "Progress",
      sortValue: (item) => findProgress(item) ?? -1,
      render: (item) => {
        const progress = findProgress(item);
        return progress === null ? "—" : `${progress}%`;
      },
    },
    start: { key: "start", label: "Start", sortValue: (item) => item.start ?? "9", render: (item) => formatDay(item.start) },
    next: {
      key: "next",
      label: "Next milestone",
      sortValue: (item) => findNextMilestone(item)?.date ?? "9",
      render: (item) => {
        const milestone = findNextMilestone(item);
        if (!milestone) return <span className="muted">—</span>;
        return (
          <>
            {milestone.name} · <span className={milestone.date! < findIndiaDay() ? "overdue" : undefined}>{formatDay(milestone.date)}</span>
          </>
        );
      },
    },
  };
}

// The column order of the Work plan List (legacy line 2673) and the Projects List (legacy line 2739).
const workPlanColumnKeys = ["title", "kind", "owner", "status", "when", "health", "type", "brand", "goal"];
const projectColumnKeys = ["title", "owner", "status", "health", "start", "when", "next", "prog", "type", "brand", "goal"];

// Sorts the List rows by the chosen column and direction, so the table and the drawer's ‹ › step through the same order.
// An unknown column keeps the given order.
export function sortListItems(
  items: Item[],
  isProjects: boolean,
  members: Member[],
  settings: Settings,
  goals: Goal[],
  sortKey: string,
  sortDirection: string,
): Item[] {
  const columnKeys = isProjects ? projectColumnKeys : workPlanColumnKeys;
  if (!columnKeys.includes(sortKey)) return items;
  const sortColumn = buildColumns(members, settings, goals)[sortKey];
  const directionSign = sortDirection === "desc" ? -1 : 1;
  return [...items].sort((a, b) => {
    const first = sortColumn.sortValue(a);
    const second = sortColumn.sortValue(b);
    return (first < second ? -1 : first > second ? 1 : 0) * directionSign;
  });
}

// The legacy List view (legacy listView, lines 2606-2616): a click on a header sorts by it ascending, a second click
// descending, with ↑ or ↓ beside the sorted header. A click on a row opens the item. The rows arrive already sorted.
// Each row has a "Select" tick box and the header a "Select all" box that ticks or clears every shown row (F30).
export function ItemListTable({
  items,
  isProjects,
  members,
  settings,
  goals,
  sortKey,
  sortDirection,
  onSort,
  onOpenItem,
  selectedIds,
  onToggleItem,
  onToggleAll,
}: {
  items: Item[];
  isProjects: boolean;
  members: Member[];
  settings: Settings;
  goals: Goal[];
  sortKey: string;
  sortDirection: string;
  onSort: (columnKey: string) => void;
  onOpenItem: (itemId: number) => void;
  selectedIds: Set<number>;
  onToggleItem: (itemId: number) => void;
  onToggleAll: (selectAll: boolean) => void;
}) {
  const allColumns = buildColumns(members, settings, goals);
  const columns = (isProjects ? projectColumnKeys : workPlanColumnKeys).map((key) => allColumns[key]);
  return (
    <div className="table-frame">
      <table className="item-table">
        <thead>
          <tr>
            <th className="select-cell">
              <input
                type="checkbox"
                aria-label="Select all"
                checked={items.length > 0 && items.every((item) => selectedIds.has(item.id))}
                onChange={(event) => onToggleAll(event.target.checked)}
              />
            </th>
            {columns.map((column) => (
              <th key={column.key}>
                <button type="button" className="sort-button" onClick={() => onSort(column.key)}>
                  {column.label}
                  {sortKey === column.key && (sortDirection === "desc" ? " ↓" : " ↑")}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} onClick={() => onOpenItem(item.id)}>
              <td className="select-cell" onClick={(event) => event.stopPropagation()}>
                <input type="checkbox" aria-label={`Select ${item.title}`} checked={selectedIds.has(item.id)} onChange={() => onToggleItem(item.id)} />
              </td>
              {columns.map((column) => (
                <td key={column.key} className={column.key === "title" ? "item-title" : undefined}>
                  {column.render(item)}
                </td>
              ))}
            </tr>
          ))}
          {items.length === 0 && (
            <tr>
              <td colSpan={columns.length + 1} className="muted table-empty">
                Nothing matches these filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
