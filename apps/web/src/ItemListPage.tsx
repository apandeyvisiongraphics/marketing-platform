import { useEffect, useRef, useState } from "react";
import type { Item, ItemDetail, Me, Member, Settings } from "@platform/shared";
import { fetchItems, fetchMembers, fetchSettings } from "./api";
import { CreateItemModal } from "./CreateItemModal";
import { formatDay, isOverdue } from "./dates";
import { ItemDrawer } from "./ItemDrawer";
import { cadenceLabels, kindLabels, statusLabels } from "./itemLabels";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";

// How often the list is fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// Tells whether an item belongs on the list, as the legacy Work plan and Projects lists choose (legacy wpList, line 2661,
// and pjList, line 2714): the page's kinds, without archived work, paused routines, dropped work, or work closed
// more than 14 days ago (30 on Projects).
function isListed(item: Item, isProjects: boolean): boolean {
  if (isProjects !== (item.kind === "project") || item.archived) return false;
  if (item.kind === "routine") return item.active;
  if (item.status === "dropped") return false;
  const closedDaysAgo = item.status === "done" && item.doneAt ? (Date.now() - Date.parse(item.doneAt)) / 864e5 : 0;
  return closedDaysAgo <= (isProjects ? 30 : 14);
}

// The Work plan (routines and one-off tasks) or Projects page in its basic List view (part of F9, slice 2a):
// title, owner, status and due date, a create button, and a click on a row opens the drawer.
// The list is fetched again every 15 seconds.
export function ItemListPage({
  me,
  isProjects,
  openItemId,
  onOpenItem,
  onCloseItem,
}: {
  me: Me;
  isProjects: boolean;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseItem: () => void;
}) {
  const userId = me.user.id;
  const [items, setItems] = useState<Item[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [newItemKind, setNewItemKind] = useState<Item["kind"] | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);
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

  // Finds a member's first name, or "No owner" like the legacy list.
  function findOwnerName(memberId: number | null): string {
    return members?.find((member) => member.id === memberId)?.name ?? "No owner";
  }

  const listed = (items ?? []).filter((item) => isListed(item, isProjects));
  const hasAnyOfKind = (items ?? []).some((item) => isProjects === (item.kind === "project"));
  const isReady = items !== null && members !== null && settings !== null;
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
        <div className="table-frame">
          <table className="item-table">
            <thead>
              <tr>
                <th>Title</th>
                {!isProjects && <th>Kind</th>}
                <th>Owner</th>
                <th>Status</th>
                {isProjects && <th>Start</th>}
                <th>Cadence / due</th>
              </tr>
            </thead>
            <tbody>
              {listed.map((item) => (
                <tr key={item.id} onClick={() => onOpenItem(item.id)}>
                  <td className="item-title">
                    <a href={`#item-${item.id}`}>{item.title}</a>
                    {item.demo && <span className="tag demo">DEMO</span>}
                  </td>
                  {!isProjects && <td>{kindLabels[item.kind]}</td>}
                  <td>{findOwnerName(item.owner)}</td>
                  <td>
                    {item.kind === "routine" ? (
                      <>
                        To do <span className="muted">this period</span>
                      </>
                    ) : (
                      statusLabels[item.status]
                    )}
                  </td>
                  {isProjects && <td>{formatDay(item.start)}</td>}
                  <td>
                    {item.kind === "routine" && item.cadence ? (
                      cadenceLabels[item.cadence]
                    ) : item.due ? (
                      <span className={isOverdue(item) ? "overdue" : undefined}>{formatDay(item.due)}</span>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {listed.length === 0 && (
                <tr>
                  <td colSpan={5} className="muted table-empty">
                    Nothing matches these filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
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
          stepItemIds={listed.map((item) => item.id)}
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
