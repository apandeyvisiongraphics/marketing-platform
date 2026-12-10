import { useEffect, useRef, useState } from "react";
import type { Goal, Item, ItemBulkUpdate, ItemDetail, Me, Member, Prefs, Settings } from "@platform/shared";
import { BulkEditModal } from "./BulkEditModal";
import { BulkSelectionBar } from "./BulkSelectionBar";
import { bulkUpdateItems, fetchGoals, fetchItems, fetchMembers, fetchSettings } from "./api";
import { CreateItemModal, type ItemPrefill } from "./CreateItemModal";
import { FilterBar } from "./FilterBar";
import { ItemDrawer } from "./ItemDrawer";
import { countItems } from "./itemLabels";
import { isListed, passesFilters, type ItemFilters } from "./itemFilters";
import { ItemListTable, sortListItems } from "./ItemListTable";
import { buildKanbanBoard } from "./kanbanColumns";
import { KanbanView } from "./KanbanView";
import { PageHeader } from "./PageHeader";
import { ProjectScorecard } from "./ProjectScorecard";
import { ProjectStats } from "./ProjectStats";
import { ProjectTimeline } from "./ProjectTimeline";
import { RoutineChecklist } from "./RoutineChecklist";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";
import { useRoutineTick } from "./useRoutineTick";
import { ViewSwitch } from "./ViewSwitch";

// How often the list is fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The legacy views of each page (legacy lines 2668 and 2721), in the legacy order.
const workPlanViews = [
  { value: "kanban", label: "Kanban" },
  { value: "matrix", label: "Checklist" },
  { value: "list", label: "List" },
];
const projectViews = [
  { value: "timeline", label: "Timeline" },
  { value: "kanban", label: "Kanban" },
  { value: "score", label: "Scorecard" },
  { value: "list", label: "List" },
];

