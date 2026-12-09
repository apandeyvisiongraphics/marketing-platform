import { useEffect, useRef, useState } from "react";
import type { Checkin, Goal, Health, Item, Me, Member, Settings } from "@platform/shared";
import { copyYesterdayCheckins, createCheckins, fetchCheckins, fetchGoals, fetchItems, fetchMembers, fetchSettings } from "./api";
import { CheckinForm } from "./CheckinForm";
import { CheckinHistoryGrid } from "./CheckinHistoryGrid";
import {
  buildCheckinEntry,
  compareCheckinItems,
  dayStatusLabels,
  findDayLight,
  findSlippedDates,
  findTodayStatus,
  pluralize,
  type DayStatus,
} from "./checkinStatus";
import { findIndiaDay, findPreviousWorkDay, findWorkDays, formatDueTime, formatLongDay, isCheckedInToday, needsCheckin } from "./dates";
import { canEditItem, ItemDrawer } from "./ItemDrawer";
import { healthLabels } from "./itemLabels";
import { PageHeader } from "./PageHeader";
import { renderRichText } from "./RichTextField";
import { Toast, type ToastMessage } from "./Toast";

// How often the items and check-ins are fetched again, like the other pages (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// The most work days the grid shows; the check-ins are fetched for this many, so changing the days needs no new fetch.
const mostWorkDaysShown = 30;

// The order of the flagged states (legacy Flagged sort, line 2531): Blocked, Late, No check-in, At risk, then the rest.
const flaggedOrder: Partial<Record<DayStatus, number>> = { blocked: 0, late: 1, miss: 2, risk: 3 };

// Tells whether a state today needs attention: At risk, Blocked, Late or no check-in after the due time.
function isFlaggedStatus(status: DayStatus): boolean {
  return status === "risk" || status === "blocked" || status === "late" || status === "miss";
}

