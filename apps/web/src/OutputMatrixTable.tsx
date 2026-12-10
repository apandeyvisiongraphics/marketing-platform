import type { OutputColumn, OutputMatrixRow } from "./outputMatrix";

// The legacy "Output by activity type" panel (VIEWR.output body, line 4446): the activity types grouped by area with
// "<Area> total", "No activity type" and "All activities", one column per person or brand and Total. Each number is
// a button named "<row> · <column>" that opens the work behind it; the open one is outlined; a zero shows "·".
// With nothing counted it says "No approved work or ticked routines in <period>.".
export function OutputMatrixTable({
  matrix,
  columns,
  grouping,
  periodLabel,
  selectedCell,
  describeColumn,
  onSelect,
}: {
  matrix: OutputMatrixRow[];
  columns: OutputColumn[];
  grouping: string;
  periodLabel: string;
  selectedCell: string;
  describeColumn: (columnKey: string) => string;
  onSelect: (typeId: string, columnKey: string) => void;
}) {
  const isEmpty = matrix.every((row) => row.kind !== "total" || row.total === 0);

  // Draws one count cell: a button when it is not zero, otherwise a dot.
  function renderCell(row: Exclude<OutputMatrixRow, { kind: "area" }>, columnKey: string) {
    const count = columnKey === "*" ? row.total : (row.counts[columnKey] ?? 0);
    if (!count) {
      return (
        <td key={columnKey} className="number output-zero">
          ·
        </td>
      );
    }
    const cellKey = `${row.id}\n${columnKey}`;
    return (
      <td key={columnKey} className={`number output-count${selectedCell === cellKey ? " selected" : ""}`}>
        <button type="button" aria-label={`${row.label} · ${describeColumn(columnKey)}`} onClick={() => onSelect(row.id, columnKey)}>
          {count}
        </button>
      </td>
    );
  }

  return (
    <section className="panel output-panel">
      <h3 className="panel-heading">
        Output by activity type · {grouping} <small className="muted">click a number to see the work behind it</small>
      </h3>
      {isEmpty ? (
        <p className="muted output-empty">No approved work or ticked routines in {periodLabel}.</p>
      ) : (
        <div className="table-frame output-table-frame">
          <table className="item-table output-table output-matrix">
            <thead>
              <tr>
                <th>Activity type</th>
                {columns.map((column) => (
                  <th key={column.key} className="number">
                    {column.label}
                  </th>
                ))}
                <th className="number">Total</th>
              </tr>
            </thead>
            <tbody>
              {matrix.map((row, index) =>
                row.kind === "area" ? (
                  <tr key={`area-${index}`} className="output-area">
                    <td colSpan={columns.length + 2}>{row.label}</td>
                  </tr>
                ) : (
                  <tr key={row.id} className={`output-${row.kind}${row.isUntagged ? " output-untagged" : ""}`}>
                    <td>{row.label}</td>
                    {columns.map((column) => renderCell(row, column.key))}
                    {renderCell(row, "*")}
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      <p className="output-page-note">
        Quantity counts: a card for 18 social posts counts as 18. Each routine tick counts once (times its quantity). Activity types are
        edited in Settings → Lists.
      </p>
    </section>
  );
}
