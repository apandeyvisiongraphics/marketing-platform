import { useEffect, useRef, useState, type MouseEvent } from "react";
import type { Item, Me, Member, Prefs, Settings } from "@platform/shared";
import { downloadWeeklySheet, fetchItems, fetchMembers, fetchSettings, submitItemForReview, updateItem } from "./api";
import { addDays, findIndiaDay, findMonday, findPeriodKey, formatDay, formatPeriod } from "./dates";
import { canEditItem, ItemDrawer } from "./ItemDrawer";
import { cadenceLabels, routineStateLabels, statusLabels } from "./itemLabels";
import { isOpenWork } from "./itemFilters";
import { MyWorkRow } from "./MyWorkRow";
import { memberOptions } from "./options";
import { PageHeader } from "./PageHeader";
import { findNextRoutineState, findRoutineState, routineStateMarks } from "./routineLog";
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
  const [loadError, setLoadError] = useState("");
  const [savingIds, setSavingIds] = useState<Set<number>>(new Set());
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestLoad = useRef(0);
  const tickRoutine = useRoutineTick(me, setItems, newestLoad, showToast);

  // Loads the team and the settings once, for names and the check-in time. A late answer for another user is ignored.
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

  // Downloads the chosen person's weekly sheet as weekly-sheet-<name>-<monday>.html (legacy ACT.sheet, line 3394).
  async function saveWeeklySheet(event: MouseEvent<HTMLAnchorElement>, member: Member) {
    event.preventDefault();
    try {
      const content = await downloadWeeklySheet(userId, member.id);
      const objectUrl = URL.createObjectURL(content);
      const saveLink = document.createElement("a");
      saveLink.href = objectUrl;
      saveLink.download = `weekly-sheet-${member.name.toLowerCase()}-${findMonday(findIndiaDay())}.html`;
      saveLink.click();
      setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  const scope = readTextPref(prefs, "mwScope", "me");
  const chosenMemberId = scope === "me" ? me.memberId! : scope === "all" ? null : Number(scope);
  const chosenMember = members?.find((member) => member.id === chosenMemberId) ?? null;
  const title = chosenMemberId === null ? "Everyone's work" : chosenMemberId === me.memberId ? "My work" : `${chosenMember?.name ?? ""}'s work`;
  const isReady = items !== null && members !== null && settings !== null;

  // Tells whether an item is the chosen person's, as owner or helper; with everyone shown, every item is.
  const isChosenPersons = (item: Item) => chosenMemberId === null || item.owner === chosenMemberId || item.helpers.includes(chosenMemberId);
  const groups = groupByDue((items ?? []).filter((item) => isOpenWork(item) && isChosenPersons(item)));

  // Draws the "Routines this period" panel (legacy line 2209): each active routine with its cadence, period, owner when
  // everyone is shown, and the tick box of the current period, which cycles done → skipped → to do.
  function renderRoutines(routines: Item[]) {
    const doneCount = routines.filter((item) => findRoutineState(item, findPeriodKey(item.cadence!)) === "done").length;
    return (
      <section className="panel" aria-label="Routines this period">
        <h2 className="panel-heading">
          Routines this period{" "}
          <small className="muted">
            {doneCount}/{routines.length} done
          </small>
        </h2>
        <div className="rows">
          {routines.length === 0 && <p className="muted review-line">No routines.</p>}
          {routines.map((item) => {
            const periodKey = findPeriodKey(item.cadence!);
            const state = findRoutineState(item, periodKey);
            const ownerName = members!.find((member) => member.id === item.owner)?.name ?? "";
            const details = [cadenceLabels[item.cadence!], formatPeriod(item.cadence!, periodKey, true), ...(chosenMemberId === null ? [ownerName] : [])];
            return (
              <div key={item.id} className={`row-link ${state === "done" ? "health-done" : "health-none"}`}>
                <span>
                  <a className="row-link-title" href={`#item-${item.id}`}>
                    <b>{item.title}</b>
                  </a>
                  <br />
                  <small>{details.join(" · ")}</small>
                </span>
                <button
                  type="button"
                  className={`routine-box s-${state} cur`}
                  title="Click to tick"
                  aria-label={`${item.title}, ${formatPeriod(item.cadence!, periodKey)}: ${routineStateLabels[state]}`}
                  disabled={!canEditItem(item, me)}
                  onClick={() => tickRoutine(item, periodKey, findNextRoutineState(state))}
                >
                  {routineStateMarks[state]}
                </button>
              </div>
            );
          })}
        </div>
      </section>
    );
  }

  // Draws the "Done in the last 7 days" panel (legacy line 2210): the closed work struck through, with its close day.
  function renderDone(doneItems: Item[]) {
    return (
      <section className="panel" aria-label="Done in the last 7 days">
        <h2 className="panel-heading">
          Done in the last 7 days <small className="muted">{doneItems.length}</small>
        </h2>
        <div className="rows">
          {doneItems.length === 0 && <p className="muted review-line">Nothing finished this week yet.</p>}
          {doneItems.map((item) => (
            <a key={item.id} className="row-link health-done" href={`#item-${item.id}`}>
              <span>
                <b className="struck">{item.title}</b>
              </span>
              <small>{formatDay(findIndiaDay(new Date(item.doneAt!)))}</small>
            </a>
          ))}
        </div>
      </section>
    );
  }

  // Draws the due groups, the routines and the done work of the chosen person.
  function renderBody(loadedItems: Item[], loadedMembers: Member[], loadedSettings: Settings) {
    const routines = loadedItems
      .filter((item) => item.kind === "routine" && !item.archived && item.active && isChosenPersons(item))
      .sort((a, b) => cadenceOrder.indexOf(a.cadence!) - cadenceOrder.indexOf(b.cadence!));
    const weekAgo = Date.now() - 7 * 864e5;
    const doneItems = loadedItems.filter((item) => isChosenPersons(item) && item.status === "done" && item.doneAt && Date.parse(item.doneAt) > weekAgo);
    return (
      <div className="two-columns">
        <div className="stack">
          {groups
            .filter((group) => group.items.length > 0 || group.name === "Overdue")
            .map((group) => (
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
                      checkinSettings={loadedSettings.checkin}
                      showOwner={chosenMemberId === null}
                      canApprove={me.can.approve}
                      isSaving={savingIds.has(item.id)}
                      onFinish={finishItem}
                    />
                  ))}
                </div>
              </section>
            ))}
        </div>
        <div className="stack">
          {renderRoutines(routines)}
          {renderDone(doneItems)}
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
      {isReady && renderBody(items, members, settings)}
      {isReady && openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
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