// The Daily check-in page (F6, F7, legacy VIEWR['check-in'], line 2481): the status-history grid with its filters,
// today-cell pop-up and phone cards, your own check-in, today's totals and the flagged items. A click on an item opens
// its drawer. The items and check-ins are fetched again every 15 seconds. No Undo: the spec names no route for it.
export function CheckinPage({
  me,
  openItemId,
  onOpenItem,
  onCloseItem,
}: {
  me: Me;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseItem: () => void;
}) {
  const userId = me.user.id;
  const myMemberId = me.memberId!;
  const [items, setItems] = useState<Item[] | null>(null);
  const [checkins, setCheckins] = useState<Checkin[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [goals, setGoals] = useState<Goal[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestLoad = useRef(0);
  // The newest load function, so a save can load the page again at once.
  const reloadRef = useRef<() => void>(() => {});
  const workDays = settings?.checkin.days;

  // Loads the team, the settings and the goals once, for names, the due time, the work days and the drawer's goal picker.
  // A late answer is ignored.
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

  // Loads the items and the check-ins of the last 30 work days once the work days are known, then every 15 seconds.
  // Only the newest load is used, so a slow older answer never replaces a newer one, and none after leaving the page.
  useEffect(() => {
    if (!workDays) return;
    let stopped = false;
    const activeWorkDays = workDays;

    // Fetches the items and check-ins and clears or shows the error, if this is still the newest load.
    function loadItemsAndCheckins() {
      const thisLoad = ++newestLoad.current;
      const today = findIndiaDay();
      const firstDay = findWorkDays(mostWorkDaysShown, activeWorkDays)[0] ?? today;
      const from = [firstDay, findPreviousWorkDay(today, activeWorkDays)].sort()[0];
      Promise.all([fetchItems(userId), fetchCheckins(userId, from, today)])
        .then(([loadedItems, loadedCheckins]) => {
          if (stopped || thisLoad !== newestLoad.current) return;
          setItems(loadedItems);
          setCheckins(loadedCheckins);
          setLoadError("");
        })
        .catch((error: Error) => {
          if (!stopped && thisLoad === newestLoad.current) setLoadError(error.message);
        });
    }
    loadItemsAndCheckins();
    const refreshTimer = setInterval(loadItemsAndCheckins, refreshMilliseconds);
    reloadRef.current = loadItemsAndCheckins;
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId, workDays]);

  // Shows a message in the toast, with Undo when the drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Takes an item the drawer moved to the trash off the page, closes the drawer and loads again.
  function removeDeletedItem(deletedId: number) {
    setItems((current) => (current ?? []).filter((item) => item.id !== deletedId));
    onCloseItem();
    reloadRef.current();
  }

  // Puts the items a check-in answer returned on the page at once, so today's light shows before the next load.
  function showSavedItems(savedItems: Item[]) {
    const savedById = new Map(savedItems.map((saved) => [saved.id, saved]));
    setItems((current) => (current ?? []).map((item) => savedById.get(item.id) ?? item));
  }

  // Saves today's light of one item from the grid pop-up or a phone card (legacy ckSet, line 5327) and shows
  // "<title>: <Label> today". For Blocked the reason is also the blocker. A refusal shows in the toast.
  async function saveTodayLight(item: Item, health: Health, reason: string): Promise<void> {
    try {
      const result = await createCheckins(userId, { entries: [buildCheckinEntry(item, health, reason, members!)] });
      showSavedItems(result.items);
      showToast(`${item.title}: ${healthLabels[health]} today`);
      reloadRef.current();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Copies yesterday's check-in to my items not checked in today, then shows how many were copied.
  async function copyYesterday(): Promise<void> {
    try {
      const result = await copyYesterdayCheckins(userId);
      showToast(`Copied yesterday for ${pluralize(result.saved.length, "item")}.`);
      reloadRef.current();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Finds a member's name, or the fallback like legacy mname().
  function findName(memberId: number | null, fallback: string): string {
    return members?.find((member) => member.id === memberId)?.name ?? fallback;
  }

  const today = findIndiaDay();
  const header = (
    <PageHeader
      kicker={`${formatLongDay(today)} · India time`}
      title="Daily check-in"
      subtitle={
        settings
          ? `Every work day, each person checks in on their own projects and one-off tasks by ${formatDueTime(settings.checkin.due)} India time. A comment is required for At risk, Blocked and Late.`
          : undefined
      }
    />
  );
  if (!items || !checkins || !members || !settings || !goals) {
    return (
      <section>
        {header}
        {loadError ? (
          <p className="banner" role="alert">
            {loadError}
          </p>
        ) : (
          <p className="muted">Loading…</p>
        )}
      </section>
    );
  }

  const active = items.filter(needsCheckin);
  const myItems = active.filter((item) => item.owner === myMemberId || item.helpers.includes(myMemberId)).sort(compareCheckinItems);
  const dueLabel = formatDueTime(settings.checkin.due);
  const previousWorkDay = findPreviousWorkDay(today, settings.checkin.days);
  const sameAsYesterdayCount = active.filter(
    (item) => canEditItem(item, me) && !isCheckedInToday(item) && findDayLight(item, previousWorkDay, checkins) !== null,
  ).length;
  const todayStatuses = new Map(active.map((item) => [item.id, findTodayStatus(item, settings.checkin)]));
  const totals: [string, DayStatus][] = [
    ["ok", "on"],
    ["risk", "risk"],
    ["bad", "blocked"],
    ["bad", "late"],
    ["miss", "miss"],
    ["", "due"],
  ];
  const flagged = active
    .map((item) => ({ item, status: todayStatuses.get(item.id)!, slipped: findSlippedDates(item) }))
    .filter((row) => isFlaggedStatus(row.status) || row.slipped.length > 0)
    .sort((first, second) => (flaggedOrder[first.status] ?? 4) - (flaggedOrder[second.status] ?? 4));
  const gridItemIds = active.map((item) => item.id);

  return (
    <section>
      {header}
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      <div className="checkin-page">
        <CheckinHistoryGrid
          me={me}
          items={active}
          checkins={checkins}
          members={members}
          checkinSettings={settings.checkin}
          sameAsYesterdayCount={sameAsYesterdayCount}
          onSaveTodayLight={saveTodayLight}
          onCopyYesterday={copyYesterday}
          showToast={showToast}
        />
        <CheckinForm
          key={`${userId}-${today}`}
          me={me}
          items={myItems}
          checkins={checkins}
          members={members}
          checkinSettings={settings.checkin}
          onSaved={(savedItems) => {
            showSavedItems(savedItems);
            reloadRef.current();
          }}
          showToast={showToast}
        />
        <section className="panel" aria-label="Today across all projects and tasks">
          <h3 className="panel-heading">
            Today across all projects and tasks <small>{active.length} need a check-in</small>
          </h3>
          <div className="checkin-tiles">
            {totals.map(([tone, status]) => {
              const count = active.filter((item) => todayStatuses.get(item.id) === status).length;
              return (
                <div key={status} className={`checkin-tile ${tone === "miss" ? (count ? "bad" : "") : tone}`}>
                  <b>{count}</b>
                  <span>{status === "due" ? "Not in yet" : dayStatusLabels[status]}</span>
                </div>
              );
            })}
          </div>
        </section>
        <section className="panel" aria-label="Flagged">
          <h3 className="panel-heading">
            Flagged <small>{flagged.length} need attention</small>
          </h3>
          {flagged.length === 0 && <p className="muted">Nothing flagged. Every item checked in is on track.</p>}
          {flagged.map(({ item, status, slipped }) => {
            const lastCheck = item.lastCheck;
            const showsLight = isFlaggedStatus(status) && status !== "miss";
            return (
              <a key={item.id} href={`#item-${item.id}`} className={`checkin-flag health-${status === "miss" ? "blocked" : showsLight ? status : "risk"}`}>
                <b>{item.title}</b>
                <span className="checkin-who">
                  {findName(item.owner, "No owner")}
                  {isCheckedInToday(item) && lastCheck && <span className="muted"> · checked in by {findName(lastCheck.by, "someone")}</span>}
                </span>
                <span className="pill">{isFlaggedStatus(status) ? dayStatusLabels[status] : "Date passed"}</span>
                {status === "miss" && <span>No check-in by {dueLabel}</span>}
                {showsLight && lastCheck && (
                  <span>
                    {lastCheck.note && renderRichText(lastCheck.note, members, myMemberId)}
                    {lastCheck.blocker && lastCheck.blocker !== lastCheck.note && (
                      <>
                        {lastCheck.note && <br />}
                        <span className="checkin-blocker">Blocker: {renderRichText(lastCheck.blocker, members, myMemberId)}</span>
                      </>
                    )}
                  </span>
                )}
                {!isFlaggedStatus(status) && <span>{slipped[0]}</span>}
                {showsLight && slipped.length > 0 && <span className="muted">{slipped[0]}</span>}
              </a>
            );
          })}
        </section>
      </div>
      {openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={goals}
          itemId={openItemId}
          stepItemIds={gridItemIds}
          onOpenItem={onOpenItem}
          onClose={onCloseItem}
          onSaved={() => reloadRef.current()}
          onDeleted={removeDeletedItem}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </section>
  );
}
