import type { Health, Item, RoutineLogEntry } from "@platform/shared";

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

// A routine's states for one period and their legacy names, in the legacy order (legacy RSTATE, line 1081).
export const routineStateLabels: Record<RoutineLogEntry["s"], string> = { todo: "To do", doing: "In progress", done: "Done", skip: "Skipped" };
