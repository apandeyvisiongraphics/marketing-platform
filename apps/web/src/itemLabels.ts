import type { Item } from "@platform/shared";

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

export const priorityLabels: Record<Item["priority"], string> = { urgent: "Urgent", high: "High", medium: "Medium", low: "Low" };

export const cadenceLabels: Record<NonNullable<Item["cadence"]>, string> = {
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  quarterly: "Quarterly",
};

// The only goal until goals arrive in slice 6 (Q55), with the legacy name.
export const adHocGoalLabel = "Ad hoc / business as usual";