// The Work plan (routines and one-off tasks) or Projects page (F9, F10): the Work plan's Kanban (its default), Checklist
// or List view, or the Projects stats row and Timeline (its default), Kanban, Scorecard or List view; the filters,
// the create buttons, and the drawer, whose ‹ › follow the shown board or list order.
// The List view ticks rows for bulk edit and bulk Mark done (F30); changing the brand clears the ticks.
// The list is fetched again every 15 seconds. The filters start as startFilters (Home's "Open tasks" sets Kind).
export function ItemListPage({
  me,
  isProjects,
  startFilters,
  openItemId,
  onOpenItem,
  onCloseItem,
  brand,
  prefs,
  setPref,
}: {
  me: Me;
  isProjects: boolean;
  startFilters: ItemFilters;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseItem: () => void;
  brand: string;
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
}) {
  const userId = me.user.id;
  const prefsKey = isProjects ? "pj" : "wp";
  const sortKey = readTextPref(prefs, `${prefsKey}Sort`, "");
  const sortDirection = readTextPref(prefs, `${prefsKey}Dir`, "asc");
  const defaultView = isProjects ? "timeline" : "kanban";
  const savedView = readTextPref(prefs, `${prefsKey}View`, defaultView);
  const currentView = (isProjects ? projectViews : workPlanViews).some((view) => view.value === savedView) ? savedView : defaultView;
  const [items, setItems] = useState<Item[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [newItem, setNewItem] = useState<{ kind: Item["kind"]; prefill: ItemPrefill } | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [filters, setFilters] = useState<ItemFilters>(startFilters);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  const [markingDone, setMarkingDone] = useState(false);
  const newestLoad = useRef(0);
  const tickRoutine = useRoutineTick(me, setItems, newestLoad, showToast);

  // Loads the team, the settings lists and the goals once, for names, pickers and goal groupings. A late answer for
  // another user is ignored.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMembers(userId), fetchSettings(userId), fetchGoals(userId)])
      .then(([loadedMembers, loadedSettings, loadedGoals]) => {
        if (cancelled) return;
        setMembers(loadedMembers);
        setSettings(loadedSettings);
        setGoals(loadedGoals);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Clears the ticked rows when the top bar brand changes, like legacy (legacy line 3904).
  useEffect(() => {
    setSelectedIds(new Set());
  }, [brand]);

  // Loads the items now and again every 15 seconds. A failed load shows its error until the next one works.
  // Only the newest load is used, so a slow older answer never replaces a newer list or a newer save,
  // and none is used after leaving the page.
  useEffect(() => {
    let stopped = false;

    // Fetches the items and clears or shows the error, if this is still the newest load.
    function loadItems() {
      const thisLoad = ++newestLoad.current;
      fetchItems(userId)
        .then((loadedItems) => {
          if (stopped || thisLoad !== newestLoad.current) return;
          setItems(loadedItems);
          setLoadError("");
        })
        .catch((error: Error) => {
          if (!stopped && thisLoad === newestLoad.current) setLoadError(error.message);
        });
    }
    loadItems();
    const refreshTimer = setInterval(loadItems, refreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId]);

  // Puts an item the drawer saved or the modal created into the list, so the row shows it at once.
  // A list load already on its way was asked for before this save, so its answer is ignored.
  function showSavedItem(saved: Item) {
    newestLoad.current++;
    setItems((current) => {
      const list = current ?? [];
      return list.some((item) => item.id === saved.id) ? list.map((item) => (item.id === saved.id ? saved : item)) : [...list, saved];
    });
  }

  // Takes an item the drawer moved to the trash out of the list and closes the drawer.
  // A list load already on its way was asked for before the deletion, so its answer is ignored.
  function removeDeletedItem(deletedId: number) {
    newestLoad.current++;
    setItems((current) => (current ?? []).filter((item) => item.id !== deletedId));
    onCloseItem();
  }

  // Closes the modal and opens the new item in the drawer, like "Create and open".
  function openCreatedItem(created: ItemDetail) {
    setNewItem(null);
    showSavedItem(created);
    onOpenItem(created.id);
  }

  // Shows a message in the toast, with Undo when the drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Ticks or clears one List row.
  function toggleSelectedItem(itemId: number) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(itemId)) next.delete(itemId);
      else next.add(itemId);
      return next;
    });
  }

  // Ticks every shown List row, or clears every tick (legacy ACT.selall, line 2619).
  function toggleAllItems(selectAll: boolean) {
    setSelectedIds(new Set(selectAll ? sortedListed.map((item) => item.id) : []));
  }

  // Sends one bulk change for the ticked rows. On success it clears the ticks, shows the toast built from the number
  // of items changed, and loads the items again. A refusal shows the server's text as a toast. Answers whether it worked.
  async function sendBulkUpdate(changes: ItemBulkUpdate["changes"], describeResult: (updatedCount: number) => string) {
    try {
      const result = await bulkUpdateItems(userId, { ids: selectedItems.map((item) => item.id), changes });
      setSelectedIds(new Set());
      showToast(describeResult(result.updated.length));
      reloadItems();
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Fetches the items again after a bulk change. A load already on its way was asked for before it, so it is ignored.
  function reloadItems() {
    const thisLoad = ++newestLoad.current;
    fetchItems(userId)
      .then((loadedItems) => {
        if (thisLoad === newestLoad.current) setItems(loadedItems);
      })
      .catch((error: Error) => {
        if (thisLoad === newestLoad.current) setLoadError(error.message);
      });
  }

  // Applies the modal's changes and closes it when the server took them (legacy ACT.bulkgo, line 2636). No Undo (decision 4).
  async function applyBulkEdit(changes: ItemBulkUpdate["changes"]) {
    const applied = await sendBulkUpdate(changes, (updatedCount) => `Updated ${countItems(updatedCount)}`);
    if (applied) setBulkEditOpen(false);
    return applied;
  }

  // Marks the ticked work done; the server skips routines (legacy ACT.bulkdone, line 2621). No Undo (decision 4).
  // The button stays disabled until the server answers.
  async function markSelectedDone() {
    setMarkingDone(true);
    await sendBulkUpdate({ status: "done" }, (updatedCount) => `${countItems(updatedCount)} marked done`);
    setMarkingDone(false);
  }

  // Sorts by a List column: ascending first, then flips the direction on each click of the same column (legacy ACT.sortby, line 2617).
  function sortBy(columnKey: string) {
    if (sortKey === columnKey) {
      setPref(`${prefsKey}Dir`, sortDirection === "asc" ? "desc" : "asc");
      return;
    }
    setPref(`${prefsKey}Sort`, columnKey);
    setPref(`${prefsKey}Dir`, "asc");
  }

  const brandItems = (items ?? []).filter((item) => !brand || item.brand === brand);
  const hasAnyOfKind = brandItems.some((item) => isProjects === (item.kind === "project"));
  const isReady = items !== null && members !== null && settings !== null && goals !== null;
  const listed = isReady
    ? brandItems.filter((item) => isListed(item, isProjects, filters.showDone) && passesFilters(item, filters, me.memberId!, members, settings))
    : [];
  const sortedListed = isReady ? sortListItems(listed, isProjects, members, settings, goals, sortKey, sortDirection) : [];
  const initiativeCodes = [...new Set(brandItems.flatMap((item) => (item.initId ? [item.initId] : [])))].sort();
  const board = isReady ? buildKanbanBoard(listed, isProjects, prefs, members, settings, goals, initiativeCodes) : null;
  const selectedItems = sortedListed.filter((item) => selectedIds.has(item.id));
  const stepItems = currentView === "kanban" && board ? board.columns.flatMap((column) => column.items) : sortedListed;
  return (
    <section>
      <PageHeader
        kicker={isProjects ? "One-time work with milestones" : "Ongoing and one-off work"}
        title={isProjects ? "Projects" : "Work plan"}
        subtitle={
          isProjects
            ? "Drag milestone dots on the Timeline to move dates. Click a dot to rename it or mark it done. Click an empty spot on a row to add a milestone there."
            : "Routines repeat daily, weekly, monthly or quarterly and reset each period. One-off tasks come from the pipeline or the team."
        }
        actions={
          isReady &&
          (isProjects ? (
            <button type="button" className="btn primary" onClick={() => setNewItem({ kind: "project", prefill: {} })}>
              + Project
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => setNewItem({ kind: "task", prefill: {} })}>
                + Task
              </button>
              <button type="button" className="btn primary" onClick={() => setNewItem({ kind: "routine", prefill: {} })}>
                + Routine
              </button>
            </>
          ))
        }
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isReady && isProjects && hasAnyOfKind && <ProjectStats items={brandItems} checkinSettings={settings.checkin} />}
      {isReady && !hasAnyOfKind && (
        <div className="empty-state">
          <h3>{isProjects ? "No projects yet" : "No routines or tasks yet"}</h3>
          <p>
            {isProjects
              ? "Projects are one-time pieces of work with milestones, like a website launch or a video."
              : "Add the work the team does every day, week and month: social posting, SEO checks, ads reviews, reporting."}
          </p>
        </div>
      )}
      {isReady && hasAnyOfKind && (
        <>
          <div className="chips toolbar">
            <ViewSwitch
              views={isProjects ? projectViews : workPlanViews}
              currentView={currentView}
              onChange={(view) => setPref(`${prefsKey}View`, view)}
            />
            <FilterBar
              filters={filters}
              onChange={setFilters}
              page={isProjects ? "projects" : "workPlan"}
              members={members}
              settings={settings}
              goals={goals}
              initiativeCodes={initiativeCodes}
            />
          </div>
          {currentView === "timeline" && (
            <ProjectTimeline
              me={me}
              projects={listed}
              members={members}
              settings={settings}
              goals={goals}
              group={readTextPref(prefs, "pjGroup", "none")}
              zoom={readTextPref(prefs, "pjZoom", "month")}
              setPref={setPref}
              onOpenItem={onOpenItem}
              onSaved={showSavedItem}
              showToast={showToast}
            />
          )}
          {currentView === "score" && (
            <ProjectScorecard
              projects={listed}
              members={members}
              settings={settings}
              goals={goals}
              rowDimension={readTextPref(prefs, "pjRows", "owner")}
              columnDimension={readTextPref(prefs, "pjCols", "health")}
              setPref={setPref}
              onOpenItem={onOpenItem}
            />
          )}
          {currentView === "kanban" && (
            <KanbanView
              me={me}
              isProjects={isProjects}
              groupBy={board!.groupBy}
              boardKey={board!.boardKey}
              columns={board!.columns}
              prefs={prefs}
              setPref={setPref}
              members={members}
              allItems={items}
              onOpenItem={onOpenItem}
              onSaved={showSavedItem}
              onTickRoutine={tickRoutine}
              onNewItem={(kind, prefill) => setNewItem({ kind, prefill })}
              showToast={showToast}
            />
          )}
          {currentView === "matrix" && (
            <RoutineChecklist
              routines={listed.filter((item) => item.kind === "routine")}
              members={members}
              me={me}
              workDays={settings.checkin.days}
              onTick={tickRoutine}
            />
          )}
          {currentView === "list" && selectedItems.length > 0 && (
            <BulkSelectionBar
              selectedCount={selectedItems.length}
              canApprove={me.can.approve}
              onBulkEdit={() => setBulkEditOpen(true)}
              onMarkDone={markSelectedDone}
              markingDone={markingDone}
              onClear={() => setSelectedIds(new Set())}
            />
          )}
          {currentView === "list" && (
            <ItemListTable
              items={sortedListed}
              isProjects={isProjects}
              members={members}
              settings={settings}
              goals={goals}
              sortKey={sortKey}
              sortDirection={sortDirection}
              onSort={sortBy}
              onOpenItem={onOpenItem}
              selectedIds={selectedIds}
              onToggleItem={toggleSelectedItem}
              onToggleAll={toggleAllItems}
            />
          )}
        </>
      )}
      {isReady && newItem && (
        <CreateItemModal
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          initialKind={newItem.kind}
          prefill={newItem.prefill}
          onCreated={openCreatedItem}
          onClose={() => setNewItem(null)}
          showToast={showToast}
        />
      )}
      {isReady && bulkEditOpen && selectedItems.length > 0 && (
        <BulkEditModal
          selectedCount={selectedItems.length}
          members={members}
          settings={settings}
          goals={goals}
          onApply={applyBulkEdit}
          onClose={() => setBulkEditOpen(false)}
          showToast={showToast}
        />
      )}
      {/* One drawer per item: a save that answers after ‹ › lands on the old drawer, never on the next item. */}
      {isReady && openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          itemId={openItemId}
          stepItemIds={stepItems.map((item) => item.id)}
          onOpenItem={onOpenItem}
          onClose={onCloseItem}
          onSaved={showSavedItem}
          onDeleted={removeDeletedItem}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
