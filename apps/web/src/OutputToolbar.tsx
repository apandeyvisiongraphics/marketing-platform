import type { Member, OutputQuery } from "@platform/shared";
import { memberOptions } from "./options";
import type { OutputPeriod, OutputPeriodKind } from "./outputPeriod";

// The period buttons in the legacy order.
const periodKinds: { kind: OutputPeriodKind; label: string }[] = [
  { kind: "month", label: "Month" },
  { kind: "quarter", label: "Quarter" },
  { kind: "year", label: "Year" },
  { kind: "custom", label: "Custom" },
];

// The grouping buttons in the legacy order.
const groupings: { by: OutputQuery["by"]; label: string }[] = [
  { by: "person", label: "By person" },
  { by: "brand", label: "By brand" },
];

// The Output dashboard toolbar (legacy VIEWR.output tb, line 4434): Month / Quarter / Year / Custom; for Custom the
// From and To days, otherwise "Previous period", the period's name, "Next period" and "This <unit>"; By person /
// By brand, with the Person select ("Everyone") for By brand; and the "Show every activity type" chip.
export function OutputToolbar({
  periodKind,
  period,
  by,
  personFilter,
  showAll,
  members,
  onPeriodKindChange,
  onMove,
  onCustomFromChange,
  onCustomToChange,
  onByChange,
  onPersonFilterChange,
  onShowAllChange,
}: {
  periodKind: OutputPeriodKind;
  period: OutputPeriod;
  by: OutputQuery["by"];
  personFilter: string;
  showAll: boolean;
  members: Member[];
  onPeriodKindChange: (kind: OutputPeriodKind) => void;
  onMove: (step: number) => void;
  onCustomFromChange: (day: string) => void;
  onCustomToChange: (day: string) => void;
  onByChange: (by: OutputQuery["by"]) => void;
  onPersonFilterChange: (memberId: string) => void;
  onShowAllChange: (showAll: boolean) => void;
}) {
  return (
    <div className="chips toolbar">
      <div className="segmented-control" role="group" aria-label="Period">
        {periodKinds.map((choice) => (
          <button key={choice.kind} type="button" aria-pressed={periodKind === choice.kind} onClick={() => onPeriodKindChange(choice.kind)}>
            {choice.label}
          </button>
        ))}
      </div>
      {periodKind === "custom" ? (
        <>
          <label className="toolbar-label">
            From <input type="date" aria-label="From" value={period.from} onChange={(event) => event.target.value && onCustomFromChange(event.target.value)} />
          </label>
          <label className="toolbar-label">
            To <input type="date" aria-label="To" value={period.to} onChange={(event) => event.target.value && onCustomToChange(event.target.value)} />
          </label>
        </>
      ) : (
        <>
          <button type="button" className="btn sm" aria-label="Previous period" onClick={() => onMove(-1)}>
            ◀
          </button>
          <b className="output-period-label">{period.label}</b>
          <button type="button" className="btn sm" aria-label="Next period" onClick={() => onMove(1)}>
            ▶
          </button>
          <button type="button" className="btn sm" onClick={() => onMove(0)}>
            This {periodKind}
          </button>
        </>
      )}
      <span className="toolbar-separator" />
      <div className="segmented-control" role="group" aria-label="Group by">
        {groupings.map((choice) => (
          <button key={choice.by} type="button" aria-pressed={by === choice.by} onClick={() => onByChange(choice.by)}>
            {choice.label}
          </button>
        ))}
      </div>
      {by === "brand" && (
        <label className="toolbar-label">
          Person{" "}
          <select aria-label="Person" value={personFilter} onChange={(event) => onPersonFilterChange(event.target.value)}>
            <option value="">Everyone</option>
            {memberOptions(members, null)}
          </select>
        </label>
      )}
      <button type="button" className="chip" aria-pressed={showAll} onClick={() => onShowAllChange(!showAll)}>
        Show every activity type
      </button>
    </div>
  );
}
