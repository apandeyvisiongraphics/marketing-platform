import { useState } from "react";
import type { Goal, GoalUpdate, Item, Member, QuarterSetting } from "@platform/shared";
import { updateGoal } from "./api";
import { goalGroupings, otherQuartersKey, type GoalColumn } from "./goalBoard";
import { GoalCard } from "./GoalCard";
import { goalStatusLabels } from "./goalLabels";
import { findGoalProgress } from "./goalProgress";
import { KanbanBoard } from "./KanbanBoard";
import { findQuarterToAdd, planQuarterAction, planQuarterAdd, saveQuarterWrites, type QuarterAction, type QuarterPlan } from "./quarterActions";
import { QuarterColumnMenu } from "./QuarterColumnMenu";

// Builds the PATCH body that puts a goal into a column of the grouping: its quarter, its owner ("" is No owner) or its status.
function buildGoalChange(groupBy: string, columnKey: string): GoalUpdate {
  if (groupBy === "owner") return { owner: columnKey === "" ? null : Number(columnKey) };
  if (groupBy === "status") return { gstatus: columnKey as Goal["gstatus"] };
  return { quarter: columnKey };
}

// Builds the PATCH body that puts back the grouped field a move changed, for Undo.
function buildUndoChange(groupBy: string, goal: Goal): GoalUpdate {
  if (groupBy === "owner") return { owner: goal.owner };
  if (groupBy === "status") return { gstatus: goal.gstatus };
  return { quarter: goal.quarter };
}

// Gives the grouped field's value of a goal as a column key, the form the toast describes.
function findFieldKey(groupBy: string, goal: Goal): string {
  if (groupBy === "owner") return goal.owner === null ? "" : String(goal.owner);
  if (groupBy === "status") return goal.gstatus;
  return goal.quarter ?? "";
}

// The Goals board (F15, legacy VIEWR.goals, lines 2586-2598, and the Owner / Status boards, lines 5250-5260): goal cards
// by quarter, owner or status. A drop saves the goal's quarter, owner or status and shows the toast of items' moves,
// "<title> · <Field>: <old> → <new>", with Undo (legacy moveField, line 1565); a drop on "Other quarters" or inside a
// column changes nothing (brief decision 8). By quarter, each quarter column has "+ Goal" and its column menu, and
// "+ Add <next quarter>" follows the last column; a column change shows its toast with Undo and reloads the settings.
// Everyone may drag and arrange; the server decides and a refusal shows its message and changes nothing.
export function GoalKanbanView({
  userId,
  groupBy,
  columns,
  quarters,
  members,
  items,
  onSaved,
  onAddGoal,
  onQuartersChanged,
  onOpenGoal,
  showToast,
}: {
  userId: number;
  groupBy: string;
  columns: GoalColumn[];
  quarters: QuarterSetting[];
  members: Member[];
  items: Item[];
  onSaved: (goal: Goal) => void;
  onAddGoal: (quarterId: string) => void;
  onQuartersChanged: () => void;
  onOpenGoal: (goalId: number) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [announcement, setAnnouncement] = useState("");
  const fieldLabel = goalGroupings.find((grouping) => grouping.value === groupBy)!.label;
  const isByQuarter = groupBy === "quarter";

  // Describes a grouped value for the toast: the quarter code or "No quarter", the owner's name or "No owner", or the status.
  function describeFieldKey(fieldKey: string): string {
    if (groupBy === "owner") return members.find((member) => String(member.id) === fieldKey)?.name ?? "No owner";
    if (groupBy === "status") return goalStatusLabels[fieldKey as Goal["gstatus"]];
    return fieldKey || "No quarter";
  }

  // Puts a goal's grouped field back after a move; a refusal shows the server's message.
  async function undoMove(goal: Goal) {
    try {
      onSaved(await updateGoal(userId, goal.id, buildUndoChange(groupBy, goal)));
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Saves a drop or key move to another column and shows the toast with Undo; a drop on "Other quarters" or in the same
  // column changes nothing. A refusal shows the server's message.
  async function dropGoal(goal: Goal, fromKey: string, toKey: string) {
    if (fromKey === toKey || toKey === otherQuartersKey) return;
    try {
      onSaved(await updateGoal(userId, goal.id, buildGoalChange(groupBy, toKey)));
      showToast(`${goal.title} · ${fieldLabel}: ${describeFieldKey(findFieldKey(groupBy, goal))} → ${describeFieldKey(toKey)}`, () => undoMove(goal));
      setAnnouncement(`${goal.title} moved to ${columns.find((column) => column.key === toKey)!.label}.`);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Saves the PUTs of a column change and shows the toast, with Undo when the change can be taken back. A refusal sends
  // back what was half saved and shows the server's first message. Either way the quarters are reloaded.
  async function saveQuarterPlan(plan: QuarterPlan) {
    try {
      await saveQuarterWrites(userId, plan.writes, plan.undoWrites);
      showToast(plan.message, plan.undoWrites.length > 0 ? () => undoQuarterPlan(plan) : undefined);
    } catch (error) {
      showToast((error as Error).message);
    } finally {
      onQuartersChanged();
    }
  }

  // Puts the quarters back as they were before a column change; a refusal sends back what was half saved and shows the
  // server's first message. Either way the quarters are reloaded.
  async function undoQuarterPlan(plan: QuarterPlan) {
    try {
      await saveQuarterWrites(userId, plan.undoWrites, plan.writes);
    } catch (error) {
      showToast((error as Error).message);
    } finally {
      onQuartersChanged();
    }
  }

  // Runs a column menu choice; moving the first column left or the last right does nothing.
  function chooseQuarterAction(quarterId: string, action: QuarterAction) {
    const plan = planQuarterAction(quarters, quarterId, action);
    if (plan) saveQuarterPlan(plan);
  }

  // Draws the column menu of a quarter column; "Other quarters" has none.
  function renderQuarterMenu(columnKey: string) {
    const quarter = quarters.find((candidate) => candidate.id === columnKey);
    return quarter && <QuarterColumnMenu quarter={quarter} onChoose={(action) => chooseQuarterAction(quarter.id, action)} />;
  }

  const addQuarterButton = quarters.length > 0 && (
    <div className="kanban-add-column">
      <button type="button" className="btn" onClick={() => saveQuarterPlan(planQuarterAdd(quarters))}>
        + Add {findQuarterToAdd(quarters)}
      </button>
    </div>
  );
  return (
    <>
      <KanbanBoard
        columns={columns}
        boardKey={`gl|${groupBy}`}
        addLabel="Goal"
        emptyText={isByQuarter ? "No goals in this quarter" : "Nothing here yet."}
        canAddTo={(columnKey) => isByQuarter && columnKey !== otherQuartersKey}
        canMove={() => true}
        renderCard={(goal, dragState) => (
          <GoalCard goal={goal} progress={findGoalProgress(goal, items)} members={members} dragState={dragState} onOpen={() => onOpenGoal(goal.id)} />
        )}
        renderColumnMenu={isByQuarter ? (column) => renderQuarterMenu(column.key) : undefined}
        tail={isByQuarter && addQuarterButton}
        onAdd={onAddGoal}
        onDrop={dropGoal}
        onRefused={() => undefined}
      />
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </>
  );
}
