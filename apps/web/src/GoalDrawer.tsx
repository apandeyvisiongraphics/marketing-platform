import { useEffect, useRef, useState, type FocusEvent } from "react";
import type { Goal, GoalUpdate, HistoryFeedEntry, Item, ItemDetail, Me, Member, Settings } from "@platform/shared";
import { deleteGoal, fetchHistorySince, updateGoal, updateItem } from "./api";
import { CreateItemModal } from "./CreateItemModal";
import { formatMoment } from "./dates";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { DiscussionSection } from "./DiscussionSection";
import { GoalKpiSection } from "./GoalKpiSection";
import { GoalLinkedWorkSection } from "./GoalLinkedWorkSection";
import { goalStatusLabels } from "./goalLabels";
import { findGoalProgress } from "./goalProgress";
import { listOptions, memberOptions, readCode } from "./options";

// The metric units and directions with their legacy names (legacy goalForm, line 1966).
const metricUnitLabels: Record<Goal["metric"]["unit"], string> = { "#": "Count", $: "Dollars", "%": "Percent", dec: "Score" };
const metricDirectionLabels: Record<Goal["metric"]["dir"], string> = { up: "Higher", down: "Lower" };

// The number fields of the metric, with their labels.
const metricNumberFields = [
  { field: "base", label: "Starting value" },
  { field: "target", label: "Target" },
  { field: "current", label: "Current" },
] as const;

// The whole history of goals starts after this moment, so the feed asked from it has every goal history line.
const historyStart = new Date(0);

// Reads a number field: empty is null (not set), anything else its number.
function readNumber(value: string): number | null {
  return value === "" ? null : Number(value);
}

// Chooses the help text under the progress bar (legacy goalForm, line 1967), matching how the progress is found.
function describeProgressSource(metric: Goal["metric"]): string {
  if (metric.target && metric.current !== null) return "Progress from the metric (starting value to target).";
  if (metric.target) return "Progress from linked projects and tasks until a current value is entered for the metric.";
  return "Progress from linked projects and tasks. Add a target to measure it instead.";
}

