import { useState } from "react";
import type { Checkin, CheckinCreate, CheckinEntry, Health, Item, Me, Member, Settings } from "@platform/shared";
import { createCheckins } from "./api";
import { findDayLight, findGoLive, pluralize } from "./checkinStatus";
import { findIndiaDay, findPreviousWorkDay, formatDay, formatDueTime, formatLongDay, isCheckedInToday, isWorkDay } from "./dates";
import { canEditItem } from "./ItemDrawer";
import { healthLabels, kindLabels, statusLabels } from "./itemLabels";
import { showMentionsAsNames, storeMentionsAsIds } from "./RichTextField";

// One row's picked light and typed comment; no light is null.
type Draft = { health: Health | null; note: string };

// Finds my own entry for an item today, the one re-submitting is compared with (decision 15).
function findMyEntryToday(item: Item, checkins: Checkin[], myMemberId: number): CheckinEntry | null {
  const today = findIndiaDay();
  const mine = checkins.find((checkin) => checkin.date === today && checkin.member === myMemberId);
  return mine?.entries.find((entry) => entry.itemId === item.id) ?? null;
}

// "Your check-in" on the Daily check-in page (legacy ckRow and cksubmit, lines 2398 and 2541): one row per project or
// task I own or help on, with the four lights and a comment. Helper rows have no controls (decision 14). Submit sends
// only the rows whose light or comment differ from my entry today (decision 15), all in one request.
export function CheckinForm({
  me,
  items,
  checkins,
  members,
  checkinSettings,
  onSaved,
  showToast,
}: {
  me: Me;
  items: Item[];
  checkins: Checkin[];
  members: Member[];
  checkinSettings: Settings["checkin"];
  onSaved: (savedItems: Item[]) => void;
  showToast: (message: string) => void;
}) {
  const myMemberId = me.memberId!;
  const [drafts, setDrafts] = useState<Record<number, Draft>>({});
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const today = findIndiaDay();
  const editableItems = items.filter((item) => canEditItem(item, me));

  // Gives a row's draft: what was typed, or else my entry today, or else nothing picked (legacy ckInit, line 2397).
  function findDraft(item: Item): Draft {
    if (drafts[item.id]) return drafts[item.id];
    const mine = findMyEntryToday(item, checkins, myMemberId);
    return { health: mine?.h ?? null, note: mine ? showMentionsAsNames(mine.note, members) : "" };
  }

  // Changes a row's draft and clears the error line.
  function changeDraft(item: Item, change: Partial<Draft>) {
    setDrafts((current) => ({ ...current, [item.id]: { ...findDraft(item), ...change } }));
    setError("");
  }

  // Tells whether a row differs from my entry today, so it needs sending.
  function hasChanged(item: Item, health: Health, note: string): boolean {
    const mine = findMyEntryToday(item, checkins, myMemberId);
    return !mine || mine.h !== health || mine.note !== note;
  }

  // Checks every picked row (a comment unless On track), sends the changed ones, and shows how many are saved.
  // With nothing changed it shows the toast without a request. A refusal shows as the error line.
  async function submit() {
    const picked: CheckinCreate["entries"] = [];
    for (const item of editableItems) {
      const draft = findDraft(item);
      if (!draft.health) continue;
      const note = storeMentionsAsIds(draft.note.trim(), members);
      if (draft.health !== "on" && !note) {
        setError(`${item.title}: add a comment for ${healthLabels[draft.health]}.`);
        return;
      }
      picked.push({ itemId: item.id, h: draft.health, note, ...(draft.health === "blocked" && { blocker: note }) });
    }
    if (picked.length === 0) {
      setError("Pick a status for each item, then submit.");
      return;
    }
    const changed = picked.filter((entry) => hasChanged(items.find((item) => item.id === entry.itemId)!, entry.h, entry.note ?? ""));
    setError("");
    setSubmitting(true);
    try {
      const result = changed.length > 0 ? await createCheckins(me.user.id, { entries: changed }) : null;
      const left = editableItems.length - picked.length;
      showToast(`Check-in saved for ${pluralize(picked.length, "item")}${left ? `. ${left} still need a status.` : "."}`);
      setDrafts({});
      if (result) onSaved(result.items);
    } catch (submitError) {
      setError((submitError as Error).message);
    }
    setSubmitting(false);
  }

  // Draws one row: the title, owner and go-live, the kind, status, due and last work day's light, then the lights
  // and comment for items I may check in, or "Only the owner can check in." for the others.
  function renderRow(item: Item) {
    const draft = findDraft(item);
    const goLive = findGoLive(item);
    const previousLight = findDayLight(item, findPreviousWorkDay(today, checkinSettings.days), checkins);
    const needsComment = draft.health !== null && draft.health !== "on";
    return (
      <div key={item.id} className="checkin-row">
        <div>
          <a className="checkin-name" href={`#item-${item.id}`}>
            {item.title}
          </a>
          <div className="checkin-who">
            {members.find((member) => member.id === item.owner)?.name ?? "No owner"}
            {goLive && ` · ${goLive.label} ${formatDay(goLive.day)}`}
          </div>
          <div className="checkin-previous">
            {kindLabels[item.kind]} · {statusLabels[item.status]}
            {item.due && goLive?.label !== "Release" && ` · due ${formatDay(item.due)}`}
            {previousLight ? ` · last work day: ${healthLabels[previousLight]}` : " · no check-in last work day"}
          </div>
        </div>
        {canEditItem(item, me) ? (
          <>
            <div className="checkin-lights" role="group" aria-label={`Status for ${item.title}`}>
              {(Object.keys(healthLabels) as Health[]).map((light) => (
                <button
                  key={light}
                  type="button"
                  className={`health-${light}`}
                  aria-pressed={draft.health === light}
                  onClick={() => changeDraft(item, { health: draft.health === light ? null : light })}
                >
                  {healthLabels[light]}
                </button>
              ))}
            </div>
            <input
              type="text"
              className={needsComment && !draft.note.trim() ? "need" : undefined}
              value={draft.note}
              placeholder={needsComment ? "Required: what is wrong, what you need and from whom" : "Optional: what moved today"}
              aria-label={`Comment for ${item.title}`}
              onChange={(event) => changeDraft(item, { note: event.target.value })}
            />
          </>
        ) : (
          <p className="muted checkin-helper">Only the owner can check in.</p>
        )}
      </div>
    );
  }

  // Draws the body: a day off, no items, or the progress line, the rows, the error line and Submit.
  function renderBody() {
    if (!isWorkDay(today, checkinSettings.days)) return <p className="muted">Today is not a check-in day.</p>;
    if (items.length === 0) return <p className="muted">None of your projects or tasks need a check-in today.</p>;
    const done = items.filter((item) => isCheckedInToday(item) && item.lastCheck?.by === myMemberId).length;
    return (
      <>
        <p className="checkin-progress">
          {done} of {pluralize(items.length, "item")} checked in today. A comment is required for At risk, Blocked and Late.
        </p>
        <div className="checkin-list">{items.map(renderRow)}</div>
        <p className="field-error" role="alert">
          {error}
        </p>
        {editableItems.length > 0 && (
          <div className="checkin-actions">
            <button type="button" className="btn primary" disabled={submitting} onClick={submit}>
              Submit check-in
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <section className="panel" aria-label="Your check-in">
      <h3 className="panel-heading">
        Your check-in{" "}
        <small>
          {formatLongDay(today)} · due by {formatDueTime(checkinSettings.due)} India time
        </small>
      </h3>
      {renderBody()}
    </section>
  );
}
