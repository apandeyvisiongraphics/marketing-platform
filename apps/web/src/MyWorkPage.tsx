import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { Goal, Item, Me, Member, Prefs, Settings } from "@platform/shared";
import { downloadWeeklySheet, fetchGoals, fetchItems, fetchMembers, fetchSettings, submitItemForReview, updateItem } from "./api";
import { addDays, findIndiaDay } from "./dates";
import { ItemDrawer } from "./ItemDrawer";
import { cadenceLabels, statusLabels } from "./itemLabels";
import { isOpenWork } from "./itemFilters";
import { MyWorkDone } from "./MyWorkDone";
import { MyWorkRoutines } from "./MyWorkRoutines";
import { MyWorkRow } from "./MyWorkRow";
import { memberOptions } from "./options";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";
import { useRoutineTick } from "./useRoutineTick";

// How often the items are fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The cadences in the legacy order, which sorts the routines (legacy CADENCE).
const cadenceOrder = Object.keys(cadenceLabels);

// Splits open work into the legacy groups (legacy my-work body, line 2201), each sorted by due date:
// Overdue, Due today, Next 7 days, Later and No due date.
function groupByDue(work: Item[]): { name: string; items: Item[] }[] {
  const today = findIndiaDay();
  const weekEnd = addDays(today, 7);
  const sorted = [...work].sort((a, b) => (a.due ?? "").localeCompare(b.due ?? ""));
  return [
    { name: "Overdue", items: sorted.filter((item) => item.due !== null && item.due < today) },
    { name: "Due today", items: sorted.filter((item) => item.due === today) },
    { name: "Next 7 days", items: sorted.filter((item) => item.due !== null && item.due > today && item.due <= weekEnd) },
    { name: "Later", items: sorted.filter((item) => item.due !== null && item.due > weekEnd) },
    { name: "No due date", items: sorted.filter((item) => item.due === null) },
  ];
}

