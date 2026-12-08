import { useEffect, useRef, useState } from "react";
import type { HistoryFeedEntry, Item, ItemDetail, Me, Member, Settings } from "@platform/shared";
import { approveItem, fetchHistorySince, fetchItems, fetchMembers, fetchSettings, sendItemBack } from "./api";
import { formatMoment, isOverdue } from "./dates";
import { ItemDrawer } from "./ItemDrawer";
import { PageHeader } from "./PageHeader";
import { ReviewQueueCard } from "./ReviewQueueCard";
import { Toast, type ToastMessage } from "./Toast";

// How often the queue is fetched again, so other people's changes show up (spec section 5, Q9).
const refreshMilliseconds = 15_000;

// How far back "Reviewed in the last 14 days" looks.
const reviewedWindowMilliseconds = 14 * 864e5;

// The latest review of one item: the item and its newest approved or sent-back history line.
type RecentReview = { item: Item; entry: HistoryFeedEntry };

// Gives the colour bar class of a row from the item's health (legacy hcls, line 1326): closed work is blue,
// blocked, late or overdue work red, at-risk amber, on-track green, and the rest grey.
function findHealthClass(item: Item): string {
  if (item.status === "done") return "health-done";
  if (item.health === "blocked" || item.health === "late" || isOverdue(item)) return "health-late";
  if (item.health === "risk") return "health-risk";
  if (item.health === "on") return "health-on";
  return "health-none";
}

// Orders items waiting for review oldest first, those without a submit time last (legacy by('reviewAt')).
function compareReviewTimes(first: Item, second: Item): number {
  if (first.reviewAt === null) return 1;
  if (second.reviewAt === null) return -1;
  return first.reviewAt.localeCompare(second.reviewAt);
}

// Picks each item's newest approval or send-back from the history feed (newest first), newest first.
// Sent-back work is counted too, which legacy missed (Q34). Items not on the list (archived) are left out.
function findRecentReviews(history: HistoryFeedEntry[], items: Item[]): RecentReview[] {
  const reviews: RecentReview[] = [];
  for (const entry of history) {
    if (entry.action !== "approved" && entry.action !== "sent_back") continue;
    if (reviews.some((review) => review.item.id === entry.ref.id)) continue;
    const item = items.find((each) => each.id === entry.ref.id);
    if (item) reviews.push({ item, entry });
  }
  return reviews;
}

