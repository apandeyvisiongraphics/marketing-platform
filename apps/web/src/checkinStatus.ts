import type { Checkin, CheckinCreate, CheckinEntry, Health, Item, Member, Settings } from "@platform/shared";
import { storeMentionsAsIds } from "./RichTextField";
import { findIndiaDay, findMinutesUntilDue, formatDay, isCheckedInToday, isOverdue, isWorkDay, needsCheckin } from "./dates";

// An item's state on one day in the check-in page: a light, no check-in after the due time, due today,
// or nothing to show (before tracking started, or no check-in needed).
export type DayStatus = Health | "miss" | "due" | "na";

// The legacy names of the day states (legacy CKL, line 2226).
export const dayStatusLabels: Record<DayStatus, string> = {
  on: "On track",
  risk: "At risk",
  blocked: "Blocked",
  late: "Late",
  miss: "No check-in",
  due: "Due today",
  na: "—",
};

// Gives an item's state today (legacy todayStatus, line 2233): today's light, or No check-in once the due time
// passed on a work day, or Due today before it.
export function findTodayStatus(item: Item, checkinSettings: Settings["checkin"]): DayStatus {
  if (item.lastCheck && isCheckedInToday(item)) return item.lastCheck.h;
  if (!needsCheckin(item) || !isWorkDay(findIndiaDay(), checkinSettings.days)) return "na";
  return findMinutesUntilDue(checkinSettings.due) <= 0 ? "miss" : "due";
}

// Finds the item's latest entry on a day, by anyone (decision 17), or null when there is none.
function findDayEntry(item: Item, day: string, checkins: Checkin[]): CheckinEntry | null {
  let latest: CheckinEntry | null = null;
  for (const checkin of checkins) {
    if (checkin.date !== day) continue;
    for (const entry of checkin.entries) {
      if (entry.itemId === item.id && (!latest || entry.at > latest.at)) latest = entry;
    }
  }
  return latest;
}

// Gives the item's light on a past day (legacy dayStatus, line 2296), or null when nobody checked it in that day.
export function findDayLight(item: Item, day: string, checkins: Checkin[]): Health | null {
  const entry = findDayEntry(item, day, checkins);
  if (entry) return entry.h;
  return item.lastCheck?.date === day ? item.lastCheck.h : null;
}

// Finds the go-live day of an item (a milestone named like Go-live, Live, Launch or Publish), else its due day
// as the release day (legacy glDate, line 2306). Null when it has neither.
export function findGoLive(item: Item): { label: string; day: string } | null {
  const goLive = item.milestones
    .filter((milestone) => milestone.date && /go[\s-]?live|^live$|launch|publish/i.test(milestone.name))
    .sort((first, second) => first.date!.localeCompare(second.date!))
    .pop();
  if (goLive) return { label: "Go-live", day: goLive.date! };
  return item.due ? { label: "Release", day: item.due } : null;
}

// Lists the dates that slipped (legacy slipFlags, line 2300): a passed due date and a passed open milestone of a project.
export function findSlippedDates(item: Item): string[] {
  const slipped: string[] = [];
  if (isOverdue(item)) slipped.push(`Due date passed (${formatDay(item.due)})`);
  const passed = item.milestones.find((milestone) => !milestone.done && milestone.date && milestone.date < findIndiaDay());
  if (item.kind === "project" && passed) slipped.push(`Milestone passed: ${passed.name} (${formatDay(passed.date)})`);
  return slipped;
}

// Orders check-in items like legacy ckSort (line 2292): projects first, then by due day (none last), then by title.
export function compareCheckinItems(first: Item, second: Item): number {
  // Gives 0 for a project and 1 for a task.
  const kindOrder = (item: Item) => (item.kind === "project" ? 0 : 1);
  return kindOrder(first) - kindOrder(second) || (first.due ?? "9").localeCompare(second.due ?? "9") || first.title.localeCompare(second.title);
}

// Words a short title should not end on (legacy STOPW, line 2313).
const trailingWords = /^(for|of|the|and|with|in|on|to|a|an|at|by|from|&|-|–|—|:|\||\/)$/i;

// Shortens a title to its first words within 30 characters, so the grid row fits (legacy shortT, line 2314).
export function shortenTitle(title: string): string {
  const trimmed = title.trim();
  if (trimmed.length <= 30) return trimmed;
  const kept: string[] = [];
  for (const word of trimmed.split(/\s+/)) {
    if ([...kept, word].join(" ").length > 30) break;
    kept.push(word);
  }
  if (kept.length === 0) return `${trimmed.slice(0, 29)}…`;
  while (kept.length > 1 && trailingWords.test(kept[kept.length - 1])) kept.pop();
  return `${kept.join(" ").replace(/[,:;\-–—]+$/, "")}…`;
}

// Writes a count with its word, "1 item" or "3 items" (legacy plural).
export function pluralize(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// Builds one check-in entry like legacy recordCheckin (line 2344): the note trimmed with @ names stored as ids,
// and for Blocked the note is also the blocker.
export function buildCheckinEntry(item: Item, light: Health, note: string, members: Member[]): CheckinCreate["entries"][number] {
  const storedNote = storeMentionsAsIds(note.trim(), members);
  return { itemId: item.id, h: light, note: storedNote, ...(light === "blocked" && { blocker: storedNote }) };
}
