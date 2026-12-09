import type { Goal, Item } from "@platform/shared";

// The legacy name of the "_adhoc" goal choice (legacy goalOpts, line 1995).
export const adHocGoalLabel = "Ad hoc / business as usual";

// Lists the goals that pickers and Goal groupings offer: not archived, in their board order (legacy goalOpts, line 1995,
// and goalCols, line 1564).
function findPickableGoals(goals: Goal[]): Goal[] {
  return goals.filter((goal) => !goal.archived).sort((first, second) => first.order - second.order);
}

// Lists one group per goal for the Goal groupings (Kanban columns, Scorecard rows): the pickable goals titled as such,
// then each archived, deleted or unknown goal that some item still links to, named with findGoalName, so that work
// stays under its own goal.
export function listGoalGroups(goals: Goal[], items: Item[]): { key: string; label: string }[] {
  const pickable = findPickableGoals(goals).map((goal) => ({ key: String(goal.id), label: goal.title }));
  const otherGoalIds = new Set(items.flatMap((item) => (typeof item.goalId === "number" ? [item.goalId] : [])));
  for (const group of pickable) otherGoalIds.delete(Number(group.key));
  const others = [...otherGoalIds].map((goalId) => ({ key: String(goalId), label: findGoalName(goals, goalId) }));
  return [...pickable, ...others];
}

// Names the goal set on a record (legacy gName, line 3762): Ad hoc, the goal's title, "Goal <id>" when the goal is
// deleted or unknown, or "No goal" when none is set.
export function findGoalName(goals: Goal[], goalId: Item["goalId"]): string {
  if (goalId === null) return "No goal";
  if (goalId === "_adhoc") return adHocGoalLabel;
  return goals.find((goal) => goal.id === goalId)?.title ?? `Goal ${goalId}`;
}

// Reads a goal select's value: "" is no goal, "_adhoc" is Ad hoc, anything else is a goal id.
export function readGoalId(value: string): Item["goalId"] {
  if (value === "") return null;
  return value === "_adhoc" ? "_adhoc" : Number(value);
}

// Labels a goal in a picker as "<title> · <quarter code>" (legacy goalOpts; the quarter shows as its code, decision 5).
function formatGoalOption(goal: Goal): string {
  return goal.quarter ? `${goal.title} · ${goal.quarter}` : goal.title;
}

// Lists the goal choices that follow the caller's own empty choice: Ad hoc, then the pickable goals, then the current
// goal when it is archived, deleted or unknown, so the select never loses the value the record has. Each goal select
// carries aria-label="Goal", so the goal titles in its options never become part of its label's text.
export function goalOptions(goals: Goal[], current: Item["goalId"]) {
  const pickable = findPickableGoals(goals);
  const currentIsHidden = typeof current === "number" && !pickable.some((goal) => goal.id === current);
  return (
    <>
      <option value="_adhoc">{adHocGoalLabel}</option>
      {pickable.map((goal) => (
        <option key={goal.id} value={goal.id}>
          {formatGoalOption(goal)}
        </option>
      ))}
      {currentIsHidden && <option value={current}>{findGoalName(goals, current)}</option>}
    </>
  );
}
