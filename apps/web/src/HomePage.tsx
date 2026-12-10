import { useEffect, useState, type ReactNode } from "react";
import type { Goal, HistoryFeedEntry, HomeDashboard, Item, Me, Member, Request as PipelineRequest, Settings } from "@platform/shared";
import { fetchAllItems, fetchGoals, fetchHistorySince, fetchHomeDashboard, fetchMembers, fetchRequests, fetchSettings } from "./api";
import { CreateItemModal } from "./CreateItemModal";
import { CreateRequestModal } from "./CreateRequestModal";
import { findIndiaDay, findMinutesUntilDue, formatDueTime, formatLongDay, isCheckedInToday, isWorkDay } from "./dates";
import { HomeActivityPanel } from "./HomeActivityPanel";
import { HomeAttentionPanel } from "./HomeAttentionPanel";
import { HomeGoalsPanel } from "./HomeGoalsPanel";
import { HomeMilestonesPanel } from "./HomeMilestonesPanel";
import { HomeStats } from "./HomeStats";
import { HomeWorkloadPanel } from "./HomeWorkloadPanel";
import { KeyUpdatesPanel } from "./KeyUpdatesPanel";
import { PageHeader } from "./PageHeader";
import { Toast, type ToastMessage } from "./Toast";

// Everything the Home page shows, loaded together when it opens.
type HomeData = {
  dashboard: HomeDashboard;
  items: Item[];
  members: Member[];
  settings: Settings;
  goals: Goal[];
  requests: PipelineRequest[];
  history: HistoryFeedEntry[];
};

// The record a header button creates: a request, a one-off task or a project.
type NewRecord = "request" | "task" | "project";

// Recent activity reads the history lines of the last 30 days, then keeps the newest 14, so a visit does not download
// the whole history (legacy reads all of it).
const historyWindowMilliseconds = 30 * 864e5;

// Loads the dashboard, the items (archived too, for the titles in Recent activity), the team, the settings, the goals,
// the requests and the history of items, goals and requests.
async function loadHomeData(userId: number): Promise<HomeData> {
  const historyStart = new Date(Date.now() - historyWindowMilliseconds);
  const [dashboard, items, members, settings, goals, requests, itemHistory, goalHistory, requestHistory] = await Promise.all([
    fetchHomeDashboard(userId),
    fetchAllItems(userId),
    fetchMembers(userId),
    fetchSettings(userId),
    fetchGoals(userId),
    fetchRequests(userId),
    fetchHistorySince(userId, historyStart, "items"),
    fetchHistorySince(userId, historyStart, "goals"),
    fetchHistorySince(userId, historyStart, "requests"),
  ]);
  return { dashboard, items, members, settings, goals, requests, history: [...itemHistory, ...goalHistory, ...requestHistory] };
}

// Tells whether an item needs a daily check-in by the server's rule for "Checked in today" (legacy needsDaily,
// line 2230): an open project or task that is not archived, except a task that starts after today.
function needsDailyCheckin(item: Item): boolean {
  if (item.archived || item.kind === "routine" || item.status === "done" || item.status === "dropped") return false;
  return !(item.kind === "task" && item.start !== null && item.start > findIndiaDay());
}

// Greets by the hour on this computer's clock, like legacy greet (line 2086).
function findGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  return hour < 17 ? "Good afternoon" : "Good evening";
}

// Says how my own check-in stands today (legacy ckState, line 2295): "ok" when every item of mine that needs one is
// checked in, "late" after the due time, "due" before it, or "" when I have none.
function findMyCheckinState(items: Item[], memberId: number, dueTime: string): "ok" | "late" | "due" | "" {
  const myItems = items.filter((item) => needsDailyCheckin(item) && (item.owner === memberId || item.helpers.includes(memberId)));
  if (myItems.length === 0) return "";
  if (myItems.every(isCheckedInToday)) return "ok";
  return findMinutesUntilDue(dueTime) <= 0 ? "late" : "due";
}

// Builds the header line (legacy VIEWR.home head, lines 2095-2096): the greeting with my name, then on a work day when
// the check-in is due and whether mine is in, late or how long is left; on other days "No check-in today.".
function describeCheckinLine(data: HomeData, memberId: number): ReactNode {
  const me = data.members.find((member) => member.id === memberId);
  const greeting = me ? `${findGreeting()}, ${me.name}. ` : "";
  const { due, days } = data.settings.checkin;
  if (!isWorkDay(findIndiaDay(), days)) return `${greeting}No check-in today.`;
  const state = findMyCheckinState(data.items, memberId, due);
  const minutesLeft = findMinutesUntilDue(due);
  const opening = `${greeting}Daily check-in due ${formatDueTime(due)} India time`;
  if (state === "ok") return `${opening} · yours is in.`;
  if (state === "late") {
    return (
      <>
        {opening} · <b className="late-text">yours is late.</b>
      </>
    );
  }
  if (state === "due") return `${opening} · ${Math.floor(minutesLeft / 60)} h ${minutesLeft % 60} m left.`;
  return `${opening}.`;
}

