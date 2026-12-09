import type { Member, Request as PipelineRequest, Settings } from "@platform/shared";
import type { ItemFilters } from "./itemFilters";

// How long a declined or converted request stays on the list without "Show old declined and converted" (decision 15).
const oldRequestMilliseconds = 30 * 864e5;

// Tells whether a request belongs on the list (legacy plList, line 2860): declined and converted requests not changed
// for 30 days are left out unless "Show old declined and converted" (the filter bar's showDone) is on.
export function isListedRequest(request: PipelineRequest, showOld: boolean): boolean {
  if (showOld || (request.stage !== "declined" && request.stage !== "converted")) return true;
  return Date.parse(request.updatedAt) >= Date.now() - oldRequestMilliseconds;
}

// Tells whether the search text is in the title, details, requester, customer, assignee name or brand
// (legacy passF, line 1467, with the request's assignee as its owner).
function matchesRequestSearch(request: PipelineRequest, search: string, members: Member[], settings: Settings): boolean {
  const assigneeName = members.find((member) => member.id === request.assignee)?.name ?? "";
  const brandName = settings.brands.find((value) => value.id === request.brand)?.name ?? "";
  const searched = [request.title, request.details, request.requester ?? "", request.account ?? "", assigneeName, brandName];
  return searched.join(" ").toLowerCase().includes(search.toLowerCase());
}

// Tells whether a request passes the Request type select and the filter bar (legacy plList, line 2860):
// Person and Mine look at the assignee, "_none" picks requests with nothing set.
export function passesRequestFilters(
  request: PipelineRequest,
  filters: ItemFilters,
  requestType: string,
  memberId: number,
  members: Member[],
  settings: Settings,
): boolean {
  if (requestType && request.reqType !== requestType) return false;
  if (filters.search && !matchesRequestSearch(request, filters.search, members, settings)) return false;
  if (filters.person === "_none" ? request.assignee !== null : filters.person && request.assignee !== Number(filters.person)) return false;
  if (filters.mine && request.assignee !== memberId) return false;
  if (filters.brand && request.brand !== filters.brand) return false;
  if (filters.goal === "_none") return request.goalId === null;
  return !filters.goal || String(request.goalId) === filters.goal;
}
