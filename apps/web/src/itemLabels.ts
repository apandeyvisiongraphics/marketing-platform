import type { Health, Item, RoutineLogEntry } from "@platform/shared";
import { isOverdue } from "./dates";

// The legacy names of the item kinds, statuses, priorities and cadences (legacy lines 1075-1082).
export const kindLabels: Record<Item["kind"], string> = { routine: "Routine", task: "One-off task", project: "Project" };

export const statusLabels: Record<Item["status"], string> = {
  todo: "Assigned",
  doing: "In progress",
  waiting: "Waiting / blocked",
  review: "Submitted for review",
  revise: "Revision required",
  done: "Approved & closed",
  dropped: "Dropped",
};

// The content stages and their legacy labels, in the legacy order (legacy CSTAGE, line 3404).
export const contentStageLabels: Record<NonNullable<Item["cstage"]>, string> = {
  planned: "Planned",
  inprogress: "In progress",
  submitted: "Submitted",
  revise: "Revision required",
  approved: "Approved",
  published: "Published",
};

// The status lights of a check-in and their legacy names, in the legacy order (legacy HEALTH, line 1076).
export const healthLabels: Record<Health, string> = { on: "On track", risk: "At risk", blocked: "Blocked", late: "Late" };

export const priorityLabels: Record<Item["priority"], string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

export const cadenceLabels: Record<NonNullable<Item["cadence"]>, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
};

// The only goal until goals arrive in slice 6 (Q55), with the legacy name.
export const adHocGoalLabel = "Ad hoc / business as usual";

// Counts items the legacy way, "1 item" or "3 items" (legacy plural, line 1188).
export function countItems(count: number): string {
  return `${count} ${count === 1 ? "item" : "items"}`;
}

// A routine's states for one period and their legacy names, in the legacy order (legacy RSTATE, line 1081).
export const routineStateLabels: Record<RoutineLogEntry["s"], string> = { todo: "To do", doing: "In progress", done: "Done", skip: "Skipped" };

// Gives the colour bar class of a row from the item's health (legacy hcls, line 1326): closed work is blue,
// blocked, late or overdue work red, at-risk amber, on-track green, and the rest grey.
export function findHealthClass(item: Item): string {
  if (item.status === "done") return "health-done";
  if (item.health === "blocked" || item.health === "late" || isOverdue(item)) return "health-late";
  if (item.health === "risk") return "health-risk";
  if (item.health === "on") return "health-on";
  return "health-none";
}

// Gives the percent done from the milestones of a project, else the sub-tasks, else 100 when done (legacy progress, line 1319).
export function findProgress(item: Item): number | null {
  const parts = item.kind === "project" && item.milestones.length > 0 ? item.milestones : item.subtasks;
  if (parts.length > 0) return Math.round((parts.filter((part) => part.done).length / parts.length) * 100);
  return item.status === "done" ? 100 : null;
}

// Tells whether a status closes the work: Done or Dropped (legacy isOpen, line 1314).
export function isClosedStatus(status: Item["status"]): boolean {
  return status === "done" || status === "dropped";
}
