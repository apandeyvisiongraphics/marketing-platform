import type { HomeDashboard } from "@platform/shared";

// One Home stat: the number shown, its label (also the button's name), its colour class and what a click opens.
type HomeStat = { value: string | number; label: string; tone: string; onOpen: () => void };

// Gives the colour of "Routines done" (legacy line 2104): none without open routines, green from 80%, amber from 50%, else red.
function findRoutinesTone(percent: number | null): string {
  if (percent === null) return "";
  if (percent >= 80) return "ok";
  return percent >= 50 ? "risk" : "bad";
}

// Gives the colour of "Checked in today" (legacy line 2105): green when every item is checked in, red when some are
// not after the due time, else none.
function findCheckinTone(checkedIn: number, total: number, isPastDue: boolean): string {
  if (total > 0 && checkedIn === total) return "ok";
  return isPastDue && checkedIn < total ? "bad" : "";
}

// The Home stats row (F22, legacy VIEWR.home head, lines 2103-2105): eight buttons, each named by its label, coloured
// like legacy and opening its page or filter.
export function HomeStats({
  stats,
  checkinTotal,
  isPastDue,
  onOpenPage,
  onOpenMyWorkForEveryone,
  onOpenOpenTasks,
  onOpenRoutineChecklist,
}: {
  stats: HomeDashboard["stats"];
  checkinTotal: number;
  isPastDue: boolean;
  onOpenPage: (pageId: string) => void;
  onOpenMyWorkForEveryone: () => void;
  onOpenOpenTasks: () => void;
  onOpenRoutineChecklist: () => void;
}) {
  const percent = stats.routinesDonePct;
  const homeStats: HomeStat[] = [
    { value: stats.activeProjects, label: "Active projects", tone: "", onOpen: () => onOpenPage("projects") },
    { value: stats.openTasks, label: "Open tasks", tone: "", onOpen: onOpenOpenTasks },
    { value: stats.dueIn7Days, label: "Due in 7 days", tone: stats.dueIn7Days ? "info" : "", onOpen: onOpenMyWorkForEveryone },
    { value: stats.overdue, label: "Overdue", tone: stats.overdue ? "bad" : "ok", onOpen: onOpenMyWorkForEveryone },
    { value: percent === null ? "—" : `${percent}%`, label: "Routines done", tone: findRoutinesTone(percent), onOpen: onOpenRoutineChecklist },
    { value: stats.newRequests, label: "New requests", tone: stats.newRequests ? "info" : "", onOpen: () => onOpenPage("pipeline") },
    { value: stats.needsReview, label: "Needs review", tone: stats.needsReview ? "risk" : "", onOpen: () => onOpenPage("review") },
    {
      value: `${stats.checkedInToday}/${checkinTotal}`,
      label: "Checked in today",
      tone: findCheckinTone(stats.checkedInToday, checkinTotal, isPastDue),
      onOpen: () => onOpenPage("check-in"),
    },
  ];
  return (
    <div className="stats" role="group" aria-label="Home stats">
      {homeStats.map((stat) => (
        <button key={stat.label} type="button" className={`stat ${stat.tone}`} aria-label={stat.label} onClick={stat.onOpen}>
          <b>{stat.value}</b>
          <span>{stat.label}</span>
        </button>
      ))}
    </div>
  );
}
