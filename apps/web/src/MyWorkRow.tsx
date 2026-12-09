import type { Goal, Item, Member, Settings } from "@platform/shared";
import { countDaysUntil, findIndiaDay, formatDay, formatDueTime, formatMoment, isCheckedInToday, isOverdue } from "./dates";
import { findTodayStatus } from "./checkinStatus";
import { findGoalName } from "./goalOptions";
import { findHealthClass, kindLabels, statusLabels } from "./itemLabels";

// Says how far a day is from today, like legacy rel (line 1207): "today", "tomorrow", "yesterday", "in 3d" or "3d late".
function describeDistance(day: string): string {
  const days = countDaysUntil(day);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days}d` : `${-days}d late`;
}

// Draws the due text of open work (legacy dueTxt, line 1587): a project's next open milestone, else "Due <day>" with how
// late it is when overdue, else "No due date". Past dates are red.
function renderDueText(item: Item) {
  const nextMilestone =
    item.kind === "project"
      ? item.milestones.filter((milestone) => !milestone.done && milestone.date).sort((a, b) => a.date!.localeCompare(b.date!))[0]
      : undefined;
  if (nextMilestone) {
    const isPast = nextMilestone.date! < findIndiaDay();
    return <small className={isPast ? "overdue" : undefined}>{`${nextMilestone.name} ${formatDay(nextMilestone.date)}`}</small>;
  }
  if (!item.due) return <small>No due date</small>;
  const late = isOverdue(item);
  return <small className={late ? "overdue" : undefined}>{`Due ${formatDay(item.due)}${late ? ` · ${describeDistance(item.due)}` : ""}`}</small>;
}

// Draws today's check-in text (legacy updTxt, line 2330): who checked it in and when, "No check-in today" after the
// due time, "Check-in due by <time>" before it, or nothing when no check-in is needed.
function renderUpdateText(item: Item, members: Member[], checkinSettings: Settings["checkin"]) {
  if (item.lastCheck && isCheckedInToday(item)) {
    const byName = members.find((member) => member.id === item.lastCheck!.by)?.name;
    return <small>{`Checked in ${formatMoment(item.lastCheck.at).toLowerCase()}${byName ? ` · ${byName}` : ""}`}</small>;
  }
  const todayStatus = findTodayStatus(item, checkinSettings);
  if (todayStatus === "miss") return <small className="overdue">No check-in today</small>;
  if (todayStatus === "due") return <small>{`Check-in due by ${formatDueTime(checkinSettings.due)}`}</small>;
  return null;
}

// One My work row (legacy row, line 2207): the title that opens the drawer, "<Kind> · [owner] · <status> · <goal>"
// (the owner only when everyone is shown), the check-in text, the due text and the "✓ Done" or "↑ Submit" button.
export function MyWorkRow({
  item,
  members,
  goals,
  checkinSettings,
  showOwner,
  canApprove,
  isSaving,
  onFinish,
}: {
  item: Item;
  members: Member[];
  goals: Goal[];
  checkinSettings: Settings["checkin"];
  showOwner: boolean;
  canApprove: boolean;
  isSaving: boolean;
  onFinish: (item: Item) => void;
}) {
  const ownerName = members.find((member) => member.id === item.owner)?.name ?? "";
  const details = [kindLabels[item.kind], ...(showOwner ? [ownerName] : []), statusLabels[item.status], ...(item.goalId !== null ? [findGoalName(goals, item.goalId)] : [])];
  return (
    <div className={`row-link ${findHealthClass(item)}`}>
      <span>
        <a className="row-link-title" href={`#item-${item.id}`}>
          <b>{item.title}</b>
        </a>
        <br />
        <small>{details.join(" · ")}</small>
      </span>
      <span className="row-link-actions">
        {renderUpdateText(item, members, checkinSettings)}
        {renderDueText(item)}
        <button
          type="button"
          className="btn sm"
          title={canApprove ? "Approve and close" : "Submit for review"}
          aria-label={`${canApprove ? "Approve and close" : "Submit for review"}: ${item.title}`}
          disabled={isSaving}
          onClick={() => onFinish(item)}
        >
          {canApprove ? "✓ Done" : "↑ Submit"}
        </button>
      </span>
    </div>
  );
}
