import type { Item, RoutineLogEntry } from "@platform/shared";
import { formatPeriod } from "./dates";
import { routineStateLabels } from "./itemLabels";

// A routine's state for one period.
type RoutineState = RoutineLogEntry["s"];

// Gives a routine's state for a period from its log, "todo" when the period has no entry (legacy rState, line 1317).
export function findRoutineState(item: Item, periodKey: string): RoutineState {
  return item.log.find((entry) => entry.periodKey === periodKey)?.s ?? "todo";
}

// Gives the state a click on a box moves to: to do → done → skipped → to do, and in progress → to do (legacy rcycle, line 1947).
export function findNextRoutineState(state: RoutineState): RoutineState {
  if (state === "todo") return "done";
  if (state === "done") return "skip";
  return "todo";
}

// The mark inside a box: ✓ done, – skipped, … in progress, nothing for to do (legacy routineStrip, line 1934).
export const routineStateMarks: Record<RoutineState, string> = { todo: "", doing: "…", done: "✓", skip: "–" };

// The toast after a tick, "<title> · <short period>: <state>" (legacy rlog, line 1944). It has no Undo (decision 4).
export function describeRoutineTick(item: Item, periodKey: string, state: RoutineState): string {
  return `${item.title} · ${formatPeriod(item.cadence ?? "daily", periodKey, true)}: ${routineStateLabels[state]}`;
}
