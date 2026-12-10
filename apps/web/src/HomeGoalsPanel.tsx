import type { Goal, Item } from "@platform/shared";
import { findPeriodKey } from "./dates";
import { goalStatusLabels } from "./goalLabels";
import { findGoalProgress } from "./goalProgress";

// The colour class of each goal status pill (legacy "pill h-<status>", line 2150): Off track red like Blocked.
const goalStatusClasses: Record<Goal["gstatus"], string> = {
  not: "health-none",
  on: "health-on",
  risk: "health-risk",
  off: "health-late",
  done: "health-done",
};

// The colour of the progress bar (legacy line 2150): red when Off track, amber when At risk, else green.
function findBarColour(status: Goal["gstatus"]): string {
  if (status === "off") return "var(--bad-bar)";
  return status === "risk" ? "var(--warning-bar)" : "var(--ok-bar)";
}

// Home's "Goals · <quarter>" panel (F22, legacy goalsPanel, line 2148): this quarter's goals that are not archived,
// in goal order, each with its status pill and progress bar, opening the goal; "All goals" opens the Goals page.
// The quarter shows as its code, for example "2026-Q4" (DECISIONS "Quarter label").
export function HomeGoalsPanel({ goals, items }: { goals: Goal[]; items: Item[] }) {
  const quarter = findPeriodKey("quarterly");
  const quarterGoals = goals.filter((goal) => !goal.archived && goal.quarter === quarter).sort((first, second) => first.order - second.order);
  return (
    <section className="panel" aria-label={`Goals · ${quarter}`}>
      <h2 className="panel-heading panel-heading-row">
        Goals · {quarter}
        <button type="button" className="link-button" onClick={() => (location.hash = "goals")}>
          All goals
        </button>
      </h2>
      {quarterGoals.length === 0 && <p className="muted">No goals for {quarter} yet.</p>}
      <div className="rows">
        {quarterGoals.map((goal) => {
          const progress = findGoalProgress(goal, items);
          return (
            <a key={goal.id} className="home-goal" href={`#goal-${goal.id}`}>
              <span className="home-goal-head">
                <b>{goal.title}</b>
                <span className={`pill ${goalStatusClasses[goal.gstatus]}`}>{goalStatusLabels[goal.gstatus]}</span>
              </span>
              <span className="bar-row without-label">
                <span className="bar-track">
                  <i style={{ width: `${progress ?? 0}%`, background: findBarColour(goal.gstatus) }} />
                </span>
                <span className="bar-value">{progress === null ? "—" : `${progress}%`}</span>
              </span>
            </a>
          );
        })}
      </div>
    </section>
  );
}
