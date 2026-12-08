import { useEffect, useState } from "react";
import type { Item, ItemUpdate, Member } from "@platform/shared";
import { fetchAllItems } from "./api";
import { formatDay, isOverdue } from "./dates";
import { statusLabels } from "./itemLabels";

// Tells whether work is still open: not archived, not closed and not dropped (legacy isOpen, line 1314).
function isOpenItem(item: Item): boolean {
  return !item.archived && item.status !== "done" && item.status !== "dropped";
}

// Finds the open items this one waits on that may delay it (legacy depRisk, line 3437): overdue, or due after it.
function findDelayingItems(item: Item, waitedOn: Item[]): Item[] {
  return waitedOn.filter((other) => isOpenItem(other) && (isOverdue(other) || (item.due !== null && other.due !== null && other.due > item.due)));
}

// Orders items by title the way legacy by('title') does (line 1186).
function compareTitles(first: Item, second: Item): number {
  if (first.title < second.title) return -1;
  return first.title > second.title ? 1 : 0;
}

// The drawer's "Waiting on" section of a task or project (F27, legacy depSec, line 3439): the "⛓ Waiting on N" tag
// with "may delay", a "May delay this" banner, one chip per item it waits on (open it, or remove it), a picker of
// open work to add, and "Holding up" with the work that waits on this one. It loads every item to name them.
// The server decides who may change the list; its refusals show as toasts.
export function WaitingOnSection({
  item,
  userId,
  members,
  canEdit,
  onSave,
  onOpenItem,
}: {
  item: Item;
  userId: number;
  members: Member[];
  canEdit: boolean;
  onSave: (changes: ItemUpdate) => void;
  onOpenItem: (itemId: number) => void;
}) {
  const [allItems, setAllItems] = useState<Item[] | null>(null);
  const [loadError, setLoadError] = useState("");

  // Loads every item once when the section opens; an answer after the section closed is ignored.
  useEffect(() => {
    let cancelled = false;
    fetchAllItems(userId)
      .then((loaded) => {
        if (!cancelled) setAllItems(loaded);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);

  // Finds a member's name, or "No owner" like legacy mname().
  function findOwnerName(memberId: number | null): string {
    return members.find((member) => member.id === memberId)?.name ?? "No owner";
  }

  // Draws the list, the picker and "Holding up" once every item is loaded.
  function renderLoaded(everyItem: Item[]) {
    const waitedOn = item.dependsOn.map((id) => everyItem.find((other) => other.id === id)).filter((other) => other !== undefined);
    const openWaitedOn = waitedOn.filter(isOpenItem);
    const delaying = findDelayingItems(item, waitedOn);
    const holdingUp = everyItem.filter((other) => other.dependsOn.includes(item.id) && !other.archived);
    const choices = everyItem
      .filter((other) => other.id !== item.id && other.kind !== "routine" && isOpenItem(other) && !item.dependsOn.includes(other.id))
      .sort(compareTitles);
    return (
      <>
        {openWaitedOn.length > 0 && isOpenItem(item) && (
          <p className="section-note">
            <span className={`tag ${delaying.length > 0 ? "warn" : "line"}`} title={`Waiting on: ${openWaitedOn.map((other) => other.title).join(", ")}`}>
              ⛓ Waiting on {openWaitedOn.length}
              {delaying.length > 0 && " · may delay"}
            </span>
          </p>
        )}
        {delaying.length > 0 && (
          <p className="banner">
            May delay this: {delaying.map((other) => other.title + (isOverdue(other) ? " (overdue)" : ` (due ${formatDay(other.due)})`)).join(", ")}
          </p>
        )}
        {waitedOn.length > 0 ? (
          <ul className="chips plain-list" aria-label="Waiting on">
            {waitedOn.map((other) => (
              <li key={other.id} className="tag line">
                {isOpenItem(other) ? "" : "✓ "}
                <button type="button" className="link-button" onClick={() => onOpenItem(other.id)}>
                  {other.title}
                </button>
                {` · ${statusLabels[other.status]}`}
                {other.due && ` · ${formatDay(other.due)}`}
                {canEdit && (
                  <button
                    type="button"
                    className="link-button"
                    aria-label={`Remove ${other.title}`}
                    onClick={() => onSave({ dependsOn: item.dependsOn.filter((id) => id !== other.id) })}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted section-note">Nothing. Link the tasks this one relies on.</p>
        )}
        {canEdit && (
          <div className="add-row">
            <select aria-label="Add a task this relies on" value="" onChange={(event) => event.target.value && onSave({ dependsOn: [...item.dependsOn, Number(event.target.value)] })}>
              <option value="">+ Waits on…</option>
              {choices.map((other) => (
                <option key={other.id} value={other.id}>
                  {other.title} · {findOwnerName(other.owner)}
                </option>
              ))}
            </select>
          </div>
        )}
        {holdingUp.length > 0 && (
          <p className="muted section-note" role="group" aria-label="Holding up">
            Holding up:{" "}
            {holdingUp.map((other, index) => (
              <span key={other.id}>
                {index > 0 && ", "}
                <button type="button" className="link-button" onClick={() => onOpenItem(other.id)}>
                  {other.title}
                </button>
              </span>
            ))}
          </p>
        )}
      </>
    );
  }

  return (
    <section className="drawer-section" aria-label="Waiting on">
      <h3>Waiting on</h3>
      {loadError && (
        <p className="banner" role="alert">
          {loadError}
        </p>
      )}
      {!loadError && !allItems && <p className="muted section-note">Loading…</p>}
      {allItems && renderLoaded(allItems)}
    </section>
  );
}
