import type { Item, Member } from "@platform/shared";
import { describeDistance, findIndiaDay, formatDay, isOverdue } from "./dates";
import { healthLabels, isClosedStatus } from "./itemLabels";
import { findInitials } from "./ReviewQueueCard";
import { renderRichText } from "./RichTextField";

// How many rows the panel shows before "See all N" (legacy attentionPanel, line 2137).
const shownRowCount = 10;

// Why an item needs attention and the colour of its row edge (legacy attentionPanel, lines 2129-2133).
type AttentionReason = { healthClass: string; why: string };

// Finds why an item needs attention, in the legacy order: a Blocked, Late or At risk light on open work, with the last
// check-in note and blocker; else past its due date; else a project milestone that passed undone.
function findAttentionReason(item: Item): AttentionReason {
  const health = item.health;
  if (item.kind !== "routine" && !isClosedStatus(item.status) && (health === "blocked" || health === "late" || health === "risk")) {
    const note = item.lastCheck?.note ? `: ${item.lastCheck.note}` : "";
    const blocker = item.lastCheck?.blocker && item.lastCheck.blocker !== item.lastCheck.note ? ` · Blocker: ${item.lastCheck.blocker}` : "";
    return { healthClass: health === "risk" ? "health-risk" : "health-late", why: `${healthLabels[health]}${note}${blocker}` };
  }
  if (isOverdue(item)) return { healthClass: "health-late", why: `Due ${formatDay(item.due)} · ${describeDistance(item.due!)}` };
  const passed = item.milestones
    .filter((milestone) => !milestone.done && milestone.date !== null && milestone.date < findIndiaDay())
    .sort((first, second) => first.date!.localeCompare(second.date!) || first.order - second.order)[0];
  return { healthClass: "health-risk", why: `Milestone passed: ${passed?.name ?? ""} (${formatDay(passed?.date ?? null)})` };
}

// Home's "Needs attention" panel (F22, legacy attentionPanel, line 2126): the items the server lists, in its order,
// the first 10 with why and the owner's avatar, each opening the item; "See all N" opens My work for everyone.
export function HomeAttentionPanel({
  itemIds,
  items,
  members,
  myMemberId,
  onSeeAll,
}: {
  itemIds: number[];
  items: Item[];
  members: Member[];
  myMemberId: number;
  onSeeAll: () => void;
}) {
  const attentionItems = itemIds.map((itemId) => items.find((item) => item.id === itemId)).filter((item) => item !== undefined);
  return (
    <section className="panel" aria-label="Needs attention">
      <h2 className="panel-heading">
        Needs attention <small className="muted">{attentionItems.length}</small>
      </h2>
      <div className="rows">
        {attentionItems.slice(0, shownRowCount).map((item) => {
          const reason = findAttentionReason(item);
          const owner = members.find((member) => member.id === item.owner);
          return (
            <a key={item.id} className={`row-link ${reason.healthClass}`} href={`#item-${item.id}`}>
              <span>
                <b>{item.title}</b>
                <br />
                <small>{renderRichText(reason.why, members, myMemberId)}</small>
              </span>
              <span className="avatar" style={{ background: owner?.color ?? "#626265" }} title={owner?.name ?? "No owner"}>
                {owner ? findInitials(owner.name) : "–"}
              </span>
            </a>
          );
        })}
        {attentionItems.length > shownRowCount && (
          <button type="button" className="link-button" onClick={onSeeAll}>
            See all {attentionItems.length}
          </button>
        )}
        {attentionItems.length === 0 && <p className="muted">Nothing blocked, late, at risk or overdue.</p>}
      </div>
    </section>
  );
}