// The legacy Review queue page (F5, legacy VIEWR.review, line 2949): the work waiting for review, oldest first,
// each with approve and send-back for approvers, and "Reviewed in the last 14 days" beside it.
// Approve buttons follow `Me.can.approve`, the rule the server enforces (spec section 6; legacy used the role).
// The items and history are fetched again every 15 seconds. An item opens in the drawer over the page.
export function ReviewQueuePage({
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
  const [items, setItems] = useState<Item[] | null>(null);
  const [history, setHistory] = useState<HistoryFeedEntry[] | null>(null);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [loadError, setLoadError] = useState("");
  const [reloadCount, setReloadCount] = useState(0);
  const [toast, setToast] = useState<ToastMessage>(null);
  const newestLoad = useRef(0);

  // Loads the team and the settings lists once, for names, tags and the drawer. A late answer for another user is ignored.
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

  // Loads the items and the last 14 days of history now, again every 15 seconds, and again after a review from
  // this page. Only the newest load is used, and none after leaving the page. A failed load shows its error
  // until the next one works.
  useEffect(() => {
    let stopped = false;

    // Fetches the items and the history, if this is still the newest load.
    function loadQueue() {
      const thisLoad = ++newestLoad.current;
      Promise.all([fetchItems(userId), fetchHistorySince(userId, new Date(Date.now() - reviewedWindowMilliseconds))])
        .then(([loadedItems, loadedHistory]) => {
          if (stopped || thisLoad !== newestLoad.current) return;
          setItems(loadedItems);
          setHistory(loadedHistory);
          setLoadError("");
        })
        .catch((error: Error) => {
          if (!stopped && thisLoad === newestLoad.current) setLoadError(error.message);
        });
    }
    loadQueue();
    const refreshTimer = setInterval(loadQueue, refreshMilliseconds);
    return () => {
      stopped = true;
      clearInterval(refreshTimer);
    };
  }, [userId, reloadCount]);

  // Puts an item the drawer saved into the list, so the queue shows it at once.
  // A load already on its way was asked for before this save, so its answer is ignored.
  function showSavedItem(saved: Item) {
    newestLoad.current++;
    setItems((current) => (current ?? []).map((item) => (item.id === saved.id ? saved : item)));
  }

  // Takes an item the drawer moved to the trash out of the queue and closes the drawer.
  // A load already on its way was asked for before the deletion, so its answer is ignored.
  function removeDeletedItem(deletedId: number) {
    newestLoad.current++;
    setItems((current) => (current ?? []).filter((item) => item.id !== deletedId));
    onCloseItem();
  }

  // Shows a message in the toast, with Undo when the drawer passes a way to take the change back.
  function showToast(message: string, undo?: () => void) {
    setToast({ message, undo });
  }

  // Runs a review from a card. Once saved it shows the legacy toast and loads the queue and history again;
  // a refusal shows the server's message.
  async function reviewFromCard(review: () => Promise<ItemDetail>, successMessage: string): Promise<boolean> {
    try {
      showSavedItem(await review());
      showToast(successMessage);
      setReloadCount((count) => count + 1);
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Finds a member's full name, or the given fallback like the legacy mname().
  function findName(memberId: number | null, fallback: string): string {
    return members?.find((member) => member.id === memberId)?.name ?? fallback;
  }

  const waiting = (items ?? []).filter((item) => item.status === "review" && !item.archived).sort(compareReviewTimes);
  const recentReviews = findRecentReviews(history ?? [], items ?? []);
  const isReady = items !== null && history !== null && members !== null && settings !== null;
  const nextStep = me.can.approve
    ? "Approve to close, or send back with a note (Revision required)."
    : "Operations (Priyanka) or Amit approves, or sends back with a note.";
  return (
    <section>
      <PageHeader
        kicker="Approvals"
        title="Review queue"
        subtitle={
          isReady
            ? waiting.length
              ? `${waiting.length} ${waiting.length === 1 ? "item" : "items"} waiting for review. ${nextStep}`
              : "Nothing waiting for review."
            : undefined
        }
      />
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!isReady && !loadError && <p className="muted">Loading…</p>}
      {isReady && (
        <div className="two-columns">
          <div className="stack">
            {waiting.length ? (
              waiting.map((item) => (
                <ReviewQueueCard
                  key={item.id}
                  item={item}
                  me={me}
                  members={members}
                  settings={settings}
                  onOpen={() => onOpenItem(item.id)}
                  onApprove={(note) => reviewFromCard(() => approveItem(userId, item.id, note), `Approved ${item.title}`)}
                  onSendBack={(note) =>
                    reviewFromCard(() => sendItemBack(userId, item.id, note), `Sent back to ${findName(item.owner, "no one")}`)
                  }
                  showToast={showToast}
                />
              ))
            ) : (
              <div className="empty-state">
                <h3>Nothing to review</h3>
                <p>When someone clicks "Submit for review" on a task or project, it lands here and Amit gets a notification.</p>
              </div>
            )}
          </div>
          <div className="stack">
            <section className="panel" aria-label="Reviewed in the last 14 days">
              <h2 className="panel-heading">
                Reviewed in the last 14 days <small className="muted">{recentReviews.length}</small>
              </h2>
              <div className="rows">
                {recentReviews.length ? (
                  recentReviews.map(({ item, entry }) => (
                    <a key={item.id} className={`row-link ${findHealthClass(item)}`} href={`#item-${item.id}`}>
                      <span>
                        <b>{item.title}</b>
                        <br />
                        <small>{entry.t}</small>
                      </span>
                      <small>{formatMoment(entry.at)}</small>
                    </a>
                  ))
                ) : (
                  <p className="muted review-line">No reviews yet.</p>
                )}
              </div>
            </section>
          </div>
        </div>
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
          stepItemIds={waiting.map((item) => item.id)}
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
