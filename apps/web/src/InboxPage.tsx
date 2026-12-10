import { useEffect, useRef, useState } from "react";
import type { Goal, Item, Me, Member, Notification, Prefs, Request as PipelineRequest, Settings } from "@platform/shared";
import { fetchAllItems, fetchGoals, fetchMembers, fetchRequests, fetchSettings, markAllNotificationsRead, markNotificationRead } from "./api";
import { pluralize } from "./checkinStatus";
import { formatMoment } from "./dates";
import { InboxDuePanel } from "./InboxDuePanel";
import { ItemDrawer } from "./ItemDrawer";
import { PageHeader } from "./PageHeader";
import { findInitials } from "./ReviewQueueCard";
import { renderRichText } from "./RichTextField";
import { Toast, type ToastMessage } from "./Toast";
import { readTextPref } from "./usePrefs";

// How often the items, goals and requests behind the record titles are fetched again, like the pages (Q9).
const refreshMilliseconds = 15_000;

// The Inbox tabs in the legacy order (legacy line 2177): the pref `inboxTab` value and the button text.
const inboxTabs = [
  { value: "all", label: "All" },
  { value: "mention", label: "Mentions" },
  { value: "assigned", label: "Assigned" },
  { value: "review", label: "Reviews" },
  { value: "request", label: "Requests" },
  { value: "comment", label: "Comments" },
];

// The words after the sender's name for each kind (legacy line 2185); the other kinds have none.
const notificationVerbs: Partial<Record<Notification["kind"], string>> = { mention: "mentioned you on", comment: "commented on" };

// The records a notification can open, loaded together so every title is found.
type InboxRecords = { items: Item[]; goals: Goal[]; requests: PipelineRequest[] };

// The address prefix of each record type a notification opens in its drawer.
const drawerAddressPrefixes = { items: "item", goals: "goal", requests: "request" } as const;

