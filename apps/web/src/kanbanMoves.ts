import type { Health, Item, ItemUpdate, Me, Member, RoutineLogEntry } from "@platform/shared";
import { createCheckins, submitItemForReview, updateItem } from "./api";
import { findBucketDay, findDueBucket, findPeriodKey, formatDay } from "./dates";
import { findColumnKey, type KanbanColumn } from "./kanbanColumns";
import { healthLabels, statusLabels } from "./itemLabels";
import { storeMentionsAsIds } from "./RichTextField";
import { findRoutineState } from "./routineLog";

// What a Kanban move needs from the page: who acts, the members (for @ mentions), the board's grouping and columns, and how to show the results.
export type KanbanMoveSetup = {
  userId: number;
  me: Me;
  members: Member[];
  groupBy: string;
  columns: KanbanColumn[];
  onSaved: (item: Item) => void;
  onTickRoutine: (item: Item, periodKey: string, state: RoutineLogEntry["s"]) => void;
  onAskDateChange: (item: Item, to: string) => void;
  onAskCheckin: (item: Item, light: Health) => void;
  showToast: (message: string, undo?: () => void) => void;
};

// The toast after a member's close was sent for review (legacy submitReview, line 3707).
const submittedMessage = "Submitted for review. Priyanka or Amit approves it.";

// Every item needs a goal, so "No goal" takes no drops; the text is the server's refusal (AdHocGoalSchema).
const goalRequiredMessage = "Pick a goal, or Ad hoc / business as usual.";

// The name of each grouped field in the move toast (legacy moveField labels, lines 2690 and 2736).
const fieldLabels: Record<string, string> = {
  status: "Status",
  owner: "Owner",
  type: "Work type",
  brand: "Brand",
  goal: "Goal",
  init: "Initiative",
  cadence: "Cadence",
  priority: "Priority",
  due: "Due",
};

// Builds the PATCH body that puts an item into a column of the grouping. Status, Due and the "No goal" and
// "One-off tasks" columns have their own rules.
function buildFieldChange(groupBy: string, columnKey: string): ItemUpdate {
  const value = columnKey === "" ? null : columnKey;
  if (groupBy === "owner") return { owner: value === null ? null : Number(value) };
  if (groupBy === "type") return { type: value };
  if (groupBy === "brand") return { brand: value };
  if (groupBy === "goal") return { goalId: "_adhoc" };
  if (groupBy === "init") return { initId: value };
  if (groupBy === "cadence") return { cadence: columnKey as NonNullable<Item["cadence"]> };
  return { priority: columnKey as Item["priority"] };
}

// Finds a column's label, for the toast.
function findColumnLabel(columns: KanbanColumn[], columnKey: string): string {
  return columns.find((column) => column.key === columnKey)?.label ?? columnKey;
}

// Saves one field change and shows "<title> · <Label>: <old> → <new>" (legacy moveField, line 1583).
// Only a status move offers Undo, which sends the saved updatedAt so the server refuses it after another change (decision 4).
async function saveMove(setup: KanbanMoveSetup, item: Item, changes: ItemUpdate, oldText: string, newText: string) {
  try {
    const saved = await updateItem(setup.userId, item.id, changes);
    setup.onSaved(saved);
    const undo = changes.status ? () => undoStatus(setup, item, saved.updatedAt) : undefined;
    setup.showToast(`${item.title} · ${fieldLabels[setup.groupBy]}: ${oldText} → ${newText}`, undo);
  } catch (error) {
    setup.showToast((error as Error).message);
  }
}

// Puts a status back after a move, refused by the server when the item changed since.
async function undoStatus(setup: KanbanMoveSetup, item: Item, savedUpdatedAt: string) {
  try {
    setup.onSaved(await updateItem(setup.userId, item.id, { status: item.status, expectedUpdatedAt: savedUpdatedAt }));
  } catch (error) {
    setup.showToast((error as Error).message);
  }
}

// Moves a task or project to a status. A member closing or dropping work submits it for review instead (legacy moveField).
async function moveStatus(setup: KanbanMoveSetup, item: Item, status: Item["status"], oldText: string, newText: string) {
  const isClosing = status === "done" || status === "dropped";
  if (!isClosing || setup.me.can.approve) {
    await saveMove(setup, item, { status }, oldText, newText);
    return;
  }
  try {
    setup.onSaved(await submitItemForReview(setup.userId, item.id, ""));
    setup.showToast(submittedMessage);
  } catch (error) {
    setup.showToast((error as Error).message);
  }
}

