import { useRef, useState } from "react";
import type { Item, Me, Member } from "@platform/shared";
import { renderRichText, storeMentionsAsIds } from "./RichTextField";

// The legacy toast when "Send back" has no note (legacy sendback, line 1956).
export const sendBackNeedsNote = "Add a note so the owner knows what to change.";

// The drawer's "Review" section (F5, legacy reviewSec, line 1948). Open work: "Submit for review" with what the
// reviewer should check, for people who may edit the item. Work in review: "Waiting for review" with that ask,
// and for approvers "Approve & close" (optional note) and "Send back" (note required). Closed work: nothing.
// Work sent back shows the review note, which legacy shows as the comment "Review: <note>" in the discussion.
// Each action answers whether the server saved it.
export function ReviewSection({
  item,
  me,
  members,
  canEdit,
  onSubmit,
  onApprove,
  onSendBack,
  showToast,
}: {
  item: Item;
  me: Me;
  members: Member[];
  canEdit: boolean;
  onSubmit: (ask: string) => Promise<boolean>;
  onApprove: (note: string) => Promise<boolean>;
  onSendBack: (note: string) => Promise<boolean>;
  showToast: (message: string) => void;
}) {
  const [ask, setAsk] = useState("");
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);

  // Runs one review action, keeping its button disabled until the server answers, and empties the box once it is saved.
  async function runAction(action: () => Promise<boolean>, clearText: () => void) {
    setSending(true);
    if (await action()) clearText();
    setSending(false);
  }

  // Sends the work back, or asks for the note first like the legacy page.
  function sendBack() {
    if (!note.trim()) {
      showToast(sendBackNeedsNote);
      noteRef.current?.focus();
      return;
    }
    runAction(() => onSendBack(note), () => setNote(""));
  }

  if (item.status === "done" || item.status === "dropped") return null;
  if (item.status === "review") {
    return (
      <section className="drawer-section" aria-label="Review">
        <h3>Review</h3>
        <p className="review-line">
          Waiting for review{item.reviewAsk ? <>: {renderRichText(item.reviewAsk, members, me.memberId!)}</> : "."}
        </p>
        {me.can.approve && (
          <div className="add-row">
            <input
              ref={noteRef}
              type="text"
              aria-label="Note for the owner (needed to send back)"
              placeholder="Note for the owner (needed to send back)"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button type="button" className="btn sm primary" disabled={sending} onClick={() => runAction(() => onApprove(note), () => setNote(""))}>
              Approve &amp; close
            </button>
            <button type="button" className="btn sm" disabled={sending} onClick={sendBack}>
              Send back
            </button>
          </div>
        )}
      </section>
    );
  }
  if (!canEdit) return null;
  return (
    <section className="drawer-section" aria-label="Review">
      <h3>Review</h3>
      {item.status === "revise" && item.reviewNote && <p className="review-line">Review: {item.reviewNote}</p>}
      <div className="add-row">
        <input
          type="text"
          aria-label="What should the reviewer check? (optional)"
          placeholder="What should the reviewer check? (optional)"
          value={ask}
          onChange={(event) => setAsk(event.target.value)}
        />
        <button type="button" className="btn sm" disabled={sending} onClick={() => runAction(() => onSubmit(storeMentionsAsIds(ask, members)), () => setAsk(""))}>
          Submit for review
        </button>
      </div>
    </section>
  );
}
