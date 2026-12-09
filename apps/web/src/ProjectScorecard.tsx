import { useState } from "react";
import type { Goal, Item, Member, Settings } from "@platform/shared";
import { pluralize } from "./checkinStatus";
import { findIndiaDay, formatDay, isOverdue } from "./dates";
import { adHocGoalLabel, findGoalName, findPickableGoals } from "./goalOptions";
import { findNextMilestone } from "./ItemListTable";
import { findHealthClass, healthLabels, statusLabels } from "./itemLabels";

// One value of a dimension: its key on the item ("" when nothing is set) and its label.
type DimensionValue = { key: string; label: string };

// The Scorecard dimensions (legacy DIMS, line 2747).
const dimensions = [
  { value: "owner", label: "Person" },
  { value: "health", label: "Status light" },
  { value: "status", label: "Status" },
  { value: "type", label: "Work type" },
  { value: "brand", label: "Brand" },
  { value: "goal", label: "Goal" },
];

// The chosen box: a row key and a column key, "*" for a whole row or column.
type Selection = { row: string; column: string };

// Gives the Goal values (legacy dimVals, line 2752): Ad hoc, the pickable goals, any other goal a project still links
// to (archived, deleted or unknown, so its projects stay counted), then "No goal".
function listGoalValues(goals: Goal[], projects: Item[]): DimensionValue[] {
  const shown = findPickableGoals(goals).map((goal) => ({ key: String(goal.id), label: goal.title }));
  const otherGoalIds = new Set(projects.flatMap((project) => (typeof project.goalId === "number" ? [project.goalId] : [])));
  for (const value of shown) otherGoalIds.delete(Number(value.key));
  const others = [...otherGoalIds].map((goalId) => ({ key: String(goalId), label: findGoalName(goals, goalId) }));
  return [{ key: "_adhoc", label: adHocGoalLabel }, ...shown, ...others, { key: "", label: "No goal" }];
}

// Gives a dimension's values in the legacy order (legacy dimVals, line 2748).
function listDimensionValues(dimension: string, members: Member[], settings: Settings, goals: Goal[], projects: Item[]): DimensionValue[] {
  if (dimension === "owner") return [{ key: "", label: "No owner" }, ...members.map((member) => ({ key: String(member.id), label: member.name }))];
  if (dimension === "health") return [...Object.entries(healthLabels).map(([key, label]) => ({ key, label })), { key: "", label: "No status yet" }];
  if (dimension === "status") return Object.entries(statusLabels).flatMap(([key, label]) => (key === "dropped" ? [] : [{ key, label }]));
  if (dimension === "type" || dimension === "brand") {
    const values = dimension === "type" ? settings.workTypes : settings.brands;
    const shown = values.filter((value) => !value.hidden).map((value) => ({ key: value.id, label: value.name }));
    return [...shown, { key: "", label: dimension === "type" ? "No work type" : "No brand" }];
  }
  return listGoalValues(goals, projects);
}

// Gives a project's key for a dimension (legacy dimOf, line 2756).
function findDimensionKey(item: Item, dimension: string): string {
  if (dimension === "owner") return item.owner === null ? "" : String(item.owner);
  if (dimension === "health") return item.health ?? "";
  if (dimension === "status") return item.status;
  if (dimension === "type") return item.type ?? "";
  if (dimension === "brand") return item.brand ?? "";
  return item.goalId === null ? "" : String(item.goalId);
}

// Gives the bar colour of a box: the light's colour when the columns are Status light, else green (legacy hc, line 2763).
function findCellColour(columnDimension: string, columnKey: string): string {
  if (columnDimension !== "health") return "var(--ok-bar)";
  if (columnKey === "on") return "var(--ok-bar)";
  if (columnKey === "risk") return "var(--warning-bar)";
  if (columnKey === "blocked" || columnKey === "late") return "var(--bad-bar)";
  return "var(--none-bar)";
}

// Gives the date text at the end of a project row (legacy dueTxt, line 1587): "Done <d>", the next milestone and its
// date, or "Due <d>".
function describeWhen(item: Item): string {
  if (item.status === "done") return item.doneAt ? `Done ${formatDay(findIndiaDay(new Date(item.doneAt)))}` : "Done";
  const nextMilestone = findNextMilestone(item);
  if (nextMilestone) return `${nextMilestone.name} ${formatDay(nextMilestone.date)}`;
  return item.due ? `Due ${formatDay(item.due)}` : "";
}

