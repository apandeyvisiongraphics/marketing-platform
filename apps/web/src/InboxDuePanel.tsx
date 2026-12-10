import type { Item } from "@platform/shared";
import { describeDistance, findIndiaDay, formatDay, isOverdue } from "./dates";
import { isOpenWorkOf } from "./itemFilters";
import { findHealthClass, kindLabels } from "./itemLabels";

// The Inbox's "Due today or overdue" panel (legacy VIEWR.inbox, line 2183): my open non-routine work, as owner or
// helper, due on or before today in India. Each row opens the item drawer. Hidden when nothing is due.
export function InboxDuePanel({ items, memberId }: { items: Item[]; memberId: number }) {
  const today = findIndiaDay();
  const dueItems = items.filter((item) => isOpenWorkOf(item, memberId) && item.due !== null && item.due <= today);
  if (dueItems.length === 0) return null;
  return (
    <section className="panel" aria-label="Due today or overdue">
      <h2 className="panel-heading">
        Due today or overdue <small className="muted">{dueItems.length}</small>
      </h2>
      <div className="rows">
        {dueItems.map((item) => (
          <a key={item.id} className={`row-link ${findHealthClass(item)}`} href={`#item-${item.id}`}>
            <span>
              <b>{item.title}</b>
              <br />
              <small>{kindLabels[item.kind]}</small>
            </span>
            <small className={isOverdue(item) ? "overdue" : "due-today"}>{`Due ${formatDay(item.due)} · ${describeDistance(item.due!)}`}</small>
          </a>
        ))}
      </div>
    </section>
  );
}
