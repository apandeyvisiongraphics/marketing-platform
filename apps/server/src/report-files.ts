import type { Report } from "@platform/shared";
import ExcelJS from "exceljs";
import pdfMake, { type Content, type TableCell } from "pdfmake";
import { formatDay } from "./weekly-sheet";

// One section of a report and one of its cells.
type ReportSection = Report["sections"][number];
type ReportCell = ReportSection["rows"][number][number];

// pdfmake's standard Helvetica (slice 9 brief, decision 14): built into every PDF reader, nothing embedded.
const helvetica = { normal: "Helvetica", bold: "Helvetica-Bold", italics: "Helvetica-Oblique", bolditalics: "Helvetica-BoldOblique" };

// The PDF colours of the artifact's report (legacy rpdf): ink, the green kicker, grey text, tile and table lines,
// alternate rows and the footer.
const pdfColors = {
  ink: "#0E0D0F",
  green: "#4E7A00",
  grey: "#626265",
  tileLine: "#D9D9D9",
  line: "#E6E6E6",
  stripe: "#F7F7F7",
  footer: "#969696",
};

// The columns of long text, which get a wide Excel column (legacy rxlsx).
const wideColumns = ["Project", "Task", "Work", "Content", "Item", "Reason", "Detail", "Why", "Issue", "Link"];

// The PDF builder uses only Helvetica, and never fetches a URL or reads any other local file.
pdfMake.setFonts({ Helvetica: helvetica });
pdfMake.setUrlAccessPolicy(() => false);
pdfMake.setLocalAccessPolicy((path) => Object.values(helvetica).includes(path));

// The file name of a report download (legacy rxlsx and rpdf): Marketing-Desk-week-<Monday>, -<YYYY-MM> or
// -year-<YYYY>, with the extension.
export function findReportFileName(report: Report, extension: "xlsx" | "pdf"): string {
  const name = { week: `week-${report.from}`, month: report.from.slice(0, 7), year: `year-${report.from.slice(0, 4)}` }[report.period];
  return `Marketing-Desk-${name}.${extension}`;
}

// The label of a report's period (legacy rPeriod): "Week of Dec 7, 2026", "December 2026" or "2026".
function describePeriod(report: Report): string {
  if (report.period === "week") return `Week of ${formatDay(report.from, report.from, true)}`;
  if (report.period === "month") {
    const monthFormat = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    return monthFormat.format(new Date(`${report.from}T00:00:00Z`));
  }
  return report.from.slice(0, 4);
}

// The days a report covers, "Dec 7, 2026 to Dec 13, 2026".
function describeDays(report: Report): string {
  return `${formatDay(report.from, report.from, true)} to ${formatDay(report.to, report.to, true)}`;
}

// A cell as text for a file: "no data" for null (Q42), numbers as digits.
function showCell(cell: ReportCell): string {
  return cell === null ? "no data" : String(cell);
}

// A cell for an Excel sheet: numbers stay numbers, null is "no data". Text stays exactly as it is: ExcelJS always
// writes a string as a text cell, never as a formula, so "=SUM(1)" is shown, not run (ExcelJS 4.4.0 cannot set
// quotePrefix).
function toExcelCell(cell: ReportCell): string | number {
  return typeof cell === "number" ? cell : showCell(cell);
}

// Builds the Excel report (slice 9 brief, decision 14, legacy rxlsx): a "Summary" sheet with the title, the days, the
// summary tiles and the content pipeline, then one sheet per other section with a bold header row and a filter.
export async function buildReportWorkbook(report: Report): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  addSummarySheet(workbook, report);
  for (const section of report.sections.filter((section) => section.id !== "summary" && section.id !== "pipeline")) {
    addSectionSheet(workbook, section);
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

// Adds the "Summary" sheet: report title and label, the days, each tile and each pipeline stage with its number.
function addSummarySheet(workbook: ExcelJS.Workbook, report: Report) {
  const sheet = workbook.addWorksheet("Summary");
  sheet.columns = [{ width: 26 }, { width: 30 }];
  sheet.addRow(["Marketing Desk report", describePeriod(report)]).font = { bold: true };
  sheet.addRow(["Period", describeDays(report)]);
  for (const id of ["summary", "pipeline"]) {
    const section = report.sections.find((candidate) => candidate.id === id) as ReportSection;
    sheet.addRow([]);
    if (id === "pipeline") sheet.addRow([section.title]).font = { bold: true };
    section.columns.forEach((column, index) => sheet.addRow([column, toExcelCell(section.rows[0][index])]));
  }
}

// Adds one section's sheet, its name cut to Excel's 31 characters: the bold header row with a filter, then the rows,
// or a line saying the section is not available yet.
function addSectionSheet(workbook: ExcelJS.Workbook, section: ReportSection) {
  const sheet = workbook.addWorksheet(section.title.slice(0, 31));
  sheet.columns = section.columns.map((column) => ({ width: wideColumns.includes(column) ? 40 : 16 }));
  sheet.addRow(section.columns).font = { bold: true };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: section.columns.length } };
  if (!section.available) sheet.addRow(["Not available yet."]);
  for (const row of section.rows) sheet.addRow(row.map(toExcelCell));
}

