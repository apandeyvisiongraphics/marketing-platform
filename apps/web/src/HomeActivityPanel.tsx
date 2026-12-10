import type { Goal, HistoryFeedEntry, Item, Member, Request as PipelineRequest } from "@platform/shared";
import { formatMoment } from "./dates";

// How many changes the panel shows (legacy activityPanel, line 2161).
const shownEntryCount = 14;

// Home's "Recent activity" panel (F22, legacy activityPanel, line 2156): the newest 14 history lines of items, goals and
// requests together, each with who, the record (a button that opens it), when and what changed. Comments are not mixed
// in (slice 9 brief, decision 11). Lines of a record that is no longer listed are left out, as legacy reads only the
// records it has.
export function HomeActivityPanel({
  entries,
  items,
  goals,
  requests,
  members,
}: {
  entries: HistoryFeedEntry[];
  items: Item[];
  goals: Goal[];
  requests: PipelineRequest[];
  members: Member[];
}) {
  // Finds the title and address (#item-12, #goal-4 or #request-3) of the record a history line belongs to, or null when
  // it is not listed.
  function findRecord(ref: HistoryFeedEntry["ref"]): { title: string; address: string } | null {
    const records: { id: number; title: string }[] = ref.type === "items" ? items : ref.type === "goals" ? goals : ref.type === "requests" ? requests : [];
    const record = records.find((each) => each.id === ref.id);
    return record ? { title: record.title, address: `${ref.type.slice(0, -1)}-${ref.id}` } : null;
  }

  const shownEntries = entries
    .flatMap((entry) => {
      const record = findRecord(entry.ref);
      return record ? [{ entry, ...record }] : [];
    })
    .sort((first, second) => Date.parse(second.entry.at) - Date.parse(first.entry.at))
    .slice(0, shownEntryCount);
  return (
    <section className="panel" aria-label="Recent activity">
      <h2 className="panel-heading">Recent activity</h2>
      <ul className="feed">
        {shownEntries.map(({ entry, title, address }) => (
          <li key={`${entry.ref.type}-${entry.id}`} className="feed-entry">
            <div className="feed-entry-head">
              <b>{members.find((member) => member.id === entry.by)?.name ?? "Someone"}</b>
              <button type="button" className="feed-record" onClick={() => (location.hash = address)}>
                {title}
              </button>
              <span className="feed-time">{formatMoment(entry.at)}</span>
            </div>
            <div className="muted">{entry.t}</div>
          </li>
        ))}
        {shownEntries.length === 0 && <li className="feed-entry muted">Changes and comments show up here.</li>}
      </ul>
    </section>
  );
}
