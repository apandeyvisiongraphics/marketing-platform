import type { Goal, Member, Settings } from "@platform/shared";
import { goalOptions } from "./goalOptions";
import { cadenceLabels, healthLabels } from "./itemLabels";
import { emptyFilters, hasActiveFilters, type ItemFilters } from "./itemFilters";
import { listOptions } from "./options";

// The legacy filter bar of the Work plan, Projects and Pipeline pages (legacy filterBar, lines 1523-1544, the Initiative
// select, line 2668, and the Pipeline toolbar, line 2867): search, person, kind and cadence (Work plan only), work type,
// brand, goal, status light, the Mine / Overdue / Show done chips and "Clear filters", which keeps Show done.
// The Initiative select shows on the Work plan only when some item has an initiative code. The Pipeline has no work
// type, status light or Overdue, and its Show done chip reads "Show old declined and converted".
export function FilterBar({
  filters,
  onChange,
  page,
  members,
  settings,
  goals,
  initiativeCodes,
}: {
  filters: ItemFilters;
  onChange: (filters: ItemFilters) => void;
  page: "workPlan" | "projects" | "pipeline";
  members: Member[];
  settings: Settings;
  goals: Goal[];
  initiativeCodes: string[];
}) {
  // Changes one filter and keeps the others.
  function setFilter<Name extends keyof ItemFilters>(name: Name, value: ItemFilters[Name]) {
    onChange({ ...filters, [name]: value });
  }

  // Draws one Mine / Overdue / Show done chip, pressed while its filter is on.
  function renderChip(name: "mine" | "overdue" | "showDone", label: string) {
    return (
      <button type="button" className="chip" aria-pressed={filters[name]} onClick={() => setFilter(name, !filters[name])}>
        {label}
      </button>
    );
  }

  return (
    <div className="chips filter-bar">
      {page === "workPlan" && initiativeCodes.length > 0 && (
        <select aria-label="Initiative" value={filters.initiative} onChange={(event) => setFilter("initiative", event.target.value)}>
          <option value="">Every initiative</option>
          <option value="_none">Not linked yet</option>
          {initiativeCodes.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      )}
      <input type="search" placeholder="Search" aria-label="Search" value={filters.search} onChange={(event) => setFilter("search", event.target.value)} />
      <select aria-label="Person" value={filters.person} onChange={(event) => setFilter("person", event.target.value)}>
        <option value="">Everyone</option>
        <option value="_none">No owner</option>
        {members
          .filter((member) => member.active)
          .map((member) => (
            <option key={member.id} value={member.id}>
              {member.name}
            </option>
          ))}
      </select>
      {page === "workPlan" && (
        <select aria-label="Kind" value={filters.kind} onChange={(event) => setFilter("kind", event.target.value)}>
          <option value="">Routines + one-off</option>
          <option value="routine">Routines only</option>
          <option value="task">One-off tasks only</option>
        </select>
      )}
      {page === "workPlan" && (
        <select aria-label="Cadence" value={filters.cadence} onChange={(event) => setFilter("cadence", event.target.value)}>
          <option value="">Any cadence</option>
          {Object.entries(cadenceLabels).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
        </select>
      )}
      {page !== "pipeline" && (
        <select aria-label="Work type" value={filters.workType} onChange={(event) => setFilter("workType", event.target.value)}>
          <option value="">All work types</option>
          {listOptions(settings.workTypes, filters.workType)}
        </select>
      )}
      <select aria-label="Brand" value={filters.brand} onChange={(event) => setFilter("brand", event.target.value)}>
        <option value="">All brands</option>
        {listOptions(settings.brands, filters.brand)}
      </select>
      <select aria-label="Goal" value={filters.goal} onChange={(event) => setFilter("goal", event.target.value)}>
        <option value="">All goals</option>
        <option value="_none">No goal</option>
        {goalOptions(goals, null)}
      </select>
      {page !== "pipeline" && (
        <select aria-label="Check-in status" value={filters.health} onChange={(event) => setFilter("health", event.target.value)}>
          <option value="">Any status light</option>
          {Object.entries(healthLabels).map(([code, label]) => (
            <option key={code} value={code}>
              {label}
            </option>
          ))}
          <option value="_none">No check-in yet</option>
        </select>
      )}
      {renderChip("mine", "Mine")}
      {page !== "pipeline" && renderChip("overdue", "Overdue")}
      {renderChip("showDone", page === "pipeline" ? "Show old declined and converted" : "Show done")}
      {hasActiveFilters(filters) && (
        <button type="button" className="link-button" onClick={() => onChange({ ...emptyFilters, showDone: filters.showDone })}>
          Clear filters
        </button>
      )}
    </div>
  );
}