// Builds the PDF report (slice 9 brief, decision 14, legacy rpdf): landscape Letter, a black bar on top, the green
// kicker, the title and days, the summary tiles, then one table per other section with a black header and striped
// rows, and the footer "Marketing Desk · <label> · page i of n".
export async function buildReportPdf(report: Report): Promise<Buffer> {
  const label = describePeriod(report);
  const kind = { week: "Weekly", month: "Monthly", year: "Yearly" }[report.period];
  const content: Content[] = [
    { text: "VISION GRAPHICS · MARKETING DESK", bold: true, fontSize: 9, color: pdfColors.green },
    { text: `${kind} report · ${label}`, bold: true, fontSize: 20, margin: [0, 6, 0, 2] },
    { text: describeDays(report), fontSize: 10, color: pdfColors.grey, margin: [0, 0, 0, 12] },
    writeTiles(report.sections.find((section) => section.id === "summary") as ReportSection),
    ...report.sections.filter((section) => section.id !== "summary").flatMap(writeSectionTable),
  ];
  const document = pdfMake.createPdf({
    pageSize: "LETTER",
    pageOrientation: "landscape",
    pageMargins: [40, 40, 40, 40],
    defaultStyle: { font: "Helvetica", color: pdfColors.ink },
    info: { title: `Marketing Desk · ${label}` },
    background: (_page, size) => ({ canvas: [{ type: "rect", x: 0, y: 0, w: size.width, h: 6, color: pdfColors.ink }] }),
    footer: (page, pages) => ({
      text: `Marketing Desk · ${label} · page ${page} of ${pages}`,
      fontSize: 8,
      color: pdfColors.footer,
      margin: [40, 10, 40, 0],
    }),
    content,
  });
  return document.getBuffer();
}

// The summary tiles in one row: each tile's name small and grey, its number large and bold, in a light border.
function writeTiles(summary: ReportSection): Content {
  const tiles: TableCell[] = summary.columns.map((column, index) => ({
    stack: [
      { text: column, fontSize: 8, color: pdfColors.grey },
      { text: showCell(summary.rows[0][index]), fontSize: 18, bold: true, margin: [0, 4, 0, 0] },
    ],
    margin: [4, 4, 4, 4],
  }));
  return {
    table: { widths: summary.columns.map(() => "*"), body: [tiles] },
    layout: { hLineColor: () => pdfColors.tileLine, vLineColor: () => pdfColors.tileLine },
    margin: [0, 0, 0, 16],
  };
}

// One section's heading and table: a black header row, striped rows, and "Nothing in this period." or "Not available
// yet." across the table when it has no rows.
function writeSectionTable(section: ReportSection): Content[] {
  const header: TableCell[] = section.columns.map((column) => ({ text: column, bold: true, color: "#FFFFFF", fillColor: pdfColors.ink }));
  const emptyText = section.available ? "Nothing in this period." : "Not available yet.";
  const body: TableCell[][] =
    section.rows.length > 0
      ? section.rows.map((row) => row.map(showCell))
      : [[{ text: emptyText, colSpan: section.columns.length }, ...section.columns.slice(1).map(() => "")]];
  return [
    { text: section.title, bold: true, fontSize: 12, margin: [0, 4, 0, 6] },
    {
      table: { headerRows: 1, widths: section.columns.map(() => "*"), body: [header, ...body] },
      layout: {
        hLineWidth: () => 0.5,
        vLineWidth: () => 0.5,
        hLineColor: () => pdfColors.line,
        vLineColor: () => pdfColors.line,
        fillColor: (rowIndex) => (rowIndex > 0 && rowIndex % 2 === 0 ? pdfColors.stripe : null),
        paddingLeft: () => 4,
        paddingRight: () => 4,
        paddingTop: () => 4,
        paddingBottom: () => 4,
      },
      fontSize: 8.5,
      margin: [0, 0, 0, 18],
    },
  ];
}