// The Home page (F22, legacy VIEWR.home, line 2094): the header with the check-in line and "+ Request", "+ Task" and
// "+ Project", the eight stats, then Key updates, Needs attention and Milestones on the left and Goals, Team workload
// and Recent activity on the right. Numbers load when the page opens; Key updates refreshes itself. Today's reminders
// (Wave 2), the Marketing brief (Wave 3) and the empty-state starter routines are not built.
export function HomePage({
  me,
  setPref,
  onOpenOpenTasks,
}: {
  me: Me;
  setPref: (key: string, value: unknown) => void;
  onOpenOpenTasks: () => void;
}) {
  const userId = me.user.id;
  const memberId = me.memberId!;
  const [data, setData] = useState<HomeData | null>(null);
  const [loadError, setLoadError] = useState("");
  const [newRecord, setNewRecord] = useState<NewRecord | null>(null);
  const [toast, setToast] = useState<ToastMessage>(null);

  // Loads everything the page shows once. A late answer for another user is ignored.
  useEffect(() => {
    let cancelled = false;
    loadHomeData(userId)
      .then((loaded) => {
        if (!cancelled) setData(loaded);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Shows a message in the toast.
  function showToast(message: string) {
    setToast({ message });
  }

  // Opens a page by its address, like a menu link.
  function openPage(pageId: string) {
    location.hash = pageId;
  }

  // Opens My work for everyone ("all") or one member's id, as legacy goTo with the mwScope preference (line 2091).
  function openMyWork(scope: string) {
    setPref("mwScope", scope);
    openPage("my-work");
  }

  // Opens the Work plan in its Checklist view, for "Routines done".
  function openRoutineChecklist() {
    setPref("wpView", "matrix");
    openPage("work-plan");
  }

  const today = findIndiaDay();
  const isPastDue = data !== null && findMinutesUntilDue(data.settings.checkin.due) <= 0;
  return (
    <div>
      <PageHeader
        kicker={`${formatLongDay(today)} · India time`}
        title="Marketing Desk"
        subtitle={data ? describeCheckinLine(data, memberId) : undefined}
        actions={
          data && (
            <>
              <button type="button" className="btn" onClick={() => setNewRecord("request")}>
                + Request
              </button>
              <button type="button" className="btn" onClick={() => setNewRecord("task")}>
                + Task
              </button>
              <button type="button" className="btn primary" onClick={() => setNewRecord("project")}>
                + Project
              </button>
            </>
          )
        }
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!data && !loadError && <p className="muted">Loading…</p>}
      {data && (
        <>
          <HomeStats
            stats={data.dashboard.stats}
            checkinTotal={data.items.filter(needsDailyCheckin).length}
            isPastDue={isPastDue}
            onOpenPage={openPage}
            onOpenMyWorkForEveryone={() => openMyWork("all")}
            onOpenOpenTasks={onOpenOpenTasks}
            onOpenRoutineChecklist={openRoutineChecklist}
          />
          <div className="two-columns">
            <div className="stack">
              <KeyUpdatesPanel me={me} members={data.members} showToast={showToast} />
              <HomeAttentionPanel
                itemIds={data.dashboard.needsAttention}
                items={data.items}
                members={data.members}
                myMemberId={memberId}
                onSeeAll={() => openMyWork("all")}
              />
              <HomeMilestonesPanel milestones={data.dashboard.milestonesNext14Days} items={data.items} members={data.members} />
            </div>
            <div className="stack">
              <HomeGoalsPanel goals={data.goals} items={data.items} />
              <HomeWorkloadPanel
                workload={data.dashboard.workload}
                items={data.items}
                members={data.members}
                onOpenMember={(workloadMemberId) => openMyWork(String(workloadMemberId))}
              />
              <HomeActivityPanel entries={data.history} items={data.items} goals={data.goals} requests={data.requests} members={data.members} />
            </div>
          </div>
        </>
      )}
      {data && newRecord === "request" && (
        <CreateRequestModal
          userId={userId}
          members={data.members}
          settings={data.settings}
          goals={data.goals}
          onCreated={(request) => (location.hash = `request-${request.id}`)}
          onClose={() => setNewRecord(null)}
          showToast={showToast}
        />
      )}
      {data && (newRecord === "task" || newRecord === "project") && (
        <CreateItemModal
          userId={userId}
          me={me}
          members={data.members}
          settings={data.settings}
          goals={data.goals}
          initialKind={newRecord}
          prefill={{}}
          onCreated={(item) => (location.hash = `item-${item.id}`)}
          onClose={() => setNewRecord(null)}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </div>
  );
}
