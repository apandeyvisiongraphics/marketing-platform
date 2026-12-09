import { useEffect, useRef, useState } from "react";
import type { Item, ItemDetail, Me, Member, Prefs, RoutineLogEntry, Settings } from "@platform/shared";
import { fetchItems, fetchMembers, fetchSettings, saveRoutineLog } from "./api";
import { CreateItemModal } from "./CreateItemModal";
import { FilterBar } from "./FilterBar";
import { ItemDrawer } from "./ItemDrawer";
import { emptyFilters, isListed, passesFilters, type ItemFilters } from "./itemFilters";
import { ItemListTable, sortListItems } from "./ItemListTable";
import { PageHeader } from "./PageHeader";
import { RoutineChecklist } from "./RoutineChecklist";
import { describeRoutineTick } from "./routineLog";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";
import { ViewSwitch } from "./ViewSwitch";

// How often the list is fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The legacy views of each page (legacy lines 2668 and 2721), in the legacy order.
const workPlanViews = [
  { value: "kanban", label: "Kanban" },
  { value: "matrix", label: "Checklist" },
  { value: "list", label: "List" },
];
// The views built so far on each page.
const workPlanBuiltViews = ["matrix", "list"];
const projectBuiltViews = ["list"];
const projectViews = [
  { value: "timeline", label: "Timeline" },
  { value: "kanban", label: "Kanban" },
  { value: "score", label: "Scorecard" },
  { value: "list", label: "List" },
];

// The Work plan (routines and one-off tasks) or Projects page in its basic List view (part of F9, slice 2a):
// title, owner, status and due date, a create button, and a click on a row opens the drawer.
// The list is fetched again every 15 seconds.
export function ItemListPage({
  me,
  isProjects,
  openItemId,
  onOpenItem,
  onCloseItem,
  brand,
  prefs,
  setPref,
}: {
  me: Me;
  isProjects: boolean;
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
  const savedView = readTextPref(prefs, `${prefsKey}View`, "list");
  const currentView = (isProjects ? projectBuiltViews : workPlanBuiltViews).includes(savedView) ? savedView : "list";
  const [items, setItems] = useState<Item[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [newItemKind, setNewItemKind] = useState<Item["kind"] | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [filters, setFilters] = useState<ItemFilters>(emptyFilters);
  const newestLoad = useRef(0);

  // Loads the team and the settings lists once, for names and pickers. A late answer for another user is ignored.
  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchMembers(userId), fetchSettings(userId)])
      .then(([loadedMembers, loadedSettings]) => {
        if (cancelled) return;
        setMembers(loadedMembers);
        setSettings(loadedSettings);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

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
    setNewItemKind(null);
    showSavedItem(created);
    onOpenItem(created.id);
  }

  // Shows a message in the toast, with Undo when the drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Puts a routine's log entry for a period into the list, replacing the entry it had for that period.
  // A list load already on its way was asked for before this change, so its answer is ignored.
  function showLogEntry(itemId: number, entry: RoutineLogEntry) {
    newestLoad.current++;
    setItems((current) =>
      (current ?? []).map((item) =>
        item.id === itemId ? { ...item, log: [...item.log.filter((old) => old.periodKey !== entry.periodKey), entry] } : item,
      ),
    );
  }

  // Takes a routine's entry for one period off the list, so a refused first tick shows the box as it was.
  function removeLogEntry(itemId: number, periodKey: string) {
    setItems((current) =>
      (current ?? []).map((item) => (item.id === itemId ? { ...item, log: item.log.filter((old) => old.periodKey !== periodKey) } : item)),
    );
  }

  // Ticks a Checklist box: shows the new state at once, saves it through the log route and keeps the server's entry.
  // A refusal puts back only that period's old entry and shows the server's message. The toast has no Undo (decision 4).
  async function tickRoutine(item: Item, periodKey: string, state: RoutineLogEntry["s"]) {
    const oldEntry = item.log.find((entry) => entry.periodKey === periodKey);
    showLogEntry(item.id, { periodKey, s: state, by: me.memberId!, at: new Date().toISOString() });
    try {
      showLogEntry(item.id, await saveRoutineLog(userId, item.id, periodKey, state));
      showToast(describeRoutineTick(item, periodKey, state));
    } catch (error) {
      removeLogEntry(item.id, periodKey);
      if (oldEntry) showLogEntry(item.id, oldEntry);
      showToast((error as Error).message);
    }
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
  const isReady = items !== null && members !== null && settings !== null;
  const listed = isReady
    ? brandItems.filter((item) => isListed(item, isProjects, filters.showDone) && passesFilters(item, filters, me.memberId!, members, settings))
    : [];
  const sortedListed = isReady ? sortListItems(listed, isProjects, members, settings, sortKey, sortDirection) : [];
  const initiativeCodes = [...new Set(brandItems.flatMap((item) => (item.initId ? [item.initId] : [])))].sort();
  return (
    <section>
      <PageHeader
        kicker={isProjects ? "One-time work with milestones" : "Ongoing and one-off work"}
        title={isProjects ? "Projects" : "Work plan"}
        subtitle={isProjects ? undefined : "Routines repeat daily, weekly, monthly or quarterly and reset each period. One-off tasks come from the pipeline or the team."}
        actions={
          isReady &&
          (isProjects ? (
            <button type="button" className="btn primary" onClick={() => setNewItemKind("project")}>
              + Project
            </button>
          ) : (
            <>
              <button type="button" className="btn" onClick={() => setNewItemKind("task")}>
                + Task
              </button>
              <button type="button" className="btn primary" onClick={() => setNewItemKind("routine")}>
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
              builtViews={isProjects ? projectBuiltViews : workPlanBuiltViews}
              currentView={currentView}
              onChange={(view) => setPref(`${prefsKey}View`, view)}
            />
            <FilterBar
              filters={filters}
              onChange={setFilters}
              isProjects={isProjects}
              members={members}
              settings={settings}
              initiativeCodes={initiativeCodes}
            />
          </div>
          {currentView === "matrix" ? (
            <RoutineChecklist
              routines={listed.filter((item) => item.kind === "routine")}
              members={members}
              me={me}
              workDays={settings.checkin.days}
              onTick={tickRoutine}
            />
          ) : (
            <ItemListTable
              items={sortedListed}
              isProjects={isProjects}
              members={members}
              settings={settings}
              sortKey={sortKey}
              sortDirection={sortDirection}
              onSort={sortBy}
              onOpenItem={onOpenItem}
            />
          )}
        </>
      )}
      {isReady && newItemKind && (
        <CreateItemModal
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          initialKind={newItemKind}
          onCreated={openCreatedItem}
          onClose={() => setNewItemKind(null)}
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
          itemId={openItemId}
          stepItemIds={sortedListed.map((item) => item.id)}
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
