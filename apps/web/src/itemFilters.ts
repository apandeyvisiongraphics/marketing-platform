import type { Item, Member, Settings } from "@platform/shared";
import { isOverdue } from "./dates";
import { isClosedStatus } from "./itemLabels";

// The filters of a Work plan, Projects or Pipeline page, kept in memory only and never saved (legacy F(), line 1464).
// "" means no filter; "_none" picks items with nothing set. requestType is the Pipeline's Request type select (legacy rtype).
export type ItemFilters = {
  requestType: string;
  search: string;
  person: string;
  kind: string;
  cadence: string;
  workType: string;
  brand: string;
  goal: string;
  health: string;
  initiative: string;
  mine: boolean;
  overdue: boolean;
  showDone: boolean;
};

export const emptyFilters: ItemFilters = {
  requestType: "",
  search: "",
  person: "",
  kind: "",
  cadence: "",
  workType: "",
  brand: "",
  goal: "",
  health: "",
  initiative: "",
  mine: false,
  overdue: false,
  showDone: false,
};

// Tells whether any filter other than Show done is set, which shows "Clear filters" (legacy fActive, line 1465).
export function hasActiveFilters(filters: ItemFilters): boolean {
  return Object.entries(filters).some(([name, value]) => name !== "showDone" && value !== "" && value !== false);
}

// Tells whether an item belongs on the list, as the legacy Work plan and Projects lists choose (legacy wpList, line 2661,
// and pjList, line 2714): the page's kinds, without archived work; unless Show done is on, also without paused routines,
// dropped work, or work closed more than 14 days ago (30 on Projects).
export function isListed(item: Item, isProjects: boolean, showDone: boolean): boolean {
  if (isProjects !== (item.kind === "project") || item.archived) return false;
  if (showDone) return true;
  if (item.kind === "routine") return item.active;
  if (item.status === "dropped") return false;
  const closedDaysAgo = item.status === "done" && item.doneAt ? (Date.now() - Date.parse(item.doneAt)) / 864e5 : 0;
  return closedDaysAgo <= (isProjects ? 30 : 14);
}

// Tells whether a member owns or helps on an item (legacy involves, line 1325).
function involvesMember(item: Item, memberId: number): boolean {
  return item.owner === memberId || item.helpers.includes(memberId);
}

// Tells whether an item is open non-routine work (legacy openWork, line 2088), what the My work groups list.
export function isOpenWork(item: Item): boolean {
  return item.kind !== "routine" && !item.archived && !isClosedStatus(item.status);
}

// Tells whether an item is open non-routine work a member owns or helps on, what the My work menu badge counts (decision 13).
export function isOpenWorkOf(item: Item, memberId: number): boolean {
  return isOpenWork(item) && involvesMember(item, memberId);
}

// Tells whether the search text is in the title, description, owner name, work type or brand (legacy passF, line 1467).
// Details, requester and account have no item field yet, so they are not searched.
function matchesSearch(item: Item, search: string, members: Member[], settings: Settings): boolean {
  // Finds the name of a settings list value, or "" when it is not set.
  const findListName = (values: Settings["brands"], code: string | null) => values.find((value) => value.id === code)?.name ?? "";
  const ownerName = members.find((member) => member.id === item.owner)?.name ?? "";
  const searched = [item.title, item.desc, ownerName, findListName(settings.workTypes, item.type), findListName(settings.brands, item.brand)];
  return searched.join(" ").toLowerCase().includes(search.toLowerCase());
}

// Tells whether a value matches a select filter: "" matches all, "_none" matches nothing set, anything else must be equal.
function matchesChoice(value: string | null, choice: string): boolean {
  if (choice === "") return true;
  if (choice === "_none") return value === null;
  return value === choice;
}

// Tells whether an item passes every filter of the page (legacy passF, line 1466, and the initiative filter, line 2661).
export function passesFilters(item: Item, filters: ItemFilters, memberId: number, members: Member[], settings: Settings): boolean {
  if (filters.search && !matchesSearch(item, filters.search, members, settings)) return false;
  if (filters.person === "_none" ? item.owner !== null : filters.person && !involvesMember(item, Number(filters.person))) return false;
  if (filters.mine && !involvesMember(item, memberId)) return false;
  if (!matchesChoice(item.type, filters.workType) || !matchesChoice(item.brand, filters.brand)) return false;
  if (!matchesChoice(item.goalId === null ? null : String(item.goalId), filters.goal)) return false;
  if (!matchesChoice(item.kind, filters.kind) || !matchesChoice(item.cadence, filters.cadence)) return false;
  if (!matchesChoice(item.health, filters.health)) return false;
  if (!matchesChoice(item.initId, filters.initiative)) return false;
  return !filters.overdue || isOverdue(item);
}
