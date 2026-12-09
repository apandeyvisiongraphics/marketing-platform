import { useEffect, useRef, useState } from "react";
import type { Goal, Item, Me, Member, Prefs, Settings } from "@platform/shared";
import { fetchGoals, fetchItems, fetchMembers, fetchSettings } from "./api";
import { CreateGoalModal } from "./CreateGoalModal";
import { buildGoalBoard, emptyGoalFilters, findShownQuarters, goalGroupings, otherQuartersKey, passesGoalFilters, type GoalFilters } from "./goalBoard";
import { GoalDrawer } from "./GoalDrawer";
import { GoalFilterBar } from "./GoalFilterBar";
import { GoalKanbanView } from "./GoalKanbanView";
import { ItemDrawer } from "./ItemDrawer";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";

// How often the goals and items are fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The legacy Goals page (F15, legacy VIEWR.goals, lines 2573-2598, and the Group by override, lines 5247-5260): the
// header with "Show hidden and archived quarters (<n>)" (pref `gShowHidden`, only when some quarter is hidden or
// archived) and "+ Goal", the toolbar with "Group by" (pref `glBy`, Quarter by default) and the filters, then the board,
// or the empty state when there are no goals at all. Only goals with no brand or the top-bar brand show when one is
// chosen, and progress then counts only linked items of that brand (brief decision 1, legacy withBrand). The goals and items are fetched again every
// 15 seconds; the settings again after each quarter column change.
// The goal an address #goal-<id> names opens in the goal drawer, and an item opened from its linked work (#item-<id>)
// in the item drawer over the board, as on the Pipeline.
export function GoalsPage({
  me,
  brand,
  openGoalId,
  openItemId,
  onOpenItem,
  onCloseDrawer,
  prefs,
  setPref,
}: {
  me: Me;
  brand: string;
  openGoalId: number | null;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseDrawer: () => void;
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
}) {
  const userId = me.user.id;
  const savedGroupBy = readTextPref(prefs, "glBy", "quarter");
  const groupBy = goalGroupings.some((grouping) => grouping.value === savedGroupBy) ? savedGroupBy : "quarter";
  const showHidden = prefs.gShowHidden === true;
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [membersError, setMembersError] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [goalsError, setGoalsError] = useState("");
  const [creatingInQuarter, setCreatingInQuarter] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [filters, setFilters] = useState<GoalFilters>(emptyGoalFilters);
  const newestLoad = useRef(0);

  // Loads the team once, for names and pickers. A late answer for another user is ignored.
  useEffect(() => {
    let cancelled = false;
    fetchMembers(userId)
      .then((loadedMembers) => {
        if (!cancelled) setMembers(loadedMembers);
      })
      .catch((error: Error) => {
        if (!cancelled) setMembersError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Loads the settings (the quarters and brands) when the page opens.
  useEffect(() => {
    reloadSettings();
  }, [userId]);

  // Loads the goals and the items behind their progress now and again every 15 seconds. A failed load shows its error
  // until the next one works. Only the newest load is used, so a slow older answer never replaces a newer save, and none
  // is used after leaving the page.
  useEffect(() => {
    let stopped = false;

    // Fetches the goals and items and clears or shows the error, if this is still the newest load.
    function loadGoals() {
      const thisLoad = ++newestLoad.current;
      Promise.all([fetchGoals(userId), fetchItems(userId)])
        .then(([loadedGoals, loadedItems]) => {
          if (stopped || thisLoad !== newestLoad.current) return;
          setGoals(loadedGoals);
          setItems(loadedItems);
          setGoalsError("");
        })
        .catch((error: Error) => {
          if (!stopped && thisLoad === newestLoad.current) setGoalsError(error.message);
        });
    }
    loadGoals();
    const refreshTimer = setInterval(loadGoals, refreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId]);

  // Fetches the settings, again after a quarter column change so the board shows the saved columns. A failed load shows
  // its error until the next settings load works.
  function reloadSettings() {
    fetchSettings(userId)
      .then((loadedSettings) => {
        setSettings(loadedSettings);
        setSettingsError("");
      })
      .catch((error: Error) => setSettingsError(error.message));
  }

  // Puts a goal the board saved or the modal created into the list, so its card shows it at once.
  // A load already on its way was asked for before this save, so its answer is ignored.
  function showSavedGoal(saved: Goal) {
    newestLoad.current++;
    setGoals((current) => {
      const list = current ?? [];
      return list.some((goal) => goal.id === saved.id) ? list.map((goal) => (goal.id === saved.id ? saved : goal)) : [...list, saved];
    });
  }

  // Closes the modal, shows the new goal on the board and opens it in the goal drawer (legacy ACT['ng-go'], line 2034).
  function showCreatedGoal(created: Goal) {
    setCreatingInQuarter(null);
    showSavedGoal(created);
    openGoal(created.id);
  }

  // Opens a goal in the drawer by putting it in the address (legacy hash #goal-<id>, line 1745).
  function openGoal(goalId: number) {
    location.hash = `goal-${goalId}`;
  }

  // Takes a goal moved to the trash off the board and closes its drawer.
  function removeDeletedGoal(goalId: number) {
    newestLoad.current++;
    setGoals((current) => current && current.filter((goal) => goal.id !== goalId));
    onCloseDrawer();
  }

  // Puts an item the goal drawer linked or created, or the item drawer saved, into the items behind progress and
  // linked work, so they show it at once. A load already on its way was asked for before this save, so it is ignored.
  function showSavedItem(saved: Item) {
    newestLoad.current++;
    setItems((current) => (current.some((item) => item.id === saved.id) ? current.map((item) => (item.id === saved.id ? saved : item)) : [...current, saved]));
  }

  // Takes an item moved to the trash out of the items behind progress and linked work, and closes its drawer.
  function removeDeletedItem(itemId: number) {
    newestLoad.current++;
    setItems((current) => current.filter((item) => item.id !== itemId));
    onCloseDrawer();
  }

  // Opens the "New goal" modal on a quarter column's quarter, or else the first shown quarter (legacy ACT.newgoal, line 2028).
  function openNewGoal(quarterId: string) {
    const firstVisible = settings!.quarters.find((quarter) => !quarter.hidden && !quarter.archived);
    const firstOpen = settings!.quarters.find((quarter) => !quarter.archived);
    setCreatingInQuarter(quarterId && quarterId !== otherQuartersKey ? quarterId : (firstVisible ?? firstOpen)?.id ?? "");
  }

  // Shows a message in the toast, with Undo when the change can be taken back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  const loadError = membersError || settingsError || goalsError;
  const isReady = goals !== null && members !== null && settings !== null;
  const brandItems = items.filter((item) => !brand || item.brand === brand);
  const hiddenQuarterCount = settings ? settings.quarters.filter((quarter) => quarter.hidden || quarter.archived).length : 0;
  const shownQuarters = settings ? findShownQuarters(settings.quarters, showHidden) : [];
  const listed = isReady ? goals.filter((goal) => passesGoalFilters(goal, filters, brand)) : [];
  const columns = isReady ? buildGoalBoard(listed, groupBy, shownQuarters, members) : [];
  const headerActions = isReady && (
    <>
      {hiddenQuarterCount > 0 && (
        <button type="button" className="chip" aria-pressed={showHidden} onClick={() => setPref("gShowHidden", !showHidden)}>
          Show hidden and archived quarters ({hiddenQuarterCount})
        </button>
      )}
      <button type="button" className="btn primary" onClick={() => openNewGoal("")}>
        + Goal
      </button>
    </>
  );
  return (
    <section>
      <PageHeader
        kicker="Goals"
        title="Marketing goals by quarter"
        subtitle="Drag a goal to move it to another quarter. Open a goal to see the projects, routines and tasks behind it."
        actions={headerActions}
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isReady && (
        <div className="chips toolbar">
          <label className="kanban-group-by">
            Group by
            <select aria-label="Group by" value={groupBy} onChange={(event) => setPref("glBy", event.target.value)}>
              {goalGroupings.map((grouping) => (
                <option key={grouping.value} value={grouping.value}>
                  {grouping.label}
                </option>
              ))}
            </select>
          </label>
          <GoalFilterBar filters={filters} onChange={setFilters} members={members} settings={settings} />
        </div>
      )}
      {isReady && goals.length === 0 && (
        <div className="empty-state">
          <h3>No goals yet</h3>
          <p>Add the marketing team's goals for each quarter. Then open a goal to add the projects and routines that deliver it.</p>
          <button type="button" className="btn primary" onClick={() => openNewGoal("")}>
            + Add the first goal
          </button>
        </div>
      )}
      {isReady && goals.length > 0 && (
        <GoalKanbanView
          userId={userId}
          groupBy={groupBy}
          columns={columns}
          quarters={settings.quarters}
          members={members}
          items={brandItems}
          onSaved={showSavedGoal}
          onAddGoal={openNewGoal}
          onQuartersChanged={reloadSettings}
          onOpenGoal={openGoal}
          showToast={showToast}
        />
      )}
      {/* One drawer per goal: a save that answers after another goal opened lands on the old drawer. */}
      {isReady && openGoalId !== null && (
        <GoalDrawer
          key={openGoalId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          goalId={openGoalId}
          goal={goals.find((goal) => goal.id === openGoalId)}
          items={brandItems}
          onOpenItem={onOpenItem}
          onClose={onCloseDrawer}
          onSaved={showSavedGoal}
          onItemSaved={showSavedItem}
          onDeleted={removeDeletedGoal}
          showToast={showToast}
        />
      )}
      {isReady && openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          itemId={openItemId}
          stepItemIds={[]}
          onOpenItem={onOpenItem}
          onClose={onCloseDrawer}
          onSaved={showSavedItem}
          onDeleted={removeDeletedItem}
          showToast={showToast}
        />
      )}
      {isReady && creatingInQuarter !== null && (
        <CreateGoalModal
          userId={userId}
          ownMemberId={me.memberId!}
          members={members}
          quarters={settings.quarters}
          startQuarter={creatingInQuarter}
          onCreated={showCreatedGoal}
          onClose={() => setCreatingInQuarter(null)}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
