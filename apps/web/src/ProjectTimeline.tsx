import { useCallback, useState, type MouseEvent } from "react";
import type { Item, Me, Member, MilestoneUpdate, Settings } from "@platform/shared";
import { addMilestones, changeItemDate, fetchItem, updateItem, updateMilestone } from "./api";
import { DateChangeModal, type DateTarget } from "./DateChangeModal";
import { findIndiaDay, formatDay } from "./dates";
import { canEditItem } from "./ItemDrawer";
import { adHocGoalLabel } from "./itemLabels";
import { buildTimelineRange, findDayAtFraction, findPercent, formatMonth } from "./timelineRange";
import { TimelinePopover, type PopoverTarget } from "./TimelinePopover";
import { TimelineRow } from "./TimelineRow";
import { useTimelineDrag, type TimelineMarker } from "./useTimelineDrag";

// The Timeline's "Group" choices (legacy line 2722).
const groupChoices = [
  { value: "none", label: "No grouping" },
  { value: "owner", label: "Person" },
  { value: "goal", label: "Goal" },
  { value: "brand", label: "Brand" },
  { value: "type", label: "Work type" },
];

// The width of the name column and of one month in each zoom, in pixels (legacy timeline, line 2785).
const nameColumnPixels = 230;
const monthPixels = { month: 96, week: 260 };

// The names of the set dates the reason modal moves, for its "<date> changed" toast.
const changedDateNames: Record<DateTarget["field"], string> = { due: "Due date", publishDate: "Publish date", milestone: "Milestone date" };

