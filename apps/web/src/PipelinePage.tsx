import { useEffect, useRef, useState } from "react";
import type { Goal, Item, Me, Member, Prefs, Request as PipelineRequest, Settings } from "@platform/shared";
import { fetchAllItems, fetchGoals, fetchMembers, fetchRequests, fetchSettings } from "./api";
import { CreateRequestModal } from "./CreateRequestModal";
import { FilterBar } from "./FilterBar";
import { ItemDrawer } from "./ItemDrawer";
import { emptyFilters, type ItemFilters } from "./itemFilters";
import { listOptions } from "./options";
import { PageHeader } from "./PageHeader";
import { PipelineStats } from "./PipelineStats";
import { RequestDrawer } from "./RequestDrawer";
import { isListedRequest, passesRequestFilters } from "./requestFilters";
import { buildRequestBoard, requestGroupings } from "./requestKanban";
import { RequestKanbanView } from "./RequestKanbanView";
import { RequestListTable, sortRequests } from "./RequestListTable";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";
import { ViewSwitch } from "./ViewSwitch";

// How often the requests are fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The Pipeline views, in the legacy order (legacy line 2867).
const pipelineViews = [
  { value: "kanban", label: "Kanban" },
  { value: "list", label: "List" },
];

// The legacy Pipeline page (F13, legacy VIEWR.pipeline, lines 2852-2890): the header with "+ New request", the stats,
// the toolbar (always shown, like legacy tb) with the Kanban / List switch (`plView`, Kanban by default), "Kanban by"
// (`plBy`) on the Kanban, the Request type select and the filter bar, and below it the Kanban or the List view sorted by
// the `plSort` / `plDir` prefs, or the empty state when there are no requests at all, whatever the brand (legacy body,
// line 2870). Only requests of the top-bar brand show when one is chosen; when the brand or the filters hide every
// request, the List says so. A card or row opens the request drawer, whose ‹ › follow the board or list order. Work
// made by "Convert to work" opens in the item drawer over this page, like legacy openDrawer; a change there loads the
// requests again, since closing the work can deliver its request. The requests are fetched again every 15 seconds.
export function PipelinePage({
  me,
  brand,
  openRequestId,
  openItemId,
  onOpenRequest,
  onOpenItem,
  onCloseDrawer,
  prefs,
  setPref,
}: {
  me: Me;
  brand: string;
  openRequestId: number | null;
  openItemId: number | null;
  onOpenRequest: (requestId: number) => void;
  onOpenItem: (itemId: number) => void;
  onCloseDrawer: () => void;
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
}) {
  const userId = me.user.id;
  const sortKey = readTextPref(prefs, "plSort", "");
  const sortDirection = readTextPref(prefs, "plDir", "asc");
  const currentView = readTextPref(prefs, "plView", "kanban") === "list" ? "list" : "kanban";
  const [requests, setRequests] = useState<PipelineRequest[] | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [creating, setCreating] = useState(false);
  const [toast, setToast] = useState<ToastMessage>(null);
  const [filters, setFilters] = useState<ItemFilters>(emptyFilters);
  const newestLoad = useRef(0);

  // Loads the team, the settings lists and the goals once, for names and pickers. A late answer for another user is ignored.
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

  // Loads every item, archived ones too (legacy refRec), for the Kanban cards' linked work lines, now and again every
  // 15 seconds while the Kanban shows; the List never reads them. A failed load keeps the last items, so the cards only
  // lose that line. An answer that comes back after leaving the Kanban is ignored.
  useEffect(() => {
    if (currentView !== "kanban") return;
    let stopped = false;

    // Fetches the items for the cards.
    function loadItems() {
      fetchAllItems(userId)
        .then((loadedItems) => {
          if (!stopped) setItems(loadedItems);
        })
        .catch(() => {});
    }
    loadItems();
    const refreshTimer = setInterval(loadItems, refreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId, currentView]);

  // Loads the requests now and again every 15 seconds. A failed load shows its error until the next one works.
  // Only the newest load is used, so a slow older answer never replaces a newer list or a newer save,
  // and none is used after leaving the page.
  useEffect(() => {
    let stopped = false;

    // Fetches the requests and clears or shows the error, if this is still the newest load.
    function loadRequests() {
      const thisLoad = ++newestLoad.current;
      fetchRequests(userId)
        .then((loadedRequests) => {
          if (stopped || thisLoad !== newestLoad.current) return;
          setRequests(loadedRequests);
          setLoadError("");
        })
        .catch((error: Error) => {
          if (!stopped && thisLoad === newestLoad.current) setLoadError(error.message);
        });
    }
    loadRequests();
    const refreshTimer = setInterval(loadRequests, refreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId]);

  // Puts a request the drawer saved or the modal created into the list, so the row shows it at once.
  // A list load already on its way was asked for before this save, so its answer is ignored.
  function showSavedRequest(saved: PipelineRequest) {
    newestLoad.current++;
    setRequests((current) => {
      const list = current ?? [];
      return list.some((request) => request.id === saved.id) ? list.map((request) => (request.id === saved.id ? saved : request)) : [...list, saved];
    });
  }

  // Takes a request the drawer moved to the trash out of the list and closes the drawer.
  // A list load already on its way was asked for before the deletion, so its answer is ignored.
  function removeDeletedRequest(deletedId: number) {
    newestLoad.current++;
    setRequests((current) => (current ?? []).filter((request) => request.id !== deletedId));
    onCloseDrawer();
  }

  // Fetches the requests again after the item drawer changed work, which may have delivered a linked request.
  // A load already on its way was asked for before the change, so its answer is ignored.
  function reloadRequests() {
    const thisLoad = ++newestLoad.current;
    fetchRequests(userId)
      .then((loadedRequests) => {
        if (thisLoad === newestLoad.current) setRequests(loadedRequests);
      })
      .catch((error: Error) => {
        if (thisLoad === newestLoad.current) setLoadError(error.message);
      });
  }

  // Closes the modal, shows the legacy toast and opens the new request in the drawer (legacy ACT['r-go'], line 2051).
  function openCreatedRequest(created: PipelineRequest) {
    setCreating(false);
    showSavedRequest(created);
    showToast("Added to the pipeline");
    onOpenRequest(created.id);
  }

  // Shows a message in the toast, with Undo when the item drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Sorts by a List column: ascending first, then flips the direction on each click of the same column (legacy ACT.sortby, line 2617).
  function sortBy(columnKey: string) {
    if (sortKey === columnKey) {
      setPref("plDir", sortDirection === "asc" ? "desc" : "asc");
      return;
    }
    setPref("plSort", columnKey);
    setPref("plDir", "asc");
  }

  const isReady = requests !== null && members !== null && settings !== null && goals !== null;
  const brandRequests = (requests ?? []).filter((request) => !brand || request.brand === brand);
  const listed = isReady
    ? brandRequests.filter(
        (request) => isListedRequest(request, filters.showDone) && passesRequestFilters(request, filters, me.memberId!, members, settings),
      )
    : [];
  const sortedListed = isReady ? sortRequests(listed, members, settings, sortKey, sortDirection) : [];
  const board = isReady ? buildRequestBoard(listed, prefs, members, settings) : null;
  const stepRequests = currentView === "kanban" && board ? board.columns.flatMap((column) => column.items) : sortedListed;
  const newRequestButton = (
    <button type="button" className="btn primary" onClick={() => setCreating(true)}>
      + New request
    </button>
  );
  return (
    <section>
      <PageHeader
        kicker="Marketing work requests"
        title="Pipeline"
        subtitle="Sales asks for videos, landing pages, posts and more. Review each request, then convert it into a project or a work plan task. Later this fills in from the Vector sales app."
        actions={isReady && newRequestButton}
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isReady && <PipelineStats requests={brandRequests} />}
      {isReady && (
        <div className="chips toolbar">
          <ViewSwitch views={pipelineViews} currentView={currentView} onChange={(view) => setPref("plView", view)} />
          {currentView === "kanban" && (
            <label className="kanban-group-by">
              Kanban by
              <select value={board!.groupBy} onChange={(event) => setPref("plBy", event.target.value)}>
                {requestGroupings.map((grouping) => (
                  <option key={grouping.value} value={grouping.value}>
                    {grouping.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <select aria-label="Request type" value={filters.requestType} onChange={(event) => setFilters({ ...filters, requestType: event.target.value })}>
            <option value="">All request types</option>
            {listOptions(settings.requestTypes, filters.requestType)}
          </select>
          <FilterBar filters={filters} onChange={setFilters} page="pipeline" members={members} settings={settings} goals={goals} initiativeCodes={[]} />
        </div>
      )}
      {isReady && requests.length === 0 && (
        <div className="empty-state">
          <h3>No requests yet</h3>
          <p>
            When sales needs a new video, landing page, social post or brochure, add it here with who asked, for which customer and by when. The team
            reviews it and converts it into work.
          </p>
          {newRequestButton}
        </div>
      )}
      {isReady && requests.length > 0 && currentView === "kanban" && (
        <RequestKanbanView
          userId={userId}
          groupBy={board!.groupBy}
          columns={board!.columns}
          members={members}
          settings={settings}
          goals={goals}
          allItems={items}
          onOpenRequest={onOpenRequest}
          onSaved={showSavedRequest}
          onAddRequest={() => setCreating(true)}
          showToast={showToast}
        />
      )}
      {isReady && requests.length > 0 && currentView === "list" && (
        <RequestListTable
          requests={sortedListed}
          members={members}
          settings={settings}
          sortKey={sortKey}
          sortDirection={sortDirection}
          onSort={sortBy}
          onOpenRequest={onOpenRequest}
        />
      )}
      {isReady && creating && (
        <CreateRequestModal
          userId={userId}
          members={members}
          settings={settings}
          goals={goals}
          onCreated={openCreatedRequest}
          onClose={() => setCreating(false)}
          showToast={showToast}
        />
      )}
      {/* One drawer per request: a save that answers after ‹ › lands on the old drawer, never on the next request. */}
      {isReady && openRequestId !== null && (
        <RequestDrawer
          key={openRequestId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          requestId={openRequestId}
          stepRequestIds={stepRequests.map((request) => request.id)}
          onOpenRequest={onOpenRequest}
          onClose={onCloseDrawer}
          onSaved={showSavedRequest}
          onDeleted={removeDeletedRequest}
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
          onSaved={reloadRequests}
          onDeleted={onCloseDrawer}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
