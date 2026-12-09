import type { Dispatch, MutableRefObject, SetStateAction } from "react";
import type { Item, Me, RoutineLogEntry } from "@platform/shared";
import { saveRoutineLog } from "./api";
import { describeRoutineTick } from "./routineLog";

// Gives the page's routine tick, used by the Checklist boxes and the Kanban cards: it shows the new state at once,
// saves it through the log route and keeps the server's entry. A refusal puts back only that period's old entry and
// shows the server's message. The toast has no Undo (decision 4). A list load already on its way was asked for before
// the tick, so its answer is ignored.
export function useRoutineTick(
  me: Me,
  setItems: Dispatch<SetStateAction<Item[] | null>>,
  newestLoad: MutableRefObject<number>,
  showToast: (message: string) => void,
) {
  // Puts a routine's log entry for a period into the list, replacing the entry it had for that period.
  function showLogEntry(itemId: number, entry: RoutineLogEntry) {
    newestLoad.current++;
    setItems((current) =>
      (current ?? []).map((item) =>
        item.id === itemId ? { ...item, log: [...item.log.filter((old) => old.periodKey !== entry.periodKey), entry] } : item,
      ),
    );
  }

  // Takes a routine's entry for one period off the list, so a refused first tick shows the box as it was.
  function removeLogEntry(itemId: number, periodKey: string) {
    setItems((current) =>
      (current ?? []).map((item) => (item.id === itemId ? { ...item, log: item.log.filter((old) => old.periodKey !== periodKey) } : item)),
    );
  }

  // Ticks one period of a routine.
  async function tickRoutine(item: Item, periodKey: string, state: RoutineLogEntry["s"]) {
    const oldEntry = item.log.find((entry) => entry.periodKey === periodKey);
    showLogEntry(item.id, { periodKey, s: state, by: me.memberId!, at: new Date().toISOString() });
    try {
      showLogEntry(item.id, await saveRoutineLog(me.user.id, item.id, periodKey, state));
      showToast(describeRoutineTick(item, periodKey, state));
    } catch (error) {
      removeLogEntry(item.id, periodKey);
      if (oldEntry) showLogEntry(item.id, oldEntry);
      showToast((error as Error).message);
    }
  }

  return tickRoutine;
}
