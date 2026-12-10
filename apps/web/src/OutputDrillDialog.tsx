import { useId, type KeyboardEvent } from "react";
import type { Item, ListValue, Me, Member } from "@platform/shared";
import { formatDay, formatPeriod } from "./dates";
import { canEditItem } from "./ItemDrawer";
import { activityTypeOptions } from "./options";
import { isKnownActivityType, type OutputEvent } from "./outputEvents";

// How many entries the drill-down lists at most, the newest (legacy outDrill, line 4464).
const shownEntryLimit = 300;

// Says a count with its word, "1 entry" or "3 entries" (legacy plural, line 1188).
function countWith(count: number, singular: string, pluralWord: string): string {
  return `${count} ${count === 1 ? singular : pluralWord}`;
}

// The drill-down dialog of one matrix number, a person or the untagged work (legacy outDrill, line 4456): heading
// "<type> · <column>", "N entries · M activities", then each entry newest first with its activity type, owner, brand
// and "approved <day>" or "routine ticked · <period>", and its quantity. Untagged work the person may edit gets a
// "Set activity type…" select. "Close", the scrim and Escape close it. With nothing it says "Nothing here.".
export function OutputDrillDialog({
  heading,
  events,
  me,
  members,
  brands,
  activityTypes,
  onSetActivityType,
  onClose,
}: {
  heading: string;
  events: OutputEvent[];
  me: Me;
  members: Member[];
  brands: ListValue[];
  activityTypes: ListValue[];
  onSetActivityType: (item: Item, actType: string) => void;
  onClose: () => void;
}) {
  const headingId = useId();
  const activityCount = events.reduce((sum, event) => sum + event.item.qty, 0);

  // Closes the dialog with Escape, like the other dialogs.
  function closeOnEscape(event: KeyboardEvent) {
    if (event.key === "Escape") onClose();
  }

  // Draws one entry: the title linking to the item, its details, the select for untagged work and its quantity.
  function renderEntry(event: OutputEvent, index: number) {
    const { item } = event;
    const isTagged = isKnownActivityType(item.actType, activityTypes);
    const details = [
      activityTypes.find((activityType) => activityType.id === item.actType)?.name ?? "No activity type",
      members.find((member) => member.id === event.owner)?.name ?? "No owner",
      ...(item.brand ? [brands.find((brand) => brand.id === item.brand)?.name ?? item.brand] : []),
      event.periodKey === null ? `approved ${formatDay(event.day)}` : `routine ticked · ${formatPeriod(item.cadence ?? "daily", event.periodKey, true)}`,
    ];
    return (
      <div key={`${item.id}-${event.periodKey ?? "work"}-${index}`} className={`row-link ${isTagged ? "health-done" : "health-late"}`}>
        <span>
          <a className="row-link-title" href={`#item-${item.id}`}>
            <b>{item.title}</b>
          </a>
          <br />
          <small>{details.join(" · ")}</small>
        </span>
        <span className="row-link-actions">
          {!isTagged && canEditItem(item, me) && (
            <select aria-label="Set activity type…" value="" onChange={(change) => change.target.value && onSetActivityType(item, change.target.value)}>
              <option value="">Set activity type…</option>
              {activityTypeOptions(activityTypes, null)}
            </select>
          )}
          <span className="output-quantity">×{item.qty}</span>
        </span>
      </div>
    );
  }

  return (
    <>
      <div className="scrim" onClick={onClose} />
      <div className="modal output-drill" role="dialog" aria-modal="true" aria-labelledby={headingId} onKeyDown={closeOnEscape}>
        <h2 id={headingId}>{heading}</h2>
        <p className="modal-note muted">
          {countWith(events.length, "entry", "entries")} · {countWith(activityCount, "activity", "activities")}
        </p>
        <div className="rows">
          {events.slice(0, shownEntryLimit).map(renderEntry)}
          {events.length > shownEntryLimit && <p className="muted modal-note">Showing the newest 300.</p>}
          {events.length === 0 && <p className="muted modal-text">Nothing here.</p>}
        </div>
        <div className="modal-actions">
          <button type="button" className="btn" autoFocus onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </>
  );
}
