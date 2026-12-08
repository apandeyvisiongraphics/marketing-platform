import type { Item, ItemUpdate, Member } from "@platform/shared";
import { findIndiaDay, formatDay } from "./dates";
import { memberOptions, readCode } from "./options";
import { RichTextField } from "./RichTextField";

// Says why a blocker escalates, like legacy escInfo (line 3840): the fix date passed, or it has been blocked longer
// than the escalation days. Empty when neither, or when the item is closed or archived.
function describeEscalation(item: Item, escalationDays: number): string {
  if (item.archived || item.status === "done" || item.status === "dropped") return "";
  if (item.blockEta && item.blockEta < findIndiaDay()) return `Fix date passed (${formatDay(item.blockEta)})`;
  const blockedFor = item.blockedSince ? Date.now() - Date.parse(item.blockedSince) : 0;
  if (blockedFor > escalationDays * 864e5) return `Blocked ${Math.floor(blockedFor / 864e5)} days`;
  return "";
}

// The drawer's "Blocker" section of work that is Waiting or blocked (F26, legacy blockSec, line 3744): what is blocking
// it, who can clear it, or the department or outside party, and the expected fix date, with the escalation reason
// as a red tag and when it was blocked. Each field saves when it changes; the server notifies the blocker owner and
// runs the escalation. The drawer shows this section only for work that is not a routine.
export function BlockerSection({
  item,
  members,
  myMemberId,
  escalationDays,
  canEdit,
  onSave,
}: {
  item: Item;
  members: Member[];
  myMemberId: number;
  escalationDays: number;
  canEdit: boolean;
  onSave: (changes: ItemUpdate) => void;
}) {
  const escalation = describeEscalation(item, escalationDays);
  const blockedSince = item.blockedSince ? formatDay(findIndiaDay(new Date(item.blockedSince))) : "today";

  return (
    <section className="drawer-section blocker-box" aria-label="Blocker">
      <h3>
        Blocker {escalation && <span className="tag bad">{escalation}</span>}
      </h3>
      <RichTextField
        label="What is blocking this"
        value={item.blockNote}
        placeholder="What is stopping the work? Type @ to tag someone."
        members={members}
        myMemberId={myMemberId}
        readOnly={!canEdit}
        onSave={(blockNote) => onSave({ blockNote })}
      />
      <div className="field-grid">
        <label className="field">
          Who can clear it
          <select
            defaultValue={item.blockWho ?? ""}
            disabled={!canEdit}
            onChange={(event) => onSave({ blockWho: event.target.value === "" ? null : Number(event.target.value) })}
          >
            <option value="">Not a team member</option>
            {memberOptions(members, item.blockWho)}
          </select>
        </label>
        <label className="field">
          Or department / outside party
          <input
            type="text"
            placeholder="e.g. Sales, IT, printer, client"
            defaultValue={item.blockDept ?? ""}
            readOnly={!canEdit}
            onBlur={(event) => readCode(event.target.value) !== item.blockDept && onSave({ blockDept: readCode(event.target.value) })}
          />
        </label>
        <label className="field">
          Expected fix date
          <input
            type="date"
            defaultValue={item.blockEta ?? ""}
            readOnly={!canEdit}
            onBlur={(event) => readCode(event.target.value) !== item.blockEta && onSave({ blockEta: readCode(event.target.value) })}
          />
        </label>
      </div>
      <p className="muted section-note">
        Blocked since {blockedSince}. It escalates to Amit when the fix date passes or after {escalationDays} days.
      </p>
    </section>
  );
}
