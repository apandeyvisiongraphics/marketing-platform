import { useState } from "react";
import type { CheckinCreate, Health, Item, Member, Settings } from "@platform/shared";
import { findIndiaDay, findMinutesUntilDue, formatDay, formatDueTime, formatMoment, isCheckedInToday, isWorkDay, needsCheckin } from "./dates";
import { healthLabels } from "./itemLabels";
import { renderRichText, RichTextField } from "./RichTextField";

// One item's light, note and blocker, as POST /api/checkins takes it.
type CheckinEntryInput = CheckinCreate["entries"][number];

// Counts the different people @mentioned in the texts, written @{memberId} (legacy idsIn, line 1295).
function countMentions(texts: string[]): number {
  return new Set(texts.flatMap((text) => [...text.matchAll(/@\{(\d+)\}/g)].map((match) => match[1]))).size;
}

// Builds the toast after an update is posted (legacy cmpgo, line 2390): "Update posted", with the mentions sent when there are any.
function describePosted(mentionCount: number): string {
  if (mentionCount === 0) return "Update posted";
  return `Update posted and ${mentionCount} ${mentionCount === 1 ? "mention" : "mentions"} sent`;
}

// Checks the form like legacy cmpgo (line 2386): a light, a note even for On track, and a blocker for Blocked.
// Gives the first problem, or "" when the form is ready to post.
function findFormProblem(health: Health | null, note: string, blocker: string): string {
  if (!health) return "Pick a status: On track, At risk, Blocked or Late.";
  if (!note.trim()) return "Add one line on what happened today.";
  if (health === "blocked" && !blocker.trim()) return "Blocked needs a blocker: what is stopping this and who can clear it.";
  return "";
}

// The drawer's "Post today's update" box of an open task or project (F6, legacy cmpSec, line 2375): the status line
// (legacy updTxt), the latest check-in, and for people who may edit the item the form with the four lights, what
// happened today and the blocker. A post is today's check-in of this one item; the server checks it again and its
// refusal shows as the error line. No Undo: the spec names no route to take a check-in back.
export function CheckinSection({
  item,
  members,
  myMemberId,
  checkinSettings,
  canEdit,
  onPost,
  showToast,
}: {
  item: Item;
  members: Member[];
  myMemberId: number;
  checkinSettings: Settings["checkin"];
  canEdit: boolean;
  onPost: (entry: CheckinEntryInput) => Promise<void>;
  showToast: (message: string) => void;
}) {
  const [health, setHealth] = useState<Health | null>(null);
  const [note, setNote] = useState("");
  const [blocker, setBlocker] = useState("");
  const [error, setError] = useState("");
  const [posting, setPosting] = useState(false);
  // Counts posts, so the text fields are drawn again empty after each one.
  const [postCount, setPostCount] = useState(0);

  if (item.kind === "routine" || item.status === "done" || item.status === "dropped" || item.archived) return null;

  // Finds a member's name, or the fallback like legacy mname().
  function findName(memberId: number, fallback: string): string {
    return members.find((member) => member.id === memberId)?.name ?? fallback;
  }

  // Picks a light, or clears it when it is already picked (legacy cmph, line 2384), and clears the error line.
  function pickHealth(picked: Health) {
    setHealth(health === picked ? null : picked);
    setError("");
  }

  // Checks the form, posts the update, then empties the form and shows the toast. A refusal shows as the error line.
  // The blocker is sent only for Blocked, as the server keeps no blocker for the other lights.
  async function post() {
    const problem = findFormProblem(health, note, blocker);
    if (problem) {
      setError(problem);
      return;
    }
    const entry: CheckinEntryInput = { itemId: item.id, h: health!, note, ...(health === "blocked" && { blocker }) };
    setError("");
    setPosting(true);
    try {
      await onPost(entry);
      setHealth(null);
      setNote("");
      setBlocker("");
      setPostCount((count) => count + 1);
      showToast(describePosted(countMentions([note, entry.blocker ?? ""])));
    } catch (postError) {
      setError((postError as Error).message);
    }
    setPosting(false);
  }

  // Draws the status line right of the heading (legacy updTxt, line 2330): checked in today, late, due, or nothing.
  function renderStatusLine() {
    const lastCheck = item.lastCheck;
    if (lastCheck && isCheckedInToday(item)) {
      const name = findName(lastCheck.by, "");
      return <span className="checkin-state ok">Checked in {formatMoment(lastCheck.at).toLowerCase()}{name && ` · ${name}`}</span>;
    }
    if (!needsCheckin(item) || !isWorkDay(findIndiaDay(), checkinSettings.days)) return null;
    if (findMinutesUntilDue(checkinSettings.due) <= 0) return <span className="checkin-state late">No check-in today</span>;
    return <span className="checkin-state due">Check-in due by {formatDueTime(checkinSettings.due)}</span>;
  }

  // Draws the latest check-in: its light, day, who, note, a blocker that differs from the note, and the streak
  // when today is checked in. With none: "No check-in yet."
  function renderLastCheck() {
    const lastCheck = item.lastCheck;
    if (!lastCheck) return <p className="checkin-last muted">No check-in yet.</p>;
    return (
      <p className={`checkin-last health-${lastCheck.h}`}>
        <span className="pill">{healthLabels[lastCheck.h]}</span>{" "}
        <span className="muted">
          {lastCheck.date === findIndiaDay() ? "today" : formatDay(lastCheck.date)} · {findName(lastCheck.by, "someone")}
        </span>
        {lastCheck.note && <> · {renderRichText(lastCheck.note, members, myMemberId)}</>}
        {lastCheck.blocker && lastCheck.blocker !== lastCheck.note && (
          <>
            <br />
            <span className="checkin-blocker">Blocker: {renderRichText(lastCheck.blocker, members, myMemberId)}</span>
          </>
        )}
        {item.streak > 1 && isCheckedInToday(item) && (
          <>
            {" "}
            <span className="tag">{item.streak}-day streak</span>
          </>
        )}
      </p>
    );
  }

  return (
    <section className="drawer-section checkin-box" aria-label="Post today's update">
      <h3>
        Post today's update {renderStatusLine()}
      </h3>
      {renderLastCheck()}
      {canEdit && (
        <>
          <div className="button-row health-lights" role="group" aria-label="Status light">
            {(Object.keys(healthLabels) as Health[]).map((light) => (
              <button key={light} type="button" className={`health-${light}`} aria-pressed={health === light} onClick={() => pickHealth(light)}>
                {healthLabels[light]}
              </button>
            ))}
          </div>
          <RichTextField
            key={`note-${postCount}`}
            label="What happened today"
            value={note}
            placeholder="One line is enough. Type @ to tag someone."
            members={members}
            myMemberId={myMemberId}
            readOnly={false}
            onSave={setNote}
          />
          <RichTextField
            key={`blocker-${postCount}`}
            label={
              <>
                Blocker and who can clear it <span className="hint">required when Blocked</span>
              </>
            }
            value={blocker}
            placeholder="What is stopping this? Type @ to tag the person you need."
            members={members}
            myMemberId={myMemberId}
            readOnly={false}
            onSave={setBlocker}
          />
          <div className="button-line">
            <button type="button" className="btn primary" disabled={posting} onClick={post}>
              Post update
            </button>
            <span className="field-error" role="alert">
              {error}
            </span>
          </div>
        </>
      )}
    </section>
  );
}
