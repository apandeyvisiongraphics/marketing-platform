import type { Item } from "@platform/shared";
import { findIndiaDay, formatDay } from "./dates";

// The My work "Done in the last 7 days" panel (legacy line 2210): the closed work struck through, with its close day.
export function MyWorkDone({ doneItems }: { doneItems: Item[] }) {
  return (
    <section className="panel" aria-label="Done in the last 7 days">
      <h2 className="panel-heading">
        Done in the last 7 days <small className="muted">{doneItems.length}</small>
      </h2>
      <div className="rows">
        {doneItems.length === 0 && <p className="muted review-line">Nothing finished this week yet.</p>}
        {doneItems.map((item) => (
          <a key={item.id} className="row-link health-done" href={`#item-${item.id}`}>
            <span>
              <b className="struck">{item.title}</b>
            </span>
            <small>{formatDay(findIndiaDay(new Date(item.doneAt!)))}</small>
          </a>
        ))}
      </div>
    </section>
  );
}
