import { useEffect, useState } from "react";
import type { Me, Report, ReportPeriod } from "@platform/shared";
import { downloadReportFile, fetchReport } from "./api";
import { PageHeader } from "./PageHeader";
import { describeReportPeriod, moveReportDate } from "./reportPeriod";
import { ReportSectionPanel } from "./ReportSectionPanel";
import { ReportTiles } from "./ReportTiles";
import { Toast, type ToastMessage } from "./Toast";

// The period buttons in the legacy order (lines 3592 and 4484).
const periodChoices: { period: ReportPeriod; label: string }[] = [
  { period: "week", label: "Weekly" },
  { period: "month", label: "Monthly" },
  { period: "year", label: "Yearly" },
];

// The file types of the two download buttons, with the legacy failure toast of each (lines 3600-3617).
const fileTypes = { xlsx: "Excel", pdf: "PDF" } as const;

// The legacy Reports page (F36, legacy VIEWR.reports, lines 3590-3598 and 4478-4510): Weekly / Monthly / Yearly,
// Previous period / Next period, the summary tiles, the content pipeline and one panel per section, all from
// GET /api/reports/:period; "Download Excel" and "Download PDF" fetch the files the server builds from the same
// sections. The period stays on the page; a new period kind starts at the server's default period. The top-bar brand
// is not applied (decision 9). It loads on open and on a change of period; it does not poll.
export function ReportsPage({ me }: { me: Me }) {
  const userId = me.user.id;
  const [period, setPeriod] = useState<ReportPeriod>("week");
  const [date, setDate] = useState<string | null>(null);
  const [loadedReport, setLoadedReport] = useState<{ queryKey: string; report: Report } | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);
  const queryKey = `${period}|${date ?? ""}`;

  // Loads the report of the chosen period. An answer for an earlier choice is ignored; a failed load shows its error
  // until the next one works.
  useEffect(() => {
    let stopped = false;
    setLoadError("");
    fetchReport(userId, period, date)
      .then((report) => {
        if (!stopped) setLoadedReport({ queryKey: `${period}|${date ?? ""}`, report });
      })
      .catch((error: Error) => {
        if (!stopped) setLoadError(error.message);
      });
    return () => {
      stopped = true;
    };
  }, [userId, period, date]);

  const report = loadedReport?.queryKey === queryKey ? loadedReport.report : null;

  // Saves the Excel or PDF file of the shown period through a temporary link, under the name the server gave, or
  // shows the legacy toast "Excel export failed: <error>" / "PDF export failed: <error>".
  async function saveReportFile(fileType: keyof typeof fileTypes) {
    try {
      const { content, fileName } = await downloadReportFile(userId, period, report?.from ?? date, fileType);
      const objectUrl = URL.createObjectURL(content);
      const saveLink = document.createElement("a");
      saveLink.href = objectUrl;
      saveLink.download = fileName ?? `Marketing-Desk-report.${fileType}`;
      saveLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      setToast({ message: `${fileTypes[fileType]} export failed: ${(error as Error).message}` });
    }
  }

  // Draws the summary tiles, the content pipeline and the other sections in the server's order.
  function renderReport(report: Report) {
    const summary = report.sections.find((section) => section.id === "summary");
    const pipeline = report.sections.find((section) => section.id === "pipeline");
    return (
      <>
        {summary && <ReportTiles section={summary} label="Report summary" />}
        {pipeline && (
          <section className="panel output-panel" aria-labelledby="report-pipeline">
            <h2 className="panel-heading" id="report-pipeline">
              Content pipeline
            </h2>
            <ReportTiles section={pipeline} label="Content pipeline stages" />
          </section>
        )}
        {report.sections
          .filter((section) => section.id !== "summary" && section.id !== "pipeline")
          .map((section) => (
            <ReportSectionPanel key={section.id} section={section} />
          ))}
      </>
    );
  }

  return (
    <section>
      <PageHeader
        kicker="Measure"
        title="Reports"
        subtitle="Weekly report covers Monday to Sunday (ready each Monday); monthly report covers the calendar month (ready on the 1st); yearly report covers the calendar year. KPIs, leads and website health are in the monthly report."
        actions={
          <>
            <button type="button" className="btn" onClick={() => saveReportFile("xlsx")}>
              Download Excel
            </button>
            <button type="button" className="btn primary" onClick={() => saveReportFile("pdf")}>
              Download PDF
            </button>
          </>
        }
      />
      <div className="chips toolbar">
        <div className="segmented-control" role="group" aria-label="Report period">
          {periodChoices.map((choice) => (
            <button
              key={choice.period}
              type="button"
              aria-pressed={period === choice.period}
              onClick={() => {
                setPeriod(choice.period);
                setDate(null);
              }}
            >
              {choice.label}
            </button>
          ))}
        </div>
        <button type="button" className="btn sm" aria-label="Previous period" disabled={!report} onClick={() => setDate(moveReportDate(period, report!.from, -1))}>
          ◀
        </button>
        <b className="output-period-label">{report ? describeReportPeriod(report.period, report.from) : ""}</b>
        <button type="button" className="btn sm" aria-label="Next period" disabled={!report} onClick={() => setDate(moveReportDate(period, report!.from, 1))}>
          ▶
        </button>
      </div>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {report ? renderReport(report) : !loadError && <p className="muted">Loading…</p>}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
