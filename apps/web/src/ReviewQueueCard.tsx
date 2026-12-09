import { useRef, useState } from "react";
import type { Item, Me, Member, Settings } from "@platform/shared";
import { formatMoment } from "./dates";
import { kindLabels } from "./itemLabels";
import { renderRichText } from "./RichTextField";
import { sendBackNeedsNote } from "./ReviewSection";

// Gives a member's initials for the round avatar, like the legacy initials() (line 1278).
export function findInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => word[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

// One item waiting for review on the Review queue page (F5, legacy VIEWR.review, line 2955): its title, kind,
// work type and brand; who sent it, when, and what to check; its files and links (none until slice 2d);
// and for approvers "Approve & close", "Send back" (note required) and "Open". Others get "Open" only.
// Each action answers whether the server saved it.
export function ReviewQueueCard({
  item,
  me,
  members,
  settings,
  onOpen,
  onApprove,
  onSendBack,
  showToast,
}: {
  item: Item;
  me: Me;
  members: Member[];
  settings: Settings;
  onOpen: () => void;
  onApprove: (note: string) => Promise<boolean>;
  onSendBack: (note: string) => Promise<boolean>;
  showToast: (message: string) => void;
}) {
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);
  const noteRef = useRef<HTMLInputElement>(null);
  const sender = members.find((member) => member.id === (item.reviewBy ?? item.owner));
  const workType = settings.workTypes.find((value) => value.id === item.type);
  const brand = settings.brands.find((value) => value.id === item.brand);

  // Runs one review action, keeping the buttons disabled until the server answers.
  async function runAction(action: (note: string) => Promise<boolean>) {
    setSending(true);
    await action(note);
    setSending(false);
  }

  // Sends the work back, or asks for the note first and puts the cursor in it, like the legacy page.
  function sendBack() {
    if (!note.trim()) {
      showToast(sendBackNeedsNote);
      noteRef.current?.focus();
      return;
    }
    runAction(onSendBack);
  }

  return (
    <article className="panel review-card" aria-label={item.title}>
      <div className="title-row">
        <a className="review-card-title" href={`#item-${item.id}`}>
          {item.title}
        </a>
        <span className="tag line">{kindLabels[item.kind]}</span>
        {workType && <span className="tag">{workType.name}</span>}
        {brand && (
          <span className="tag">
            <span className="dot" style={{ background: brand.color ?? "#8e8e92" }} />
            {brand.name}
          </span>
        )}
      </div>
      <p className="review-line">
        <span className="avatar" style={{ background: sender?.color ?? "#626265" }} title={sender?.name ?? "No owner"}>
          {sender ? findInitials(sender.name) : "–"}
        </span>{" "}
        <b>{sender?.name ?? "No owner"}</b> sent this{item.reviewAt && ` ${formatMoment(item.reviewAt)}`}
        {item.reviewAsk ? <>: {renderRichText(item.reviewAsk, members, me.memberId!)}</> : "."}
      </p>
      <p className="muted review-files">No files or links attached.</p>
      {me.can.approve ? (
        <div className="add-row">
          <input
            ref={noteRef}
            type="text"
            aria-label="Note (needed to send back)"
            placeholder="Note (needed to send back)"
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
          <button type="button" className="btn sm primary" disabled={sending} onClick={() => runAction(onApprove)}>
            Approve &amp; close
          </button>
          <button type="button" className="btn sm" disabled={sending} onClick={sendBack}>
            Send back
          </button>
          <button type="button" className="btn sm" onClick={onOpen}>
            Open
          </button>
        </div>
      ) : (
        <button type="button" className="btn sm" onClick={onOpen}>
          Open
        </button>
      )}
    </article>
  );
}
