import type { Goal, Item } from "@platform/shared";
import { findProgress } from "./itemLabels";

// Keeps a percent between 0 and 100, rounded, like legacy goalProgress.
function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

// Gives the metric progress from base (0 when not set) to target, reversed when lower is better (legacy goalProgress,
// line 1340). A target equal to the base divides by 1, as legacy does.
function findMetricProgress(metric: Goal["metric"], target: number, current: number): number {
  const base = metric.base ?? 0;
  if (metric.dir === "down") return clampPercent(((base - current) / (base - target || 1)) * 100);
  return clampPercent(((current - base) / (target - base || 1)) * 100);
}

// Gives a goal's progress in percent (slice 6 brief, decision 1, legacy goalProgress, line 1337): the metric progress
// when a target and a current value are set, else the average of its linked work that is not archived, not a routine
// and not dropped, done counting 100 and no progress 0. Null when there is neither (shown as "—").
export function findGoalProgress(goal: Goal, items: Item[]): number | null {
  const { target, current } = goal.metric;
  if (target && current !== null) return findMetricProgress(goal.metric, target, current);
  const linkedWork = items.filter((item) => item.goalId === goal.id && !item.archived && item.kind !== "routine" && item.status !== "dropped");
  if (linkedWork.length === 0) return null;
  const total = linkedWork.reduce((sum, item) => sum + (item.status === "done" ? 100 : (findProgress(item) ?? 0)), 0);
  return Math.round(total / linkedWork.length);
}