// Moves a card between due-date columns with the legacy rules and toasts (legacy moveDue, line 5053). A set due date
// moves only with a reason, through the date-change modal (DEC:9); an empty one is set to the column's day.
function moveDue(setup: KanbanMoveSetup, item: Item, bucket: string) {
  if (findDueBucket(item.due) === bucket) return;
  if (bucket === "past") return setup.showToast("Pick a past date in the card itself.");
  if (item.kind === "routine") return setup.showToast("Routines repeat on a cadence, so they have no due date.");
  if (bucket === "none") return setup.showToast("Open the card to clear its due date.");
  const day = findBucketDay(bucket as "week" | "next" | "later");
  if (item.due) return setup.onAskDateChange(item, day);
  saveMove(setup, item, { due: day }, formatDay(null), formatDay(day));
}

// Saves today's check-in of one item through the check-in route, the same write as the check-in page (F7):
// mentions become ids and a Blocked note is also the blocker. Gives the saved items back.
export async function checkInItem(userId: number, members: Member[], item: Item, light: Health, note: string): Promise<Item[]> {
  const storedNote = storeMentionsAsIds(note.trim(), members);
  const entry = { itemId: item.id, h: light, note: storedNote, ...(light === "blocked" && { blocker: storedNote }) };
  const result = await createCheckins(userId, { entries: [entry] });
  return result.items;
}

// Drops a card on a Status light column (legacy boardCheckin, line 2359): routines and "No status yet" only explain,
// On track checks in at once, and the other lights ask for a comment first. No Undo (decision 4).
async function dropOnLight(setup: KanbanMoveSetup, item: Item, columnKey: string) {
  if (item.kind === "routine") return setup.showToast("Routines are ticked in the Work plan checklist, not checked in.");
  if (columnKey === "") return setup.showToast("Drop it on On track, At risk, Blocked or Late to check in.");
  if (columnKey !== "on") return setup.onAskCheckin(item, columnKey as Health);
  try {
    (await checkInItem(setup.userId, setup.members, item, "on", "")).forEach((saved) => setup.onSaved(saved));
    setup.showToast(`${item.title}: checked in as ${healthLabels.on}`);
  } catch (error) {
    setup.showToast((error as Error).message);
  }
}

// Puts a card into another column of the board with the same rules as editing it (legacy move, lines 2685-2690):
// routines on Status tick this period (done, to do, else in progress), Cadence moves routines only, Due follows moveDue,
// and Status light checks in, even onto the card's own column as legacy does.
export function moveCardToColumn(setup: KanbanMoveSetup, item: Item, columnKey: string) {
  if (setup.groupBy === "health") return dropOnLight(setup, item, columnKey);
  const fromKey = findColumnKey(item, setup.groupBy);
  if (fromKey === columnKey) return;
  const oldText = findColumnLabel(setup.columns, fromKey);
  const newText = findColumnLabel(setup.columns, columnKey);
  if (setup.groupBy === "due") return moveDue(setup, item, columnKey);
  if (setup.groupBy === "status" && item.kind === "routine") {
    const state = columnKey === "done" || columnKey === "todo" ? columnKey : "doing";
    return setup.onTickRoutine(item, findPeriodKey(item.cadence ?? "daily"), state);
  }
  if (setup.groupBy === "status") return moveStatus(setup, item, columnKey as Item["status"], oldText, newText);
  if (setup.groupBy === "cadence" && (item.kind !== "routine" || columnKey === "")) {
    return setup.showToast("Open the card to turn a task into a routine or back.");
  }
  if (setup.groupBy === "goal" && columnKey === "") return setup.showToast(goalRequiredMessage);
  saveMove(setup, item, buildFieldChange(setup.groupBy, columnKey), oldText, newText);
}

// The card's tick (legacy cp-tick, line 4899): a routine toggles this period done ↔ to do through the log;
// a task or project toggles done ↔ in progress through the status rules.
export function toggleCardDone(setup: KanbanMoveSetup, item: Item) {
  if (item.kind === "routine") {
    const periodKey = findPeriodKey(item.cadence ?? "daily");
    setup.onTickRoutine(item, periodKey, findRoutineState(item, periodKey) === "done" ? "todo" : "done");
    return;
  }
  const status = item.status === "done" ? "doing" : "done";
  moveStatus({ ...setup, groupBy: "status" }, item, status, statusLabels[item.status], statusLabels[status]);
}
