import type { HomeDashboard, Item, Member } from "@platform/shared";
import { pluralize } from "./checkinStatus";
import { findInitials } from "./ReviewQueueCard";

// Counts the routines a member owns or helps on that are not archived and not paused (legacy workloadPanel, line 2153).
function countRoutines(items: Item[], memberId: number): number {
  return items.filter((item) => item.kind === "routine" && !item.archived && item.active && (item.owner === memberId || item.helpers.includes(memberId)))
    .length;
}

// Home's "Team workload" panel (F22, legacy workloadPanel, line 2152): one row per member the server lists, with a bar
// of open work (green) and overdue work (red) against the busiest member, and "N open (M late) · K routines".
// A row opens My work for that member.
export function HomeWorkloadPanel({
  workload,
  items,
  members,
  onOpenMember,
}: {
  workload: HomeDashboard["workload"];
  items: Item[];
  members: Member[];
  onOpenMember: (memberId: number) => void;
}) {
  const busiest = Math.max(1, ...workload.map((row) => row.open));
  return (
    <section className="panel" aria-label="Team workload">
      <h2 className="panel-heading">
        Team workload <small className="muted">open projects and tasks · overdue in red</small>
      </h2>
      <div className="rows">
        {workload.map((row) => {
          const member = members.find((each) => each.id === row.member);
          return (
            <button key={row.member} type="button" className="bar-row workload-row" onClick={() => onOpenMember(row.member)}>
              <span className="bar-label">
                <span className="avatar" style={{ background: member?.color ?? "#626265" }} aria-hidden="true">
                  {member ? findInitials(member.name) : "–"}
                </span>{" "}
                {member?.name ?? "Someone"}
              </span>
              <span className="bar-track">
                <i style={{ width: `${((row.open - row.overdue) / busiest) * 100}%`, background: "var(--ok-bar)" }} />
                <i style={{ width: `${(row.overdue / busiest) * 100}%`, background: "var(--bad-bar)" }} />
              </span>
              <span className="bar-value">
                {row.open} open{row.overdue > 0 && <span className="late-text"> ({row.overdue} late)</span>} ·{" "}
                {pluralize(countRoutines(items, row.member), "routine")}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