// The My work page (F24, legacy VIEWR['my-work'], lines 2193-2219): the open work of me, everyone or one member in due
// groups, the routines of this period with their tick, and the work closed in the last 7 days. "Show" is saved as the
// pref mwScope: "me", "all" or a member id. The items are fetched again every 15 seconds.
export function MyWorkPage({
  me,
  openItemId,
  onOpenItem,
  onCloseItem,
  prefs,
  setPref,
}: {
  me: Me;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseItem: () => void;
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
}) {
  const userId = me.user.id;
  const [items, setItems] = useState<Item[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [savingIds, setSavingIds] = useState<Set<number>>(new Set());
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestLoad = useRef(0);
  const tickRoutine = useRoutineTick(me, setItems, newestLoad, showToast);

  // Loads the team, the settings and the goals once, for names, goal titles and the check-in time. A late answer for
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

  // Loads the items now and again every 15 seconds. Only the newest load is used, so a slow older answer never
  // replaces a newer save, and none is used after leaving the page.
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

  // Shows a message in the toast, with Undo when the drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Puts an item the server saved into the list. A list load already on its way was asked for before it, so it is ignored.
  function showSavedItem(saved: Item) {
    newestLoad.current++;
    setItems((current) => (current ?? []).map((item) => (item.id === saved.id ? saved : item)));
  }

  // Takes an item the drawer moved to the trash out of the list and closes the drawer.
  function removeDeletedItem(deletedId: number) {
    newestLoad.current++;
    setItems((current) => (current ?? []).filter((item) => item.id !== deletedId));
    onCloseItem();
  }

  // Marks or clears a row as waiting for the server, so its button cannot be pressed twice.
  function markSaving(itemId: number, isSaving: boolean) {
    setSavingIds((current) => {
      const next = new Set(current);
      if (isSaving) next.add(itemId);
      else next.delete(itemId);
      return next;
    });
  }

  // The row button (legacy ACT.quickdone, line 2219): an approver closes the work, anyone else submits it for review
  // with nothing to check. A refusal shows the server's text.
  async function finishItem(item: Item) {
    markSaving(item.id, true);
    try {
      if (me.can.approve) {
        showSavedItem(await updateItem(userId, item.id, { status: "done" }));
        showToast(`${item.title} · Status: ${statusLabels[item.status]} → Done`);
      } else {
        showSavedItem(await submitItemForReview(userId, item.id, ""));
        showToast("Submitted for review. Priyanka or Amit approves it.");
      }
    } catch (error) {
      showToast((error as Error).message);
    }
    markSaving(item.id, false);
  }

  // Downloads the chosen person's weekly sheet under the file name the server gives (legacy ACT.sheet, line 3394).
  async function saveWeeklySheet(event: MouseEvent<HTMLAnchorElement>, member: Member) {
    event.preventDefault();
    try {
      const { content, fileName } = await downloadWeeklySheet(userId, member.id);
      const objectUrl = URL.createObjectURL(content);
      const saveLink = document.createElement("a");
      saveLink.href = objectUrl;
      saveLink.download = fileName ?? "weekly-sheet.html";
      saveLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  const scope = readTextPref(prefs, "mwScope", "me");
  const myMemberId = me.memberId;
  const chosenMemberId = scope === "me" ? myMemberId : scope === "all" ? null : Number(scope);
  const chosenMember = members?.find((member) => member.id === chosenMemberId) ?? null;
  const title = chosenMemberId === null ? "Everyone's work" : chosenMemberId === myMemberId ? "My work" : `${chosenMember?.name ?? ""}'s work`;
  const isUnlinked = scope === "me" && myMemberId === null;
  const isReady = items !== null && members !== null && settings !== null && goals !== null;

  // Tells whether an item is the chosen person's, as owner or helper; with everyone shown, every item is.
  const isChosenPersons = (item: Item) => chosenMemberId === null || item.owner === chosenMemberId || item.helpers.includes(chosenMemberId);
  const groups = groupByDue((items ?? []).filter((item) => isOpenWork(item) && isChosenPersons(item)));

  // Draws one due group with its count and rows; only Overdue shows when empty, with "Nothing overdue.".
  function renderGroup(group: { name: string; items: Item[] }, loadedMembers: Member[], loadedSettings: Settings, loadedGoals: Goal[]) {
    return (
      <section key={group.name} className="panel" aria-label={group.name}>
        <h2 className="panel-heading">
          {group.name} <small className="muted">{group.items.length}</small>
        </h2>
        <div className="rows">
          {group.items.length === 0 && <p className="muted review-line">Nothing overdue.</p>}
          {group.items.map((item) => (
            <MyWorkRow
              key={item.id}
              item={item}
              members={loadedMembers}
              goals={loadedGoals}
              checkinSettings={loadedSettings.checkin}
              showOwner={chosenMemberId === null}
              canApprove={me.can.approve}
              isSaving={savingIds.has(item.id)}
              onFinish={finishItem}
            />
          ))}
        </div>
      </section>
    );
  }

  // Draws the due groups, the routines and the done work of the chosen person.
  function renderBody(loadedItems: Item[], loadedMembers: Member[], loadedSettings: Settings, loadedGoals: Goal[]) {
    const routines = loadedItems
      .filter((item) => item.kind === "routine" && !item.archived && item.active && isChosenPersons(item))
      .sort((a, b) => cadenceOrder.indexOf(a.cadence!) - cadenceOrder.indexOf(b.cadence!));
    const weekAgo = Date.now() - 7 * 864e5;
    const doneItems = loadedItems.filter((item) => isChosenPersons(item) && item.status === "done" && item.doneAt && Date.parse(item.doneAt) > weekAgo);
    return (
      <div className="two-columns">
        <div className="stack">
          {groups.filter((group) => group.items.length > 0 || group.name === "Overdue").map((group) => renderGroup(group, loadedMembers, loadedSettings, loadedGoals))}
        </div>
        <div className="stack">
          <MyWorkRoutines routines={routines} members={loadedMembers} me={me} showOwner={chosenMemberId === null} onTick={tickRoutine} />
          <MyWorkDone doneItems={doneItems} />
        </div>
      </div>
    );
  }

  return (
    <section>
      <PageHeader
        kicker="Everything on one page"
        title={title}
        subtitle="Projects, one-off tasks and this period's routines, sorted by what is due first."
        actions={
          chosenMember && (
            <a className="btn" href={`/api/members/${chosenMember.id}/weekly-sheet.html`} onClick={(event) => saveWeeklySheet(event, chosenMember)}>
              Weekly sheet
            </a>
          )
        }
      />
      <div className="chips toolbar">
        <label className="top-bar-field">
          Show
          <select aria-label="Show" value={scope} onChange={(event) => setPref("mwScope", event.target.value)}>
            <option value="me">Me</option>
            <option value="all">Everyone</option>
            {members && memberOptions(members, chosenMemberId)}
          </select>
        </label>
      </div>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isUnlinked && <p className="banner">No team member is linked to this email.</p>}
      {isReady && !isUnlinked && renderBody(items, members, settings, goals)}
      {isReady && openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          itemId={openItemId}
          stepItemIds={groups.flatMap((group) => group.items.map((item) => item.id))}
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