// The Projects Timeline (F10, legacy timeline, lines 2774-2849): the Group and Zoom selects, the month axis (with Monday
// ticks in Weeks), the Today line, group header rows, one row per project, and the legend. Markers drag to new days:
// a set due date goes through the reason modal, a start saves with "<title> · start <d>", a milestone with
// "<name> moved to <d>" (no Undo, decision 4). A click opens the marker's popover; a click on an empty spot of a row
// adds a milestone there. Every change is checked by the server; a refusal shows its message.
export function ProjectTimeline({
  me,
  projects,
  members,
  settings,
  group,
  zoom,
  setPref,
  onOpenItem,
  onSaved,
  showToast,
}: {
  me: Me;
  projects: Item[];
  members: Member[];
  settings: Settings;
  group: string;
  zoom: string;
  setPref: (key: string, value: unknown) => void;
  onOpenItem: (itemId: number) => void;
  onSaved: (item: Item) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [popover, setPopover] = useState<PopoverTarget | null>(null);
  const [dateAsk, setDateAsk] = useState<{ item: Item; target: DateTarget; to: string } | null>(null);
  const userId = me.user.id;
  const today = findIndiaDay();
  const isWeekZoom = zoom === "week";
  const range = buildTimelineRange(projects);
  const closePopover = useCallback(() => setPopover(null), []);
  const { preview, buildMarkerProps } = useTimelineDrag({
    range,
    canMove: (item) => canEditItem(item, me),
    onDrop: dropMarker,
    onClick: (item, marker, x, y) => setPopover({ item, marker, day: findMarkerDay(item, marker), x, y }),
  });

  // Gives the day a marker sits on now.
  function findMarkerDay(item: Item, marker: TimelineMarker): string {
    if (marker.kind === "milestone") return marker.milestone.date ?? "";
    return item[marker.kind] ?? "";
  }

  // Gives the group a project's row is under (legacy gk, line 2788).
  function findGroupLabel(item: Item): string {
    if (group === "owner") return members.find((member) => member.id === item.owner)?.name ?? "No owner";
    if (group === "goal") return item.goalId === "_adhoc" ? adHocGoalLabel : "No goal";
    if (group === "brand") return settings.brands.find((brand) => brand.id === item.brand)?.name ?? "No brand";
    if (group === "type") return settings.workTypes.find((type) => type.id === item.type)?.name ?? "No work type";
    return "";
  }

  // Gives the day a row sorts by: its start, else its first dated milestone, else its due date (legacy key, line 2789).
  function findSortDay(item: Item): string {
    const firstMilestone = item.milestones.flatMap((milestone) => (milestone.date ? [milestone.date] : [])).sort()[0];
    return item.start ?? firstMilestone ?? item.due ?? "9999";
  }

  // Sorts the rows by group, then by their sort day (legacy line 2790).
  function compareRows(first: Item, second: Item): number {
    return findGroupLabel(first).localeCompare(findGroupLabel(second)) || (findSortDay(first) < findSortDay(second) ? -1 : 1);
  }

  // Runs a write, then shows the saved project and the toast, if any. A refusal shows the server's message.
  async function runSave(write: () => Promise<Item>, message?: string): Promise<boolean> {
    try {
      onSaved(await write());
      if (message) showToast(message);
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Runs a milestone write, then loads the project again so its row shows the change.
  function saveMilestoneWrite(item: Item, write: () => Promise<unknown>, message?: string): Promise<boolean> {
    return runSave(async () => {
      await write();
      return fetchItem(userId, item.id);
    }, message);
  }

  // Moves a milestone's date: a set date without `dates` becomes a request through the reason modal (as in the drawer).
  function moveMilestone(item: Item, milestone: Item["milestones"][number], day: string, message?: string) {
    if (milestone.date !== null && day !== "" && !me.can.dates) return setDateAsk({ item, target: { field: "milestone", milestone }, to: day });
    saveMilestoneWrite(item, () => updateMilestone(userId, item.id, milestone.id, { date: day || null }), message);
  }

  // Saves a dropped marker on its new day (legacy pointerup, lines 2817-2826). An unchanged day does nothing.
  function dropMarker(item: Item, marker: TimelineMarker, day: string) {
    if (findMarkerDay(item, marker) === day) return;
    if (marker.kind === "milestone") return moveMilestone(item, marker.milestone, day, `${marker.milestone.name} moved to ${formatDay(day)}`);
    if (marker.kind === "due" && item.due) return setDateAsk({ item, target: { field: "due" }, to: day });
    runSave(() => updateItem(userId, item.id, marker.kind === "start" ? { start: day } : { due: day }), `${item.title} · ${marker.kind} ${formatDay(day)}`);
  }

  // Saves the start or due date typed in the popover; a set due date that changes goes through the reason modal (legacy ppsave).
  function saveMarkerDate(day: string) {
    if (!popover?.marker || popover.marker.kind === "milestone") return;
    const { item, marker } = popover;
    setPopover(null);
    if (day === (item[marker.kind] ?? "")) return;
    if (marker.kind === "due" && item.due && day) return setDateAsk({ item, target: { field: "due" }, to: day });
    runSave(() => updateItem(userId, item.id, marker.kind === "start" ? { start: day || null } : { due: day || null }));
  }

  // Saves the milestone's name and done from the popover, then its date when it changed.
  async function saveMilestone(changes: MilestoneUpdate, day: string) {
    if (popover?.marker?.kind !== "milestone") return;
    const { item } = popover;
    const { milestone } = popover.marker;
    setPopover(null);
    if (Object.keys(changes).length > 0 && !(await saveMilestoneWrite(item, () => updateMilestone(userId, item.id, milestone.id, changes)))) return;
    if (day !== (milestone.date ?? "")) moveMilestone(item, milestone, day);
  }

  // Removes the popover's milestone, with the toast "Milestone removed" and no Undo (decision 4).
  function removeMilestone() {
    if (popover?.marker?.kind !== "milestone") return;
    const { item } = popover;
    const { milestone } = popover.marker;
    setPopover(null);
    saveMilestoneWrite(item, () => updateMilestone(userId, item.id, milestone.id, { deleted: true }), "Milestone removed");
  }

  // Adds the named milestone on the chosen day; with no name it says "Name the milestone." and stays open (legacy ppadd).
  async function addMilestone(name: string, day: string) {
    if (!popover) return;
    if (!name) return showToast("Name the milestone.");
    const { item } = popover;
    if (await saveMilestoneWrite(item, () => addMilestones(userId, item.id, { name, date: day || null }))) setPopover(null);
  }

  // Asks to add a milestone on the day under a click on an empty spot of a row, if the person may change the project.
  function clickEmptySpot(item: Item, event: MouseEvent<HTMLElement>) {
    if ((event.target as HTMLElement).closest(".mk, .tl-add, .gbar") || !canEditItem(item, me)) return;
    const box = event.currentTarget.getBoundingClientRect();
    const day = findDayAtFraction(range, (event.clientX - box.left) / box.width);
    setPopover({ item, marker: null, day, x: event.clientX, y: event.clientY });
  }

  // Moves the set date with a reason or asks for it (F19), then closes the modal; a refusal keeps it open.
  async function sendDateChange(reason: string): Promise<boolean> {
    if (!dateAsk) return false;
    const { item, target, to } = dateAsk;
    const change = target.field === "milestone" ? { field: target.field, milestoneId: target.milestone.id, to, reason } : { field: "due" as const, to, reason };
    try {
      const result = await changeItemDate(userId, item.id, change);
      onSaved(result.item);
      showToast(result.applied ? `${changedDateNames[target.field]} changed` : "Request sent to Priyanka and Amit");
      setDateAsk(null);
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Draws the rows, with a group header row before each new group.
  function renderRows() {
    let currentGroup: string | null = null;
    return [...projects].sort(compareRows).map((item) => {
      const groupLabel = findGroupLabel(item);
      const startsGroup = group !== "none" && groupLabel !== currentGroup;
      currentGroup = groupLabel;
      return (
        <div key={item.id}>
          {startsGroup && <div className="tl-grp">{groupLabel}</div>}
          <TimelineRow
            item={item}
            range={range}
            isWeekZoom={isWeekZoom}
            members={members}
            today={today}
            preview={preview}
            buildMarkerProps={buildMarkerProps}
            onOpenItem={onOpenItem}
            onAddMilestone={(clicked, x, y) => setPopover({ item: clicked, marker: null, day: "", x, y })}
            onClickEmptySpot={clickEmptySpot}
          />
        </div>
      );
    });
  }

  return (
    <>
      <div className="chips toolbar">
        <label className="kanban-group-by">
          Group
          <select value={group} onChange={(event) => setPref("pjGroup", event.target.value)}>
            {groupChoices.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {choice.label}
              </option>
            ))}
          </select>
        </label>
        <label className="kanban-group-by">
          Zoom
          <select value={zoom} onChange={(event) => setPref("pjZoom", event.target.value)}>
            <option value="month">Months</option>
            <option value="week">Weeks</option>
          </select>
        </label>
      </div>
      {projects.length === 0 ? (
        <div className="empty-state">
          <h3>No projects match</h3>
          <p>Clear the filters to see every project.</p>
        </div>
      ) : (
        <>
          <div className="tl-wrap" role="region" aria-label="Timeline">
            <div className="tl" style={{ minWidth: nameColumnPixels + range.months.length * monthPixels[isWeekZoom ? "week" : "month"] }}>
              <div className="tl-head">
                <div className="tl-name">Project</div>
                <div className="tl-axis">
                  {range.months.map((month) => (
                    <span key={month} style={{ left: findPercent(range, month) }}>
                      {formatMonth(month)}
                    </span>
                  ))}
                  {isWeekZoom &&
                    range.mondays.map((monday) => (
                      <span key={monday} className="wk" style={{ left: findPercent(range, monday) }}>
                        {Number(monday.slice(8))}
                      </span>
                    ))}
                </div>
              </div>
              <div className="tl-body">
                <div className="tl-plot">
                  {range.months.map((month) => (
                    <i key={month} style={{ left: findPercent(range, month) }} />
                  ))}
                  {isWeekZoom && range.mondays.map((monday) => <i key={monday} className="wk" style={{ left: findPercent(range, monday) }} />)}
                  <div className="tl-today" style={{ left: findPercent(range, today) }}>
                    <em>Today</em>
                  </div>
                </div>
                {renderRows()}
              </div>
            </div>
          </div>
          <div className="legend">
            <span>
              <i className="legend-bar" />
              Start to due · fill = % of milestones done
            </span>
            <span>
              <i className="legend-milestone" />
              Milestone
            </span>
            <span>
              <i className="legend-milestone done" />
              Milestone done
            </span>
            <span>
              <i className="legend-milestone past" />
              Date passed, not done
            </span>
            <span>
              <i className="legend-due" />
              Due date
            </span>
          </div>
        </>
      )}
      {popover && (
        <TimelinePopover
          key={`${popover.item.id}:${popover.x}:${popover.y}`}
          target={popover}
          onSaveDate={saveMarkerDate}
          onSaveMilestone={saveMilestone}
          onRemoveMilestone={removeMilestone}
          onAddMilestone={addMilestone}
          onOpenItem={() => {
            setPopover(null);
            onOpenItem(popover.item.id);
          }}
          onClose={closePopover}
        />
      )}
      {dateAsk && (
        <>
          <div className="scrim" onClick={() => setDateAsk(null)} />
          <DateChangeModal
            item={dateAsk.item}
            target={dateAsk.target}
            to={dateAsk.to}
            canChangeDirectly={me.can.dates}
            onSend={sendDateChange}
            onCancel={() => setDateAsk(null)}
            showToast={showToast}
          />
        </>
      )}
    </>
  );
}
