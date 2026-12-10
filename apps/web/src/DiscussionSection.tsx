import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { Comment, CommentCreate, Me, Member } from "@platform/shared";
import { createComment, deleteComment, fetchComments } from "./api";
import { formatMoment } from "./dates";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { findInitials } from "./ReviewQueueCard";
import { renderRichText, RichTextField, storeMentionsAsIds } from "./RichTextField";

// How often the comments are loaded again, like the pages (Q9).
const refreshMilliseconds = 15_000;

// The drawer's "Discussion" section for an item, goal or request (F17, legacy discSec, line 5300): the comment box on
// top ("Post comment" or Ctrl/Cmd+Enter, with the @ picker), then the comments, newest first. The author or an admin
// may delete a comment; the server decides. It is shown even when the record is view-only for me.
// The comments load again every 15 seconds; the box is not redrawn by that, so text being typed stays.
export function DiscussionSection({
  userId,
  me,
  members,
  recordRef,
  onCommentsChanged,
  showToast,
}: {
  userId: number;
  me: Me;
  members: Member[];
  recordRef: CommentCreate["ref"];
  onCommentsChanged?: () => void;
  showToast: (message: string) => void;
}) {
  const [comments, setComments] = useState<Comment[] | null>(null);
  const [loadError, setLoadError] = useState("");
  // posting disables the button; postingNow stops a second Ctrl/Cmd+Enter before the screen has redrawn.
  const [posting, setPosting] = useState(false);
  const postingNow = useRef(false);
  const [commentToDelete, setCommentToDelete] = useState<Comment | null>(null);
  // Counts posted comments. The comment box is keyed by it, so a posted comment leaves an empty box.
  const [postedCount, setPostedCount] = useState(0);
  const composerRef = useRef<HTMLDivElement>(null);
  const newestLoad = useRef(0);
  const { type, id } = recordRef;

  // Loads the comments when the drawer opens a record, then every 15 seconds.
  useEffect(() => {
    setComments(null);
    loadComments();
    const refreshTimer = setInterval(loadComments, refreshMilliseconds);
    return () => clearInterval(refreshTimer);
  }, [userId, type, id]);

  // Loads the comments. A failed load shows its error in the section. Only the newest load is used, so a slow older
  // answer never replaces a newer list.
  async function loadComments() {
    const thisLoad = ++newestLoad.current;
    try {
      const loaded = await fetchComments(userId, { type, id });
      if (thisLoad !== newestLoad.current) return;
      setComments(loaded);
      setLoadError("");
    } catch (error) {
      if (thisLoad === newestLoad.current) setLoadError((error as Error).message);
    }
  }

  // Loads the comments after a post or delete, and lets the drawer reload the record for its new comment count.
  function reloadAfterChange() {
    loadComments();
    onCommentsChanged?.();
  }

  // Posts the typed comment, with @Name turned into @{memberId} (legacy toTokens). Empty text does nothing, as in
  // legacy ACT.cpost (line 1903). On success the box empties; a refusal is a toast and the text stays.
  async function postComment() {
    const field = composerRef.current!.querySelector("textarea")!;
    const text = storeMentionsAsIds(field.value, members);
    if (!text.trim() || postingNow.current) return;
    postingNow.current = true;
    setPosting(true);
    try {
      await createComment(userId, { ref: { type, id }, text });
      setPostedCount((count) => count + 1);
      showToast("Comment posted");
      reloadAfterChange();
    } catch (error) {
      showToast((error as Error).message);
    }
    postingNow.current = false;
    setPosting(false);
  }

  // Keeps the focus in the comment box when the mouse presses "Post comment". Leaving the box would hide its formatting
  // bar and move the button up, so the click would land beside it and nothing would be posted.
  function keepFocusInBox(event: MouseEvent) {
    event.preventDefault();
  }

  // Posts with Ctrl/Cmd+Enter in the comment box (legacy line 1905). The @ picker takes Enter first while it is open.
  function postOnControlEnter(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.key !== "Enter") return;
    event.preventDefault();
    postComment();
  }

  // Deletes the confirmed comment for good (legacy ACT.cdel, line 1904). Success shows no toast, as in legacy;
  // a refusal shows the server's message.
  async function deleteConfirmedComment(comment: Comment) {
    setCommentToDelete(null);
    try {
      await deleteComment(userId, comment.id);
      reloadAfterChange();
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Closes the confirm box on Escape and keeps the key from the drawer, which would close itself.
  function cancelOnEscape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    setCommentToDelete(null);
  }

  // Names who wrote a comment: the member's name, or "Someone" when unknown. An AI draft says "AI draft · asked by
  // <name>", or just "AI draft" when the asker is unknown, as legacy does when there is no asker (line 5304).
  function describeAuthor(comment: Comment, author: Member | undefined): string {
    if (comment.kind !== "ai") return author?.name ?? "Someone";
    return author ? `AI draft · asked by ${author.name}` : "AI draft";
  }

  // Draws one comment: avatar (✦ for an AI draft), author, time, the Check-in tag, Delete for its author or an admin,
  // and the text with its marks.
  function renderComment(comment: Comment) {
    const author = members.find((member) => member.id === comment.by);
    const isAiDraft = comment.kind === "ai";
    const canDelete = comment.by === me.memberId || me.role === "admin";
    return (
      <li key={comment.id} className={isAiDraft ? "comment ai" : "comment"}>
        {isAiDraft ? (
          <span className="ai-mark" aria-hidden="true">
            ✦
          </span>
        ) : (
          <span className="avatar" style={{ background: author?.color ?? "#626265" }} title={author?.name ?? "Someone"}>
            {author ? findInitials(author.name) : "–"}
          </span>
        )}
        <div className="comment-body">
          <div className="comment-head">
            <b>{describeAuthor(comment, author)}</b>
            <span className="muted">{formatMoment(comment.at)}</span>
            {comment.kind === "checkin" && <span className="tag line">Check-in</span>}
            {canDelete && (
              <button type="button" className="link-button danger comment-delete" onClick={() => setCommentToDelete(comment)}>
                Delete
              </button>
            )}
          </div>
          <div className="rich-text">{renderRichText(comment.text, members, me.memberId!)}</div>
        </div>
      </li>
    );
  }

  return (
    <section className="drawer-section" aria-label="Discussion">
      <h3>
        Discussion <span className="muted section-count">{comments?.length ?? 0}</span>
      </h3>
      <div ref={composerRef} className="comment-composer" onKeyDown={postOnControlEnter}>
        <RichTextField
          key={postedCount}
          label={<span className="visually-hidden">Comment</span>}
          value=""
          placeholder="Write a comment. Type @ to mention someone; they get a notification."
          members={members}
          myMemberId={me.memberId!}
          readOnly={false}
          // The text is read from the box when it is posted, so leaving the box saves nothing.
          onSave={() => undefined}
        />
        <div className="comment-actions">
          <span className="hint">Ctrl/Cmd + Enter to post</span>
          <button type="button" className="btn sm primary" disabled={posting} onMouseDown={keepFocusInBox} onClick={postComment}>
            Post comment
          </button>
        </div>
      </div>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!comments && !loadError && <p className="muted">Loading…</p>}
      {comments && comments.length > 0 && (
        <ul className="comment-list" aria-label="Comments">
          {comments.map(renderComment)}
        </ul>
      )}
      {commentToDelete && (
        <div onKeyDown={cancelOnEscape}>
          <div className="scrim" onClick={() => setCommentToDelete(null)} />
          <DeleteConfirmModal
            heading="Delete this comment?"
            text="This cannot be undone."
            onDelete={() => deleteConfirmedComment(commentToDelete)}
            onCancel={() => setCommentToDelete(null)}
          />
        </div>
      )}
    </section>
  );
}
