import type { Report } from "@platform/shared";

// Picks a tile's colour as legacy does (VIEWR.reports body, line 3595): Completed green, Overdue red and Revision
// required amber when they are not zero, every other tile plain.
function findTileTone(label: string, value: string | number | null): string {
  if (label === "Completed") return "ok";
  if (label === "Overdue" && value) return "bad";
  if (label === "Revision required" && value) return "risk";
  return "";
}

// A row of report tiles from a one-row section (the summary and the content pipeline): tile i is column i with
// the value in row 0, column i. A null value shows "no data" (Q42).
export function ReportTiles({ section, label }: { section: Report["sections"][number]; label: string }) {
  const values = section.rows[0] ?? [];
  return (
    <ul className="stats" aria-label={label}>
      {section.columns.map((column, columnIndex) => {
        const value = values[columnIndex] ?? null;
        return (
          <li key={columnIndex} className={`stat ${findTileTone(column, value)}`}>
            <b>{value === null ? "no data" : value}</b>
            <span>{column}</span>
          </li>
        );
      })}
    </ul>
  );
}
