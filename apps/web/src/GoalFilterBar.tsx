import type { Member, Settings } from "@platform/shared";
import { emptyGoalFilters, hasActiveGoalFilters, type GoalFilters } from "./goalBoard";
import { goalStatusLabels } from "./goalLabels";
import { listOptions } from "./options";

// The Goals board filters (legacy VIEWR.goals.tb, line 2585): "Search goals", Owner ("Every owner"), Brand ("All
// brands"), Status ("Any status"), the "Show archived goals" chip, and "Clear filters", which keeps that chip.
export function GoalFilterBar({
  filters,
  onChange,
  members,
  settings,
}: {
  filters: GoalFilters;
  onChange: (filters: GoalFilters) => void;
  members: Member[];
  settings: Settings;
}) {
  // Changes one filter and keeps the others.
  function setFilter<Name extends keyof GoalFilters>(name: Name, value: GoalFilters[Name]) {
    onChange({ ...filters, [name]: value });
  }

  return (
    <div className="chips filter-bar">
      <input type="search" placeholder="Search goals" aria-label="Search goals" value={filters.search} onChange={(event) => setFilter("search", event.target.value)} />
      <select aria-label="Owner" value={filters.owner} onChange={(event) => setFilter("owner", event.target.value)}>
        <option value="">Every owner</option>
        {members
          .filter((member) => member.active)
          .map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
      </select>
      <select aria-label="Brand" value={filters.brand} onChange={(event) => setFilter("brand", event.target.value)}>
        <option value="">All brands</option>
        {listOptions(settings.brands, filters.brand)}
      </select>
      <select aria-label="Status" value={filters.status} onChange={(event) => setFilter("status", event.target.value)}>
        <option value="">Any status</option>
        {Object.entries(goalStatusLabels).map(([status, label]) => (
          <option key={status} value={status}>
            {label}
          </option>
        ))}
      </select>
      <button type="button" className="chip" aria-pressed={filters.showArchived} onClick={() => setFilter("showArchived", !filters.showArchived)}>
        Show archived goals
      </button>
      {hasActiveGoalFilters(filters) && (
        <button type="button" className="link-button" onClick={() => onChange({ ...emptyGoalFilters, showArchived: filters.showArchived })}>
          Clear filters
        </button>
      )}
    </div>
  );
}
