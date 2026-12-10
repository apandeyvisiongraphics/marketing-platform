import type { ListValue } from "@platform/shared";
import { isKnownActivityType, type OutputEvent } from "./outputEvents";

// The stats row of the Output dashboard (legacy VIEWR.output head, line 4426), over everyone's output of the period:
// Activities (the server's total), Approved work items, Routine ticks, On time (approved work with a due date finished
// by it) and "Approved, no activity type", counted from the same events as the drill-down (decision 8). The route
// gives approval rates per person only, without the counts behind them, so the team's Approval rate shows "—".
// "Approved, no activity type" is red and opens its work when it is not zero.
export function OutputStats({
  activities,
  events,
  activityTypes,
  onShowUntagged,
}: {
  activities: number;
  events: OutputEvent[];
  activityTypes: ListValue[];
  onShowUntagged: () => void;
}) {
  const work = events.filter((event) => event.periodKey === null);
  const withDueDate = work.filter((event) => event.item.due !== null);
  const onTimeCount = withDueDate.filter((event) => event.day <= event.item.due!).length;
  const untaggedCount = work.filter((event) => !isKnownActivityType(event.item.actType, activityTypes)).length;
  const stats = [
    { label: "Activities", value: String(activities), tone: "ok" },
    { label: "Approved work items", value: String(work.length), tone: "" },
    { label: "Routine ticks", value: String(events.length - work.length), tone: "" },
    { label: "On time", value: withDueDate.length ? `${Math.round((onTimeCount / withDueDate.length) * 100)}%` : "—", tone: "" },
    { label: "Approval rate", value: "—", tone: "" },
  ];
  return (
    <ul className="stats" aria-label="Output stats">
      {stats.map((stat) => (
        <li key={stat.label} className={`stat ${stat.tone}`}>
          <b>{stat.value}</b>
          <span>{stat.label}</span>
        </li>
      ))}
      <li className={`stat ${untaggedCount ? "bad" : ""}`}>
        {untaggedCount ? (
          <button type="button" className="stat-button" onClick={onShowUntagged}>
            <b>{untaggedCount}</b>
            <span>Approved, no activity type</span>
          </button>
        ) : (
          <>
            <b>0</b>
            <span>Approved, no activity type</span>
          </>
        )}
      </li>
    </ul>
  );
}