// The Projects Scorecard (F10, legacy scorecard, lines 2746-2772): the Rows and Columns selects (Person × Status light by
// default), a table counting the projects in each box with "<n> late", a Total column, and, when a box, row or column is
// clicked, the panel "<row> · <col>" listing those projects, with Close. Values nobody uses and that mean "nothing set" are hidden.
export function ProjectScorecard({
  projects,
  members,
  settings,
  goals,
  rowDimension,
  columnDimension,
  setPref,
  onOpenItem,
}: {
  projects: Item[];
  members: Member[];
  settings: Settings;
  goals: Goal[];
  rowDimension: string;
  columnDimension: string;
  setPref: (key: string, value: unknown) => void;
  onOpenItem: (itemId: number) => void;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  // Keeps a value when it is set, or when some project has nothing set for the dimension (legacy line 2759).
  const isUsed = (dimension: string) => (value: DimensionValue) => value.key !== "" || projects.some((item) => findDimensionKey(item, dimension) === "");
  const rows = listDimensionValues(rowDimension, members, settings, goals, projects).filter(isUsed(rowDimension));
  const columns = listDimensionValues(columnDimension, members, settings, goals, projects).filter(isUsed(columnDimension));
  const largestCount = Math.max(1, ...rows.flatMap((row) => columns.map((column) => findCellItems(row.key, column.key).length)));
  // Gives a dimension's label for the panel heading.
  const dimensionLabel = (dimension: string) => dimensions.find((choice) => choice.value === dimension)?.label ?? "";

  // Lists the projects in a box; "*" matches every row or column.
  function findCellItems(rowKey: string, columnKey: string): Item[] {
    return projects.filter(
      (item) => (rowKey === "*" || findDimensionKey(item, rowDimension) === rowKey) && (columnKey === "*" || findDimensionKey(item, columnDimension) === columnKey),
    );
  }

  // Tells whether a box, row or column is the chosen one.
  function isSelected(rowKey: string, columnKey: string): boolean {
    return selection?.row === rowKey && selection.column === columnKey;
  }

  // Changes a dimension and forgets the chosen box, whose keys belong to the old dimension.
  function changeDimension(key: string, value: string) {
    setSelection(null);
    setPref(key, value);
  }

  // Draws one box: its count, "<n> late" when some are past their due date, shaded by how full it is; an empty box is "·".
  function renderCell(row: DimensionValue, column: DimensionValue) {
    const cellItems = findCellItems(row.key, column.key);
    if (cellItems.length === 0) return <td key={column.key} className="z">·</td>;
    const lateCount = cellItems.filter(isOverdue).length;
    const strength = Math.round(14 + (cellItems.length / largestCount) * 46);
    return (
      <td key={column.key} className={isSelected(row.key, column.key) ? "sel" : ""} style={{ background: `color-mix(in srgb, ${findCellColour(columnDimension, column.key)} ${strength}%, var(--surface))` }}>
        <button type="button" aria-label={`${row.label} · ${column.label}`} onClick={() => setSelection({ row: row.key, column: column.key })}>
          <b>{cellItems.length}</b>
          {lateCount > 0 && <small>{lateCount} late</small>}
        </button>
      </td>
    );
  }

  const selectedItems = selection ? findCellItems(selection.row, selection.column) : [];
  const selectedRowLabel = selection?.row === "*" ? "All" : rows.find((row) => row.key === selection?.row)?.label;
  const selectedColumnLabel = selection?.column === "*" ? "all" : columns.find((column) => column.key === selection?.column)?.label;
  return (
    <>
      <div className="chips toolbar">
        {[
          { key: "pjRows", label: "Rows", value: rowDimension },
          { key: "pjCols", label: "Columns", value: columnDimension },
        ].map((select) => (
          <label key={select.key} className="kanban-group-by">
            {select.label}
            <select value={select.value} onChange={(event) => changeDimension(select.key, event.target.value)}>
              {dimensions.map((dimension) => (
                <option key={dimension.value} value={dimension.value}>
                  {dimension.label}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <section className="panel" aria-label="Scorecard">
        <h2 className="panel-heading">
          Scorecard{" "}
          <small className="muted">
            {dimensionLabel(rowDimension)} × {dimensionLabel(columnDimension)} · {pluralize(projects.length, "project")} · click a box, row or column to see the projects
          </small>
        </h2>
        <div className="sc-wrap">
          <table className="sc">
            <thead>
              <tr>
                <th />
                {columns.map((column) => (
                  <th key={column.key} className={isSelected("*", column.key) ? "sel" : ""}>
                    <button type="button" onClick={() => setSelection({ row: "*", column: column.key })}>
                      {column.label}
                    </button>
                  </th>
                ))}
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <th className={`rh${isSelected(row.key, "*") ? " sel" : ""}`}>
                    <button type="button" onClick={() => setSelection({ row: row.key, column: "*" })}>
                      {row.label}
                    </button>
                  </th>
                  {columns.map((column) => renderCell(row, column))}
                  <td className="tot">
                    <button type="button" aria-label={`${row.label} · Total`} onClick={() => setSelection({ row: row.key, column: "*" })}>
                      <b>{findCellItems(row.key, "*").length}</b>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {selection && (
        <section className="panel sc-panel" aria-label={`${selectedRowLabel} · ${selectedColumnLabel}`}>
          <h2 className="panel-heading sc-panel-heading">
            <span>
              {selectedRowLabel} · {selectedColumnLabel} <small className="muted">{selectedItems.length}</small>
            </span>
            <button type="button" className="link-button" onClick={() => setSelection(null)}>
              Close
            </button>
          </h2>
          <div className="rows">
            {selectedItems.map((item) => (
              <button key={item.id} type="button" className={`row-link ${findHealthClass(item)}`} onClick={() => onOpenItem(item.id)}>
                <span>
                  <b>{item.title}</b>
                  <br />
                  <small>
                    {members.find((member) => member.id === item.owner)?.name ?? "No owner"} · {statusLabels[item.status]}
                  </small>
                </span>
                <small>{describeWhen(item)}</small>
              </button>
            ))}
          </div>
        </section>
      )}
    </>
  );
}
