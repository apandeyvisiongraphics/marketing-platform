import { findPercent, formatMonth, type TimelineRange } from "./timelineRange";

// The Timeline's head row (legacy lines 2783-2786): the "Project" column head and the month axis, with the day of each
// Monday under it in the Weeks zoom.
export function TimelineAxis({ range, isWeekZoom }: { range: TimelineRange; isWeekZoom: boolean }) {
  return (
    <div className="tl-head">
      <div className="tl-name">Project</div>
      <div className="tl-axis">
        {range.months.map((month) => (
          <span key={month} style={{ left: findPercent(range, month) }}>
            {formatMonth(month)}
          </span>
        ))}
        {isWeekZoom &&
          range.mondays.map((monday) => (
            <span key={monday} className="wk" style={{ left: findPercent(range, monday) }}>
              {Number(monday.slice(8))}
            </span>
          ))}
      </div>
    </div>
  );
}