// The legacy goal drawer (F16, legacy goalForm, lines 1959-1974, with the shared header, line 1772): every field saves
// on its own when it changes, with "Saves as you go" / "✓ Saved"; the Status buttons; Quarter, Owner and Brand (Strategy
// waits for the Plan, slice 10); "What success looks like"; the Measure fields, each saving only its own metric field,
// with the progress bar and its help text; the linked KPIs (link and unlink with `goals`); linked work with "+ Project / + Routine / + One-off task" and "Link existing
// work…"; the goal's history; and the ⋯ menu with Copy link, Archive and Delete. The goal comes from the Goals page's
// list, which the drawer updates after each save. Everyone may edit; the server decides and a refusal shows its message
// as a toast, after which the fields show the saved values again.
export function GoalDrawer({
  userId,
  me,
  members,
  settings,
  goals,
  goalId,
  goal,
  items,
  onOpenItem,
  onClose,
  onSaved,
  onItemSaved,
  onDeleted,
  showToast,
}: {
  userId: number;
  me: Me;
  members: Member[];
  settings: Settings;
  goals: Goal[];
  goalId: number;
  goal: Goal | undefined;
  items: Item[];
  onOpenItem: (itemId: number) => void;
  onClose: () => void;
  onSaved: (goal: Goal) => void;
  onItemSaved: (item: Item) => void;
  onDeleted: (goalId: number) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  // Counts refusals. Each field is keyed by it, so only a refusal redraws the fields with the saved values;
  // a successful save leaves them, their focus and their caret as they are.
  const [resetCount, setResetCount] = useState(0);
  const [savedFlash, setSavedFlash] = useState<object | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [newItemKind, setNewItemKind] = useState<Item["kind"] | null>(null);
  const [history, setHistory] = useState<HistoryFeedEntry[] | null>(null);
  const [historyError, setHistoryError] = useState("");
  const drawerRef = useRef<HTMLElement>(null);
  // The saves wait in line: the newest one in the queue, how many are still on their way, and whether one was refused.
  const saveQueue = useRef(Promise.resolve());
  const savesOnTheirWay = useRef(0);
  const refusedSinceRedraw = useRef(false);
  // Counts history loads, so only the newest one's answer is shown.
  const newestHistoryLoad = useRef(0);

  // Loads the goal's history when the drawer opens.
  useEffect(() => {
    reloadHistory();
  }, [userId, goalId]);

  // Saves the field being edited before the drawer closes, like the item drawer: Close, Escape, the scrim and Back all
  // change the address, and this blurs the focused field first.
  useEffect(() => {
    // Blurs the focused field when it is inside the drawer.
    function leaveFocusedField() {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && drawerRef.current?.contains(focused)) focused.blur();
    }
    addEventListener("hashchange", leaveFocusedField);
    return () => removeEventListener("hashchange", leaveFocusedField);
  }, []);

  // Escape closes the confirm box or the new work modal, or else the drawer, like the legacy page (legacy line 1455).
  useEffect(() => {
    // Closes the confirm box, the new work modal or the drawer on Escape.
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (deleteConfirmOpen) setDeleteConfirmOpen(false);
      else if (newItemKind) setNewItemKind(null);
      else onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, deleteConfirmOpen, newItemKind]);

  // Shows "✓ Saved" for 2 seconds after a save, then "Saves as you go" again (legacy flash, line 4968).
  useEffect(() => {
    if (!savedFlash) return;
    const timer = setTimeout(() => setSavedFlash(null), 2000);
    return () => clearTimeout(timer);
  }, [savedFlash]);

  // Fetches the goals' history (GET /api/history?type=goals) and keeps this goal's lines, newest first as the server
  // sends them. A failed load shows its error in the History section. Only the newest load is used, so a slow older
  // answer never replaces the history after a later save.
  function reloadHistory() {
    const thisLoad = ++newestHistoryLoad.current;
    fetchHistorySince(userId, historyStart, "goals")
      .then((entries) => {
        if (thisLoad !== newestHistoryLoad.current) return;
        setHistory(entries.filter((entry) => entry.ref.id === goalId));
        setHistoryError("");
      })
      .catch((error: Error) => {
        if (thisLoad === newestHistoryLoad.current) setHistoryError(error.message);
      });
  }

  // Queues one field change behind the saves already on their way, so the server gets them in order.
  // Resolves to the saved goal, or null when it was refused.
  function save(changes: GoalUpdate): Promise<Goal | null> {
    savesOnTheirWay.current++;
    const saved = saveQueue.current.then(() => sendSave(changes));
    saveQueue.current = saved.then(() => undefined);
    return saved;
  }

  // Sends one field change. On success the page shows the saved goal and the history is reloaded for its new line; on
  // refusal the server's message is a toast. Once no save is on its way any more, a refusal redraws the fields from the
  // newest saved goal, so no field ever shows a value older than the server's.
  async function sendSave(changes: GoalUpdate): Promise<Goal | null> {
    let saved: Goal | null = null;
    try {
      saved = await updateGoal(userId, goalId, changes);
      onSaved(saved);
      setSavedFlash({});
      reloadHistory();
    } catch (error) {
      showToast((error as Error).message);
      refusedSinceRedraw.current = true;
    }
    savesOnTheirWay.current--;
    if (savesOnTheirWay.current === 0 && refusedSinceRedraw.current) {
      refusedSinceRedraw.current = false;
      setResetCount((count) => count + 1);
    }
    return saved;
  }

  // Copies the goal's direct link (F49), or shows it to copy by hand, with the legacy toasts (legacy ACT.copylink).
  async function copyLink() {
    setMenuOpen(false);
    const link = `${location.origin}${location.pathname}#goal-${goalId}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast("Link copied");
    } catch {
      showToast(`Copy this link: ${link}`);
    }
  }

  // Archives the goal or restores it from the archive with the legacy toast and its Undo (legacy ACT.archive).
  async function toggleArchive(current: Goal) {
    setMenuOpen(false);
    const archived = !current.archived;
    if (await save({ archived })) showToast(`${archived ? "Archived" : "Restored"} ${current.title}`, () => save({ archived: !archived }));
  }

  // Opens the "Delete this?" confirm box from the menu (legacy ACT.del).
  function askToDelete() {
    setMenuOpen(false);
    setDeleteConfirmOpen(true);
  }

  // Moves the goal to the trash once the saves on their way are done (brief decision 3): the legacy toast shows without
  // Undo, since Restore comes with slice 8, and the drawer closes and the goal leaves the board. A refusal shows the
  // server's message.
  async function moveToTrash(current: Goal) {
    setDeleteConfirmOpen(false);
    await saveQueue.current;
    try {
      await deleteGoal(userId, goalId);
      showToast(`Moved to trash: ${current.title}`);
      onDeleted(goalId);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Links existing work to this goal by saving the item's goal (legacy CHG.linkgoal, line 1975), with the legacy toast.
  // A refusal shows the server's message.
  async function linkItem(current: Goal, itemId: number) {
    try {
      onItemSaved(await updateItem(userId, itemId, { goalId: current.id }));
      showToast(`Linked to goal: ${current.title}`);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Closes the new work modal, puts the new item in the page's list and opens it in the item drawer (legacy newitem).
  function openCreatedItem(created: ItemDetail) {
    setNewItemKind(null);
    onItemSaved(created);
    onOpenItem(created.id);
  }

  // Finds a member's name as the team list shows it, or the given fallback like the legacy mname().
  function findName(memberId: number | null, fallback: string): string {
    return members.find((member) => member.id === memberId)?.name ?? fallback;
  }

  return (
    <>
      <div className="scrim" onClick={deleteConfirmOpen ? () => setDeleteConfirmOpen(false) : onClose} />
      <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label="Edit">
        {!goal && (
          <div className="drawer-head">
            <div className="drawer-bar">
              <span className="drawer-crumb" />
              <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
                ✕
              </button>
            </div>
            <p className="banner" role="alert">
              Goal not found.
            </p>
          </div>
        )}
        {goal && renderGoal(goal)}
      </aside>
      {goal && newItemKind && (
        <CreateItemModal
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          initialKind={newItemKind}
          prefill={{ goalId: String(goal.id) }}
          onCreated={openCreatedItem}
          onClose={() => setNewItemKind(null)}
          showToast={showToast}
        />
      )}
      {goal && deleteConfirmOpen && (
        <DeleteConfirmModal
          heading="Delete this?"
          text="It goes to the trash for 30 days. You can restore it from Settings → Data & backups."
          onDelete={() => moveToTrash(goal)}
          onCancel={() => setDeleteConfirmOpen(false)}
        />
      )}
    </>
  );

  // Draws the goal: header, Status buttons, fields, success text, Measure, linked work, discussion and history.
  function renderGoal(goal: Goal) {
    const { metric } = goal;
    const progress = findGoalProgress(goal, items);
    const quarterIsListed = settings.quarters.some((quarter) => quarter.id === goal.quarter);

    // Saves the trimmed title when it is left changed; an empty title goes back to the saved one.
    function saveTitle(event: FocusEvent<HTMLInputElement>) {
      const title = event.target.value.trim();
      event.target.value = title || goal.title;
      if (title && title !== goal.title) save({ title });
    }

    // Saves "What success looks like" when it is left changed.
    function saveDescription(event: FocusEvent<HTMLTextAreaElement>) {
      if (event.target.value !== goal.desc) save({ desc: event.target.value });
    }

    // Saves the metric name when it is left changed; an empty name clears it.
    function saveMetricName(event: FocusEvent<HTMLInputElement>) {
      const name = readCode(event.target.value);
      if (name !== metric.name) save({ metric: { name } });
    }

    // Saves one metric number when it is left changed, sending only that metric field; an empty field clears it.
    function saveMetricNumber(field: (typeof metricNumberFields)[number]["field"], event: FocusEvent<HTMLInputElement>) {
      const value = readNumber(event.target.value);
      if (value !== metric[field]) save({ metric: { [field]: value } as NonNullable<GoalUpdate["metric"]> });
    }

    return (
      <>
        <div className="drawer-head">
          <div className="drawer-bar">
            <p className="drawer-crumb kicker">
              Goal · {goal.quarter ?? "No quarter"}
              {goal.archived && " · Archived"}
            </p>
            <span className="saved-note" aria-live="polite">
              {savedFlash ? "✓ Saved" : "Saves as you go"}
            </span>
            <div className="menu-anchor">
              <button type="button" className="icon-button" aria-label="More actions" title="More actions" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                ⋯
              </button>
              {menuOpen && (
                <div className="menu" role="menu">
                  <button type="button" role="menuitem" onClick={copyLink}>
                    Copy link
                  </button>
                  <button type="button" role="menuitem" onClick={() => toggleArchive(goal)}>
                    {goal.archived ? "Restore from archive" : "Archive"}
                  </button>
                  <hr />
                  <button type="button" role="menuitem" className="danger" onClick={askToDelete}>
                    Delete (30-day trash)
                  </button>
                </div>
              )}
            </div>
            <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              ✕
            </button>
          </div>
          <div className="drawer-title-row">
            <input key={resetCount} className="drawer-title" type="text" aria-label="Title" defaultValue={goal.title} onBlur={saveTitle} />
          </div>
        </div>
        <div className="drawer-body">
          <section className="drawer-section">
            <h3>Status</h3>
            <div className="button-row" role="group" aria-label="Status">
              {(Object.keys(goalStatusLabels) as Goal["gstatus"][]).map((status) => (
                <button key={status} type="button" aria-pressed={goal.gstatus === status} onClick={() => status !== goal.gstatus && save({ gstatus: status })}>
                  {goalStatusLabels[status]}
                </button>
              ))}
            </div>
          </section>
          <section className="drawer-section">
            <div className="field-grid">
              <label className="field">
                Quarter
                <select key={resetCount} defaultValue={goal.quarter ?? ""} onChange={(event) => save({ quarter: readCode(event.target.value) })}>
                  {goal.quarter === null && <option value="">No quarter</option>}
                  {settings.quarters.map((quarter) => (
                    <option key={quarter.id} value={quarter.id}>
                      {quarter.id}
                      {quarter.archived && " (archived)"}
                    </option>
                  ))}
                  {goal.quarter !== null && !quarterIsListed && <option value={goal.quarter}>{goal.quarter}</option>}
                </select>
              </label>
              <label className="field">
                Owner
                <select
                  key={resetCount}
                  defaultValue={goal.owner ?? ""}
                  onChange={(event) => save({ owner: event.target.value === "" ? null : Number(event.target.value) })}
                >
                  <option value="">No owner</option>
                  {memberOptions(members, goal.owner)}
                </select>
              </label>
              <label className="field">
                Brand
                <select key={resetCount} defaultValue={goal.brand ?? ""} onChange={(event) => save({ brand: readCode(event.target.value) })}>
                  <option value="">All brands</option>
                  {listOptions(settings.brands, goal.brand)}
                </select>
              </label>
            </div>
          </section>
          <section className="drawer-section">
            <label className="field full">
              What success looks like
              <textarea
                key={resetCount}
                defaultValue={goal.desc}
                placeholder="Describe the goal and how we will know it is achieved."
                onBlur={saveDescription}
              />
            </label>
          </section>
          <section className="drawer-section">
            <h3>Measure</h3>
            <div className="field-grid">
              <label className="field">
                Metric
                <input key={resetCount} type="text" defaultValue={metric.name ?? ""} placeholder="e.g. Qualified leads" onBlur={saveMetricName} />
              </label>
              <label className="field">
                Unit
                <select key={resetCount} defaultValue={metric.unit} onChange={(event) => save({ metric: { unit: event.target.value as Goal["metric"]["unit"] } })}>
                  {Object.entries(metricUnitLabels).map(([unit, label]) => (
                    <option key={unit} value={unit}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Better when
                <select key={resetCount} defaultValue={metric.dir} onChange={(event) => save({ metric: { dir: event.target.value as Goal["metric"]["dir"] } })}>
                  {Object.entries(metricDirectionLabels).map(([direction, label]) => (
                    <option key={direction} value={direction}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {metricNumberFields.map(({ field, label }) => (
                <label key={field} className="field">
                  {label}
                  <input
                    key={resetCount}
                    type="number"
                    step="any"
                    defaultValue={metric[field] ?? ""}
                    onBlur={(event) => saveMetricNumber(field, event)}
                  />
                </label>
              ))}
            </div>
            <div className="goal-progress">
              <span id="goal-progress-label">Progress</span>
              <span className="progress-bar" role="progressbar" aria-labelledby="goal-progress-label" aria-valuenow={progress ?? undefined}>
                <i style={{ width: `${progress ?? 0}%` }} />
              </span>
              <span>{progress === null ? "—" : `${progress}%`}</span>
            </div>
            <p className="muted">{describeProgressSource(metric)}</p>
          </section>
          <GoalKpiSection userId={userId} goal={goal} canEdit={me.can.goals} onChangeKpiIds={(kpiIds) => save({ kpiIds })} />
          <GoalLinkedWorkSection goal={goal} items={items} members={members} onNewItem={setNewItemKind} onLinkItem={(itemId) => linkItem(goal, itemId)} />
          <DiscussionSection userId={userId} me={me} members={members} recordRef={{ type: "goals", id: goalId }} showToast={showToast} />
          <details className="history">
            <summary>History ({history?.length ?? 0})</summary>
            {historyError && (
              <p className="banner" role="alert">
                {historyError}
              </p>
            )}
            {!history && !historyError && <p className="muted">Loading…</p>}
            <ul>
              {history?.map((entry) => (
                <li key={entry.id}>
                  <b>{findName(entry.by, "Someone")}</b> · {entry.t} · {formatMoment(entry.at)}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </>
    );
  }
}
