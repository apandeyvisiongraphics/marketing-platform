import type { Report } from "@platform/shared";

// One report panel (legacy rTable in VIEWR.reports body, lines 3591 and 3597): the section title and a table with its
// column headers. A section the team cannot fill yet says "Not available yet." (Q38), an empty one "Nothing in this
// period.", and a null cell "no data" (Q42). Numbers are right-aligned like legacy's numeric columns.
export function ReportSectionPanel({ section }: { section: Report["sections"][number] }) {
  return (
    <section className="panel output-panel" aria-labelledby={`report-${section.id}`}>
      <h2 className="panel-heading" id={`report-${section.id}`}>
        {section.title}
      </h2>
      {!section.available ? (
        <p className="muted output-empty">Not available yet.</p>
      ) : section.rows.length === 0 ? (
        <p className="muted output-empty">Nothing in this period.</p>
      ) : (
        <div className="table-frame output-table-frame">
          <table className="item-table output-table">
            <thead>
              <tr>
                {section.columns.map((column, columnIndex) => (
                  <th key={columnIndex}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {section.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, cellIndex) => (
                    <td key={cellIndex} className={typeof cell === "number" ? "number" : undefined}>
                      {cell === null ? "no data" : cell}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
