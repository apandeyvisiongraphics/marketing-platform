import type { Item, Settings } from "@platform/shared";
import { findTodayStatus } from "./checkinStatus";
import { findIndiaDay, isOverdue } from "./dates";

// The stats row of the Projects page (legacy head, line 2718), counted over every open project, whatever the filters:
// Active projects, On track, At risk, Blocked or late (a blocked or late light, or past its due date), No check-in today,
// Milestone passed (a milestone past its date and not done) and Needs review.
export function ProjectStats({ items, checkinSettings }: { items: Item[]; checkinSettings: Settings["checkin"] }) {
  const today = findIndiaDay();
  const open = items.filter((item) => item.kind === "project" && !item.archived && item.status !== "done" && item.status !== "dropped");
  const milestonePassed = open.filter((item) => item.milestones.some((milestone) => !milestone.done && milestone.date !== null && milestone.date < today)).length;
  const stats = [
    { label: "Active projects", count: open.length, tone: "" },
    { label: "On track", count: open.filter((item) => item.health === "on").length, tone: "ok" },
    { label: "At risk", count: open.filter((item) => item.health === "risk").length, tone: "risk" },
    { label: "Blocked or late", count: open.filter((item) => item.health === "blocked" || item.health === "late" || isOverdue(item)).length, tone: "bad" },
    { label: "No check-in today", count: open.filter((item) => findTodayStatus(item, checkinSettings) === "miss").length, tone: "bad" },
    { label: "Milestone passed", count: milestonePassed, tone: milestonePassed ? "bad" : "" },
    { label: "Needs review", count: open.filter((item) => item.status === "review").length, tone: "info" },
  ];
  return (
    <ul className="stats" aria-label="Project stats">
      {stats.map((stat) => (
        <li key={stat.label} className={`stat ${stat.tone}`}>
          <b>{stat.count}</b>
          <span>{stat.label}</span>
        </li>
      ))}
    </ul>
  );
}
