import type { QuarterSetting, QuarterUpdate } from "@platform/shared";
import { saveQuarter } from "./api";

// The choices of a quarter column's menu (legacy line 2597).
export type QuarterAction = "hide" | "archive" | "left" | "right";

// One quarter PUT: the quarter's code and the fields to send.
type QuarterWrite = { quarterId: string; changes: QuarterUpdate };

// A planned column change: the PUTs to make, the PUTs that undo them, and the toast text (legacy ACT.qcol, line 2600).
export type QuarterPlan ={ writes: QuarterWrite[]; undoWrites: QuarterWrite[]; message: string };

// Gives the quarter after a code, for example 2026-Q4 gives 2027-Q1 (legacy qNext, line 1211).
function findNextQuarter(quarterId: string): string {
  const year = Number(quarterId.slice(0, 4));
  const quarterNumber = Number(quarterId.slice(6));
  return quarterNumber === 4 ? `${year + 1}-Q1` : `${year}-Q${quarterNumber + 1}`;
}

// Gives the quarter after the highest code in the list, the one "+ Add <next quarter>" adds (brief decision 7).
export function findQuarterToAdd(quarters: QuarterSetting[]): string {
  return findNextQuarter(quarters.map((quarter) => quarter.id).sort().at(-1)!);
}

// Plans a column menu choice (legacy ACT.qcol, line 2600): hide or show, archive (which also shows it) or restore, or
// swap the order with the neighbour on the left or right (brief decision 6; the order is the place in the saved list).
// Null when there is no neighbour to swap with.
export function planQuarterAction(quarters: QuarterSetting[], quarterId: string, action: QuarterAction): QuarterPlan | null {
  const place = quarters.findIndex((quarter) => quarter.id === quarterId);
  const quarter = quarters[place];
  if (action === "hide") {
    const message = `${quarterId} ${quarter.hidden ? "shown" : "hidden"}`;
    return { writes: [{ quarterId, changes: { hidden: !quarter.hidden } }], undoWrites: [{ quarterId, changes: { hidden: quarter.hidden } }], message };
  }
  if (action === "archive") {
    const writes = [{ quarterId, changes: { archived: !quarter.archived, hidden: false } }];
    const undoWrites = [{ quarterId, changes: { archived: quarter.archived, hidden: quarter.hidden } }];
    return { writes, undoWrites, message: `${quarterId} ${quarter.archived ? "restored" : "archived"}` };
  }
  const neighbourPlace = place + (action === "left" ? -1 : 1);
  const neighbour = quarters[neighbourPlace];
  if (!neighbour) return null;
  const writes = [
    { quarterId, changes: { order: neighbourPlace } },
    { quarterId: neighbour.id, changes: { order: place } },
  ];
  const undoWrites = [
    { quarterId, changes: { order: place } },
    { quarterId: neighbour.id, changes: { order: neighbourPlace } },
  ];
  return { writes, undoWrites, message: `${quarterId} moved` };
}

// Plans "+ Add <next quarter>": the next quarter, placed after the last (brief decision 7). There is nothing to undo.
export function planQuarterAdd(quarters: QuarterSetting[]): QuarterPlan {
  const quarterId = findQuarterToAdd(quarters);
  return { writes: [{ quarterId, changes: { order: quarters.length } }], undoWrites: [], message: `${quarterId} added` };
}

// Makes the PUTs one after another as one action: when one is refused, the ones already saved are put back with their
// undo PUTs and the server's refusal is thrown (brief decision 6).
export async function saveQuarterWrites(userId: number, writes: QuarterWrite[], undoWrites: QuarterWrite[]) {
  for (const [place, write] of writes.entries()) {
    try {
      await saveQuarter(userId, write.quarterId, write.changes);
    } catch (error) {
      for (const undoWrite of undoWrites.slice(0, place)) await saveQuarter(userId, undoWrite.quarterId, undoWrite.changes).catch(() => {});
      throw error;
    }
  }
}
