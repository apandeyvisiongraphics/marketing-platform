import { useRef, useState } from "react";
import type { Health, Item, Me, Member, Prefs, RoutineLogEntry } from "@platform/shared";
import { changeItemDate, createCheckins } from "./api";
import { buildCheckinEntry } from "./checkinStatus";
import { CheckinModal } from "./CheckinModal";
import type { ItemPrefill } from "./CreateItemModal";
import { DateChangeModal } from "./DateChangeModal";
import { KanbanBoard } from "./KanbanBoard";
import { findGroupings, readColumnOrders, type BoardColumn } from "./kanbanColumns";
import { moveCardToColumn, toggleCardDone, type KanbanMoveSetup } from "./kanbanMoves";
import { healthLabels } from "./itemLabels";

// The most card ids saved per column (spec section 7, legacy setKord, line 5049).
const savedIdsPerColumn = 400;

// The fields a "+" button fills in from its column, per grouping (legacy onAdd, lines 2692 and 2736).
const prefillFields: Record<string, keyof ItemPrefill> = { owner: "owner", type: "type", brand: "brand", goal: "goalId", cadence: "cadence" };

// The Kanban view of the Work plan or Projects (F9, F10): the "Group by" select, the board, the moves through the
// editing rules, the saved card order (`kord`) with "Order saved" and Undo, the due date reason modal, the check-in
// modal of a Status light drop, the cards' "Post today's update", and a polite
// live region that announces each move.
export function KanbanView({
  me,
  isProjects,
  groupBy,
  boardKey,
  columns,
  prefs,
  setPref,
  members,
  allItems,
  onOpenItem,
  onSaved,
  onTickRoutine,
  onNewItem,
  showToast,
}: {
  me: Me;
  isProjects: boolean;
  groupBy: string;
  boardKey: string;
  columns: BoardColumn[];
  prefs: Prefs["prefs"];
  setPref: (key: string, value: unknown) => void;
  members: Member[];
  allItems: Item[];
  onOpenItem: (itemId: number) => void;
  onSaved: (item: Item) => void;
  onTickRoutine: (item: Item, periodKey: string, state: RoutineLogEntry["s"]) => void;
  onNewItem: (kind: Item["kind"], prefill: ItemPrefill) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [dateAsk, setDateAsk] = useState<{ item: Item; to: string } | null>(null);
  const [checkinAsk, setCheckinAsk] = useState<{ item: Item; light: Health } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const latestPrefs = useRef(prefs);
  latestPrefs.current = prefs;
  const userId = me.user.id;
  const moveSetup: KanbanMoveSetup = {
    userId,
    me,
    groupBy,
    columns,
    onSaved,
    onTickRoutine,
    onAskDateChange: (item, to) => setDateAsk({ item, to }),
    onAskCheckin: (item, light) => setCheckinAsk({ item, light }),
    onCheckin: (item, light, note) => saveCheckin(item, light, note, `${item.title}: checked in as ${healthLabels[light]}`),
    showToast,
  };

  // Saves one column's card order in `kord` under "<board>|<groupBy>", or forgets it when ids is undefined (legacy setKord).
  function saveColumnOrder(columnKey: string, ids: number[] | undefined) {
    const allOrders = typeof latestPrefs.current.kord === "object" && latestPrefs.current.kord !== null ? latestPrefs.current.kord : {};
    const boardOrders = { ...readColumnOrders(latestPrefs.current, boardKey) };
    if (ids) boardOrders[columnKey] = ids.slice(0, savedIdsPerColumn);
    else delete boardOrders[columnKey];
    setPref("kord", { ...allOrders, [boardKey]: boardOrders });
  }

  // Finds a column's label.
  function findLabel(columnKey: string): string {
    return columns.find((column) => column.key === columnKey)?.label ?? "";
  }

  // Handles a drop or key move (legacy kDrop, line 5130): to another column it saves the target order and moves the card;
  // inside a column it saves the new order with "Order saved · <title>" and an Undo that puts the old order back.
  function dropCard(item: Item, fromKey: string, toKey: string, ids: number[]) {
    if (fromKey !== toKey) {
      saveColumnOrder(toKey, ids);
      moveCardToColumn(moveSetup, item, toKey);
      setAnnouncement(`${item.title} moved to ${findLabel(toKey)}.`);
      return;
    }
    const column = columns.find((candidate) => candidate.key === toKey)!;
    if (column.items.map((card) => card.id).join("|") === ids.join("|")) return;
    const oldIds = readColumnOrders(prefs, boardKey)[toKey];
    saveColumnOrder(toKey, ids);
    showToast(`Order saved · ${item.title}`, () => saveColumnOrder(toKey, oldIds));
    setAnnouncement(`${item.title} moved to place ${ids.indexOf(item.id) + 1} of ${ids.length} in ${findLabel(toKey)}.`);
  }

  // Opens the create form from a column's "+" button with the grouped field filled in; a cadence column makes a routine.
  function addToColumn(columnKey: string) {
    const field = prefillFields[groupBy];
    const prefill: ItemPrefill = field && columnKey ? { [field]: columnKey } : {};
    if (isProjects) return onNewItem("project", prefill);
    onNewItem(groupBy === "cadence" && columnKey ? "routine" : "task", prefill);
  }

  // Moves the set due date with a reason or asks for it (F19), then closes the modal; a refusal keeps it open.
  async function sendDateChange(reason: string): Promise<boolean> {
    if (!dateAsk) return false;
    try {
      const result = await changeItemDate(userId, dateAsk.item.id, { field: "due", to: dateAsk.to, reason });
      onSaved(result.item);
      showToast(result.applied ? "Due date changed" : "Request sent to Priyanka and Amit");
      setDateAsk(null);
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Saves today's check-in of one item and shows the toast; a refusal shows the server's message. Answers whether it saved.
  async function saveCheckin(item: Item, light: Health, note: string, savedMessage: string): Promise<boolean> {
    try {
      const result = await createCheckins(userId, { entries: [buildCheckinEntry(item, light, note, members)] });
      result.items.forEach((saved) => onSaved(saved));
      showToast(savedMessage);
      return true;
    } catch (error) {
      showToast((error as Error).message);
      return false;
    }
  }

  // Sends the Status light modal's check-in, then closes the modal; a refusal keeps it open (legacy ckdgo, line 2369).
  async function sendDroppedCheckin(note: string): Promise<boolean> {
    if (!checkinAsk) return false;
    const { item, light } = checkinAsk;
    const saved = await saveCheckin(item, light, note, `${item.title}: checked in as ${healthLabels[light]}`);
    if (saved) setCheckinAsk(null);
    return saved;
  }

  return (
    <>
      <label className="kanban-group-by">
        Group by
        <select value={groupBy} onChange={(event) => setPref(`${isProjects ? "pj" : "wp"}By`, event.target.value)}>
          {findGroupings(isProjects).map((grouping) => (
            <option key={grouping.value} value={grouping.value}>
              {grouping.label}
            </option>
          ))}
        </select>
      </label>
      <KanbanBoard
        columns={columns}
        groupBy={groupBy}
        boardKey={boardKey}
        me={me}
        members={members}
        allItems={allItems}
        addLabel={isProjects ? "Project" : groupBy === "cadence" ? "Add" : "Task"}
        onOpenItem={onOpenItem}
        onToggleDone={(item) => toggleCardDone(moveSetup, item)}
        onAdd={addToColumn}
        onDrop={dropCard}
        onRefused={() => showToast("View only. You cannot move cards.")}
        onPostUpdate={(item, light, note) => saveCheckin(item, light, note, `${item.title}: update posted`)}
        showToast={showToast}
      />
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {dateAsk && (
        <>
          <div className="scrim" onClick={() => setDateAsk(null)} />
          <DateChangeModal
            item={dateAsk.item}
            target={{ field: "due" }}
            to={dateAsk.to}
            canChangeDirectly={me.can.dates}
            onSend={sendDateChange}
            onCancel={() => setDateAsk(null)}
            showToast={showToast}
          />
        </>
      )}
      {checkinAsk && (
        <>
          <div className="scrim" onClick={() => setCheckinAsk(null)} />
          <CheckinModal item={checkinAsk.item} light={checkinAsk.light} onSend={sendDroppedCheckin} onCancel={() => setCheckinAsk(null)} />
        </>
      )}
    </>
  );
}
