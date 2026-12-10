import type { HomeDashboard, Item, Member } from "@platform/shared";
import { describeDistance, formatDay } from "./dates";
import { findHealthClass } from "./itemLabels";

// How many milestones the panel shows (legacy milestonesPanel, line 2147).
const shownMilestoneCount = 12;

// Home's "Milestones in the next 14 days" panel (F22, legacy milestonesPanel, line 2143): the open projects' undone
// milestones the server lists, soonest first, the first 12. Each row shows the milestone, its project and owner, and
// the date, and opens the project.
export function HomeMilestonesPanel({
  milestones,
  items,
  members,
}: {
  milestones: HomeDashboard["milestonesNext14Days"];
  items: Item[];
  members: Member[];
}) {
  const rows = milestones.flatMap(({ itemId, milestoneId }) => {
    const project = items.find((item) => item.id === itemId);
    const milestone = project?.milestones.find((each) => each.id === milestoneId);
    return project && milestone ? [{ project, milestone }] : [];
  });
  return (
    <section className="panel" aria-label="Milestones in the next 14 days">
      <h2 className="panel-heading">
        Milestones in the next 14 days <small className="muted">{rows.length}</small>
      </h2>
      <div className="rows">
        {rows.slice(0, shownMilestoneCount).map(({ project, milestone }) => (
          <a key={milestone.id} className={`row-link ${findHealthClass(project)}`} href={`#item-${project.id}`}>
            <span>
              <b>{milestone.name}</b>
              <br />
              <small>
                {project.title} · {members.find((member) => member.id === project.owner)?.name ?? "No owner"}
              </small>
            </span>
            <small className="milestone-when">
              {formatDay(milestone.date)} · {describeDistance(milestone.date!)}
            </small>
          </a>
        ))}
        {rows.length === 0 && <p className="muted">No milestones due in the next two weeks.</p>}
      </div>
    </section>
  );
}
