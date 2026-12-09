import type { DateChange, ItemDetail } from "@platform/shared";
import { changeItemDate } from "./api";
import type { DateTarget } from "./DateChangeModal";

// The name of each date in the toast after it moved.
const changedDateNames: Record<DateTarget["field"], string> = { due: "Due date", publishDate: "Publish date", milestone: "Milestone date" };

// Builds the date-change body for a target: a milestone is named by its id.
export function buildDateChange(target: DateTarget, to: string, reason: string): DateChange {
  if (target.field === "milestone") return { field: "milestone", milestoneId: target.milestone.id, to, reason };
  return { field: target.field, to, reason };
}

// Gives the toast after a date change (F19): "<date> changed" when it applied, else the request message.
export function describeDateChange(target: DateTarget, applied: boolean): string {
  return applied ? `${changedDateNames[target.field]} changed` : "Request sent to Priyanka and Amit";
}

// Moves a set date or asks for it to move (F19) and shows the toast. A refusal shows the server's message.
// Resolves to the saved item, or null when it was refused.
export async function sendDateChange(
  userId: number,
  itemId: number,
  target: DateTarget,
  to: string,
  reason: string,
  showToast: (message: string) => void,
): Promise<ItemDetail | null> {
  try {
    const result = await changeItemDate(userId, itemId, buildDateChange(target, to, reason));
    showToast(describeDateChange(target, result.applied));
    return result.item;
  } catch (error) {
    showToast((error as Error).message);
    return null;
  }
}
