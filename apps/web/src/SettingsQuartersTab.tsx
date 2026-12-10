import { useEffect, useState } from "react";
import type { Goal, Me, QuarterSetting } from "@platform/shared";
import { fetchGoals } from "./api";
import { pluralize } from "./checkinStatus";
import { planQuarterAction, planQuarterAdd, saveQuarterWrites, type QuarterPlan } from "./quarterActions";

// The Quarters tab of Settings (F44, legacy setQuarters, line 3116): a row per quarter with its code, "<n> goals",
// Archived or Hidden, "Show" / "Hide" and "Archive" / "Restore", and "+ Add next quarter" (the quarter after the highest
// code, as on the Goals board). Goal editors arrange quarters (SPEC:74); others see the rows without buttons.
export function SettingsQuartersTab({
  me,
  quarters,
  onSave,
}: {
  me: Me;
  quarters: QuarterSetting[];
  onSave: (save: () => Promise<unknown>, message?: string, undo?: () => void) => void;
}) {
  const userId = me.user.id;
  const canEdit = me.can.goals;
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [goalsError, setGoalsError] = useState("");

  // Loads the goals once, to count the goals of each quarter.
  useEffect(() => {
    fetchGoals(userId)
      .then(setGoals)
      .catch((error: Error) => setGoalsError(error.message));
  }, [userId]);

  // Saves a quarter change and offers Undo when it can be taken back (legacy qcol); Undo saves the opposite change.
  function savePlan(plan: QuarterPlan) {
    const undo = plan.undoWrites.length > 0 ? () => onSave(() => saveQuarterWrites(userId, plan.undoWrites, plan.writes)) : undefined;
    onSave(() => saveQuarterWrites(userId, plan.writes, plan.undoWrites), plan.message, undo);
  }

  return (
    <section className="panel settings-panel" aria-label="Quarters">
      <h3 className="panel-heading">Quarters (Goals columns)</h3>
      {goalsError && (
        <p className="banner" role="alert">
          {goalsError}
        </p>
      )}
      <div className="settings-list">
        {quarters.map((quarter) => (
          <div key={quarter.id} className={quarter.hidden || quarter.archived ? "settings-row hidden-value" : "settings-row"}>
            <b className="settings-quarter">{quarter.id}</b>
            <span className="tag">{goals ? pluralize(goals.filter((goal) => goal.quarter === quarter.id).length, "goal") : "…"}</span>
            {quarter.archived ? <span className="tag line">Archived</span> : quarter.hidden && <span className="tag line">Hidden</span>}
            {canEdit && (
              <>
                <button type="button" className="link-button" onClick={() => savePlan(planQuarterAction(quarters, quarter.id, "hide")!)}>
                  {quarter.hidden ? "Show" : "Hide"}
                </button>
                <button type="button" className="link-button" onClick={() => savePlan(planQuarterAction(quarters, quarter.id, "archive")!)}>
                  {quarter.archived ? "Restore" : "Archive"}
                </button>
              </>
            )}
          </div>
        ))}
      </div>
      {canEdit && quarters.length > 0 && (
        <div className="add-row settings-add-row">
          <button type="button" className="btn sm" onClick={() => savePlan(planQuarterAdd(quarters))}>
            + Add next quarter
          </button>
        </div>
      )}
    </section>
  );
}
