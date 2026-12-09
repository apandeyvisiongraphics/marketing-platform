import type { QuarterSetting, QuarterUpdate } from "@platform/shared";
import { saveQuarter } from "./api";

// The choices of a quarter column's menu (legacy line 2597).
export type QuarterAction = "hide" | "archive" | "left" | "right";

// One quarter PUT: the quarter's code and the fields to send.
type QuarterWrite = { quarterId: string; changes: QuarterUpdate };

// A planned column change: the PUTs to make, the PUTs that undo them, and the toast text (legacy ACT.qcol, line 2600).
export type QuarterPlan = { writes: QuarterWrite[]; undoWrites: QuarterWrite[]; message: string };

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
// swap places with the neighbour on the left or right in the full list and save every quarter's place as its order, as
// legacy saves the whole list (DEC 2026-12-09); Undo saves the old full list the same way. Null when there is no neighbour.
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
  if (neighbourPlace < 0 || neighbourPlace >= quarters.length) return null;
  const movedList = [...quarters];
  movedList[place] = quarters[neighbourPlace];
  movedList[neighbourPlace] = quarter;
  return { writes: buildOrderWrites(movedList), undoWrites: buildOrderWrites(quarters), message: `${quarterId} moved` };
}

// Builds one PUT per quarter that saves its place in the list as its order (0, 1, 2…).
function buildOrderWrites(quarters: QuarterSetting[]): QuarterWrite[] {
  return quarters.map((quarter, place) => ({ quarterId: quarter.id, changes: { order: place } }));
}

// Plans "+ Add <next quarter>": the next quarter, placed after the last (brief decision 7). There is nothing to undo.
export function planQuarterAdd(quarters: QuarterSetting[]): QuarterPlan {
  const quarterId = findQuarterToAdd(quarters);
  return { writes: [{ quarterId, changes: { order: quarters.length } }], undoWrites: [], message: `${quarterId} added` };
}

// Makes the PUTs one after another and stops at the first refusal, which it throws. When some were already saved, the
// opposite PUTs are sent back first, best effort, ignoring their errors; the caller then reloads the settings
// (DEC 2026-12-09).
export async function saveQuarterWrites(userId: number, writes: QuarterWrite[], oppositeWrites: QuarterWrite[]) {
  for (const [place, write] of writes.entries()) {
    try {
      await saveQuarter(userId, write.quarterId, write.changes);
    } catch (error) {
      if (place > 0) await sendBackQuietly(userId, oppositeWrites);
      throw error;
    }
  }
}

// Sends PUTs one after another and ignores any refusal, to put a half-saved change back as far as possible.
async function sendBackQuietly(userId: number, writes: QuarterWrite[]) {
  for (const write of writes) await saveQuarter(userId, write.quarterId, write.changes).catch(() => {});
}