// The Inbox page (F18, legacy VIEWR.inbox, lines 2174-2191): the header with the unread count and "Mark all read",
// the kind tabs (pref `inboxTab`) and "Unread only" (pref `inboxUnread`), the "Due today or overdue" panel and my
// notifications, newest first. Clicking a record marks the notification read and opens the record; a team update
// opens Home. The notifications come from the app, which also counts them for the menu badge; the records behind the
// titles are fetched here every 15 seconds. An item opened from here shows in the drawer over the page.
export function InboxPage({
  me,
  notifications,
  notificationsError,
  onNotificationsRead,
  openItemId,
  onOpenItem,
  onCloseItem,
  prefs,
  setPref,
}: {
  me: Me;
  notifications: Notification[] | null;
  notificationsError: string;
  onNotificationsRead: () => void;
  openItemId: number | null;
  onOpenItem: (itemId: number) => void;
  onCloseItem: () => void;
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
}) {
  const userId = me.user.id;
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [records, setRecords] = useState<InboxRecords | null>(null);
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestLoad = useRef(0);

  // Loads the team and the settings once, for names, avatars and the item drawer. A late answer is ignored.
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

  // Loads the records now and again every 15 seconds.
  useEffect(() => {
    loadRecords();
    const refreshTimer = setInterval(loadRecords, refreshMilliseconds);
    return () => {
      newestLoad.current++;
      clearInterval(refreshTimer);
    };
  }, [userId]);

  // Loads every item (archived ones keep their titles), goal and request. Only the newest load is used, so a slow
  // older answer never replaces a newer list, and none is used after leaving the page.
  async function loadRecords() {
    const thisLoad = ++newestLoad.current;
    try {
      const [items, goals, requests] = await Promise.all([fetchAllItems(userId), fetchGoals(userId), fetchRequests(userId)]);
      if (thisLoad !== newestLoad.current) return;
      setRecords({ items, goals, requests });
      setLoadError("");
    } catch (error) {
      if (thisLoad === newestLoad.current) setLoadError((error as Error).message);
    }
  }

  // Shows a message in the toast, with Undo when the item drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Closes the drawer of an item it moved to the trash and loads the records again.
  function closeDeletedItem() {
    loadRecords();
    onCloseItem();
  }

  // Finds the record a notification is about, or undefined when it is gone (deleted).
  function findRecord(notification: Notification, loadedRecords: InboxRecords): { title: string } | undefined {
    const { type, id } = notification.ref;
    if (type === "updates") return undefined;
    return (loadedRecords[type] as { id: number; title: string }[]).find((record) => record.id === id);
  }

  // Names the record of a notification like legacy refTitle: "a team update", its title, or "(removed)".
  function findRecordTitle(notification: Notification, loadedRecords: InboxRecords): string {
    if (notification.ref.type === "updates") return "a team update";
    return findRecord(notification, loadedRecords)?.title ?? "(removed)";
  }

  // Gives the address a notification opens: Home for a team update, the record's drawer, or "" when it is gone.
  function findRecordAddress(notification: Notification, loadedRecords: InboxRecords): string {
    const { type, id } = notification.ref;
    if (type === "updates") return "home";
    return findRecord(notification, loadedRecords) ? `${drawerAddressPrefixes[type]}-${id}` : "";
  }

  // Marks a notification read when it is unread and opens its record (legacy ACT.nopen, line 2189). A removed record
  // is only marked read. A refused mark shows the server's message.
  function openNotification(notification: Notification, loadedRecords: InboxRecords) {
    if (!notification.read) {
      markNotificationRead(userId, notification.id)
        .then(onNotificationsRead)
        .catch((error: Error) => showToast(error.message));
    }
    const address = findRecordAddress(notification, loadedRecords);
    if (address) location.hash = address;
  }

  // Marks all my unread notifications read (legacy ACT.readall, line 2190) and says how many.
  async function markAllRead() {
    try {
      const { marked } = await markAllNotificationsRead(userId);
      showToast(`Marked ${pluralize(marked, "notification")} read`);
      onNotificationsRead();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Draws one notification: the sender's avatar and name ("Someone" when there is none), the verb, the record button,
  // the time, the kind tag and the text with its marks. Unread ones are highlighted.
  function renderNotification(notification: Notification, loadedMembers: Member[], loadedRecords: InboxRecords) {
    const sender = loadedMembers.find((member) => member.id === notification.from);
    const senderName = sender?.name ?? "Someone";
    const verb = notificationVerbs[notification.kind];
    return (
      <li key={notification.id} className={notification.read ? "feed-entry" : "feed-entry unread"}>
        <div className="feed-entry-head">
          <span className="avatar" style={{ background: sender?.color ?? "#626265" }} title={senderName}>
            {sender ? findInitials(sender.name) : "–"}
          </span>
          <b>{senderName}</b>
          {verb && <span>{verb}</span>}
          <button type="button" className="feed-record" onClick={() => openNotification(notification, loadedRecords)}>
            {findRecordTitle(notification, loadedRecords)}
          </button>
          <span className="feed-time">{formatMoment(notification.at)}</span>
          <span className="tag line">{notification.kind}</span>
        </div>
        <div className="rich-text">{renderRichText(notification.text, loadedMembers, me.memberId!)}</div>
      </li>
    );
  }

  // An unknown saved tab falls back to "All", so one tab is always pressed and the feed is never wrongly empty.
  const savedTab = readTextPref(prefs, "inboxTab", "all");
  const tab = inboxTabs.some((inboxTab) => inboxTab.value === savedTab) ? savedTab : "all";
  const unreadOnly = prefs.inboxUnread === true;
  const unreadCount = (notifications ?? []).filter((notification) => !notification.read).length;
  const shownNotifications = (notifications ?? []).filter(
    (notification) => (tab === "all" || notification.kind === tab) && (!unreadOnly || !notification.read),
  );
  const error = notificationsError || loadError;
  const isReady = notifications !== null && members !== null && settings !== null && records !== null;

  return (
    <div>
      <PageHeader
        kicker="Inbox"
        title="Notifications"
        subtitle={unreadCount ? pluralize(unreadCount, "unread notification") : "All caught up."}
        actions={
          <button type="button" className="btn" disabled={unreadCount === 0} onClick={markAllRead}>
            Mark all read
          </button>
        }
      />
      <div className="chips toolbar">
        <div className="segmented-control" role="group" aria-label="Notification kind">
          {inboxTabs.map((inboxTab) => (
            <button key={inboxTab.value} type="button" aria-pressed={tab === inboxTab.value} onClick={() => setPref("inboxTab", inboxTab.value)}>
              {inboxTab.label}
            </button>
          ))}
        </div>
        <button type="button" className="chip" aria-pressed={unreadOnly} onClick={() => setPref("inboxUnread", !unreadOnly)}>
          Unread only
        </button>
      </div>
      {error && (
        <p className="banner" role="alert">
          {error}
        </p>
      )}
      {!isReady && !error && <p className="muted">Loading…</p>}
      {isReady && (
        <div className="stack">
          <InboxDuePanel items={records.items} memberId={me.memberId!} />
          <section className="panel">
            <ul className="feed" aria-label="Notifications">
              {shownNotifications.map((notification) => renderNotification(notification, members, records))}
              {shownNotifications.length === 0 && (
                <li className="feed-entry muted">
                  Nothing here. When someone @mentions you, assigns you work, comments on your work or sends something for review,
                  it shows up here.
                </li>
              )}
            </ul>
          </section>
        </div>
      )}
      {isReady && openItemId !== null && (
        <ItemDrawer
          key={openItemId}
          userId={userId}
          me={me}
          members={members}
          settings={settings}
          goals={records.goals}
          itemId={openItemId}
          stepItemIds={[]}
          onOpenItem={onOpenItem}
          onClose={onCloseItem}
          onSaved={loadRecords}
          onDeleted={closeDeletedItem}
          showToast={showToast}
        />
      )}
      <Toast toast={toast} setToast={setToast} />
    </div>
  );
}
