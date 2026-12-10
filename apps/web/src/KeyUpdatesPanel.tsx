import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Me, Member, Update } from "@platform/shared";
import { createUpdate, deleteUpdate, fetchUpdates, pinUpdate } from "./api";
import { addDays, findIndiaDay, findMonday, formatDay, formatMoment } from "./dates";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { findInitials } from "./ReviewQueueCard";
import { renderRichText, RichTextField, storeMentionsAsIds } from "./RichTextField";

// How often the updates are loaded again, like the pages (Q9).
const refreshMilliseconds = 15_000;

// The most updates the panel shows (legacy updatesPanel, line 2116).
const shownUpdateCount = 12;

// Keeps the updates the panel shows (decision 8, legacy line 2116): pinned ones, and those posted on or after the Monday
// before this week's Monday, in the server's order (pinned first, then newest), the first 12.
function findShownUpdates(updates: Update[], monday: string): Update[] {
  const firstDay = addDays(monday, -7);
  return updates.filter((update) => update.pinned || findIndiaDay(new Date(update.at)) >= firstDay).slice(0, shownUpdateCount);
}

// Home's "Key updates this week" panel (F23, legacy updatesPanel, line 2115): the updates, then the box to post one with
// the @ picker. Admins may tick "Pin to the top" and Pin or Unpin any update; the author or an admin may delete one. The
// server decides all of these. The updates load again every 15 seconds; the box is not redrawn by that, so text being
// typed stays.
export function KeyUpdatesPanel({ me, members, showToast }: { me: Me; members: Member[]; showToast: (message: string) => void }) {
  const userId = me.user.id;
  const isAdmin = me.role === "admin";
  const [updates, setUpdates] = useState<Update[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [pinNewUpdate, setPinNewUpdate] = useState(false);
  // posting disables the button; postingNow stops a second click before the screen has redrawn.
  const [posting, setPosting] = useState(false);
  const postingNow = useRef(false);
  const [updateToDelete, setUpdateToDelete] = useState<Update | null>(null);
  // Counts posted updates. The update box is keyed by it, so a posted update leaves an empty box.
  const [postedCount, setPostedCount] = useState(0);
  const composerRef = useRef<HTMLDivElement>(null);
  const newestLoad = useRef(0);

  // Loads the updates when the panel opens, then every 15 seconds.
  useEffect(() => {
    loadUpdates();
    const refreshTimer = setInterval(loadUpdates, refreshMilliseconds);
    return () => clearInterval(refreshTimer);
  }, [userId]);

  // Loads the updates. A failed load shows its error in the panel. Only the newest load is used, so a slow older answer
  // never replaces a newer list.
  async function loadUpdates() {
    const thisLoad = ++newestLoad.current;
    try {
      const loaded = await fetchUpdates(userId);
      if (thisLoad !== newestLoad.current) return;
      setUpdates(loaded);
      setLoadError("");
    } catch (error) {
      if (thisLoad === newestLoad.current) setLoadError((error as Error).message);
    }
  }

  // Posts the typed update, with @Name turned into @{memberId} (legacy toTokens), pinned when an admin ticked the box.
  // Empty text does nothing, as in legacy ACT.upost (line 2123). On success the box and the tick clear; a refusal is a
  // toast and the text stays.
  async function postUpdate() {
    const field = composerRef.current!.querySelector("textarea")!;
    const text = storeMentionsAsIds(field.value, members);
    if (!text.trim() || postingNow.current) return;
    postingNow.current = true;
    setPosting(true);
    try {
      await createUpdate(userId, { text, pinned: pinNewUpdate });
      setPostedCount((count) => count + 1);
      setPinNewUpdate(false);
      showToast("Update posted");
      loadUpdates();
    } catch (error) {
      showToast((error as Error).message);
    }
    postingNow.current = false;
    setPosting(false);
  }

  // Keeps the focus in the update box when the mouse presses "Post update". Leaving the box would hide its formatting
  // bar and move the button up, so the click would land beside it and nothing would be posted.
  function keepFocusInBox(event: MouseEvent) {
    event.preventDefault();
  }

  // Pins an unpinned update or unpins a pinned one (legacy ACT.upin, line 2124). Success shows no toast, as in legacy;
  // a refusal shows the server's message.
  async function togglePin(update: Update) {
    try {
      await pinUpdate(userId, update.id, !update.pinned);
      loadUpdates();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Deletes the confirmed update for good (legacy ACT.udel, line 2125). Success shows no toast, as in legacy;
  // a refusal shows the server's message.
  async function deleteConfirmedUpdate(update: Update) {
    setUpdateToDelete(null);
    try {
      await deleteUpdate(userId, update.id);
      loadUpdates();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Closes the confirm box on Escape.
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") setUpdateToDelete(null);
  }

  // Draws one update: avatar, author, time, the Pinned tag, Pin or Unpin for admins, Delete for its author or an admin,
  // and the text with its marks.
  function renderUpdate(update: Update) {
    const author = members.find((member) => member.id === update.by);
    const canDelete = update.by === me.memberId || isAdmin;
    return (
      <li key={update.id} className="comment">
        <span className="avatar" style={{ background: author?.color ?? "#626265" }} title={author?.name ?? "Someone"}>
          {author ? findInitials(author.name) : "–"}
        </span>
        <div className="comment-body">
          <div className="comment-head">
            <b>{author?.name ?? "Someone"}</b>
            <span className="muted">{formatMoment(update.at)}</span>
            {update.pinned && <span className="tag accent">Pinned</span>}
            <span className="update-actions">
              {isAdmin && (
                <button type="button" className="link-button" onClick={() => togglePin(update)}>
                  {update.pinned ? "Unpin" : "Pin"}
                </button>
              )}
              {canDelete && (
                <button type="button" className="link-button danger" onClick={() => setUpdateToDelete(update)}>
                  Delete
                </button>
              )}
            </span>
          </div>
          <div className="rich-text">{renderRichText(update.text, members, me.memberId!)}</div>
        </div>
      </li>
    );
  }

  const monday = findMonday(findIndiaDay());
  const shownUpdates = updates && findShownUpdates(updates, monday);
  return (
    <section className="panel" aria-label="Key updates this week">
      <h2 className="panel-heading">
        Key updates this week <small className="muted">Week of {formatDay(monday)}</small>
      </h2>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!shownUpdates && !loadError && <p className="muted">Loading…</p>}
      {shownUpdates &&
        (shownUpdates.length ? (
          <ul className="comment-list" aria-label="Key updates">
            {shownUpdates.map(renderUpdate)}
          </ul>
        ) : (
          <p className="muted">No updates yet this week. Post wins, launches, decisions and what the team should focus on.</p>
        ))}
      <div ref={composerRef} className="comment-composer update-composer">
        <RichTextField
          key={postedCount}
          label={<span className="visually-hidden">Update</span>}
          value=""
          placeholder="Post an update for the team. Type @ to mention someone."
          members={members}
          myMemberId={me.memberId!}
          readOnly={false}
          // The text is read from the box when it is posted, so leaving the box saves nothing.
          onSave={() => undefined}
        />
        <div className="comment-actions">
          <span className="hint">
            {isAdmin && (
              <label className="check-field">
                <input type="checkbox" checked={pinNewUpdate} onChange={(event) => setPinNewUpdate(event.target.checked)} /> Pin to the top
              </label>
            )}
          </span>
          <button type="button" className="btn sm primary" disabled={posting} onMouseDown={keepFocusInBox} onClick={postUpdate}>
            Post update
          </button>
        </div>
      </div>
      {updateToDelete && (
        <div onKeyDown={cancelOnEscape}>
          <div className="scrim" onClick={() => setUpdateToDelete(null)} />
          <DeleteConfirmModal
            heading="Delete this update?"
            text="It disappears for everyone."
            onDelete={() => deleteConfirmedUpdate(updateToDelete)}
            onCancel={() => setUpdateToDelete(null)}
          />
        </div>
      )}
    </section>
  );
}
