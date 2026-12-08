import type { Item, Member } from "@platform/shared";
import { findIndiaDay, formatDay } from "./dates";

// The drawer's "Due date changes" (F19, legacy dueHistSec, line 3430): each applied change, oldest first, with who
// moved it, when and why, tinted green when earlier and red when later. A change of another date, such as the
// publish date, starts with that date's name, which legacy leaves out.
export function DueChangesSection({ item, members }: { item: Item; members: Member[] }) {
  if (item.dueHist.length === 0) return null;
  return (
    <section className="drawer-section" aria-label="Due date changes">
      <h3>Due date changes</h3>
      <div className="rows">
        {item.dueHist.map((change) => (
          <div key={change.id} className={`date-change-row ${change.to < change.from ? "earlier" : "later"}`}>
            <b>
              {change.field && `${change.field}: `}
              {formatDay(change.from)} → {formatDay(change.to)}
            </b>{" "}
            · {members.find((member) => member.id === change.by)?.name ?? "someone"} · {formatDay(findIndiaDay(new Date(change.at)))}
            <br />
            <span>{change.reason}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
