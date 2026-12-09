import type { ReactNode } from "react";
import type { Member, Request as PipelineRequest, Settings } from "@platform/shared";
import { findIndiaDay, formatDay } from "./dates";
import { findCompletedDay, formatRequestNumber, requestStageLabels } from "./requestLabels";

// One List column: its sort key, header, the value it sorts by and how a cell shows (legacy VIEWR.pipeline, lines 2871-2882).
type RequestColumn = {
  key: string;
  label: string;
  sortValue: (request: PipelineRequest) => string | number;
  render: (request: PipelineRequest) => ReactNode;
};

// The stage codes in the legacy order, so Stage sorts New first and Declined last.
const stageOrder = Object.keys(requestStageLabels);

// Builds the eleven legacy Pipeline List columns, in the legacy order. Empty values sort last ("~" or "9").
function buildRequestColumns(members: Member[], settings: Settings): RequestColumn[] {
  // Finds a member's name, or the fallback.
  const findMemberName = (memberId: number | null, fallback: string) => members.find((member) => member.id === memberId)?.name ?? fallback;
  // Finds the name of a request type, or the fallback.
  const findTypeName = (code: string | null, fallback: string) => settings.requestTypes.find((value) => value.id === code)?.name ?? fallback;
  // Finds a brand of the settings list.
  const findBrand = (code: string | null) => settings.brands.find((value) => value.id === code);
  return [
    { key: "num", label: "ID", sortValue: (request) => request.num, render: formatRequestNumber },
    {
      key: "title",
      label: "Request",
      sortValue: (request) => request.title.toLowerCase(),
      render: (request) => <a href={`#request-${request.id}`}>{request.title}</a>,
    },
    { key: "type", label: "Type", sortValue: (request) => findTypeName(request.reqType, "~"), render: (request) => findTypeName(request.reqType, "") },
    { key: "stage", label: "Stage", sortValue: (request) => stageOrder.indexOf(request.stage), render: (request) => requestStageLabels[request.stage] },
    {
      key: "brand",
      label: "Brand",
      sortValue: (request) => findBrand(request.brand)?.name ?? "~",
      render: (request) => {
        const brand = findBrand(request.brand);
        return (
          brand && (
            <span className="tag">
              <span className="dot" style={{ background: brand.color ?? "#8e8e92" }} />
              {brand.name}
            </span>
          )
        );
      },
    },
    { key: "req", label: "Requested by", sortValue: (request) => (request.requester ?? "~").toLowerCase(), render: (request) => request.requester },
    { key: "acct", label: "Customer", sortValue: (request) => (request.account ?? "~").toLowerCase(), render: (request) => request.account },
    { key: "need", label: "Needed by", sortValue: (request) => request.neededBy ?? "9", render: (request) => formatDay(request.neededBy) },
    { key: "asg", label: "Assigned", sortValue: (request) => findMemberName(request.assignee, "~"), render: (request) => findMemberName(request.assignee, "—") },
    {
      key: "cdone",
      label: "Completed",
      sortValue: (request) => findCompletedDay(request) ?? "9",
      render: (request) => {
        const completedDay = findCompletedDay(request);
        return completedDay && formatDay(completedDay);
      },
    },
    { key: "at", label: "Added", sortValue: (request) => request.createdAt, render: (request) => formatDay(findIndiaDay(new Date(request.createdAt))) },
  ];
}

// Sorts the List rows by the chosen column and direction, so the table and the drawer's ‹ › step through the same order.
// An unknown column keeps the server's order.
export function sortRequests(requests: PipelineRequest[], members: Member[], settings: Settings, sortKey: string, sortDirection: string): PipelineRequest[] {
  const sortColumn = buildRequestColumns(members, settings).find((column) => column.key === sortKey);
  if (!sortColumn) return requests;
  const directionSign = sortDirection === "desc" ? -1 : 1;
  return [...requests].sort((a, b) => {
    const first = sortColumn.sortValue(a);
    const second = sortColumn.sortValue(b);
    return (first < second ? -1 : first > second ? 1 : 0) * directionSign;
  });
}

// The legacy Pipeline List view (legacy listView with noBulk, line 2873): a click on a header sorts by it ascending,
// a second click descending, with ↑ or ↓ beside the sorted header. A click on a row opens the request. No bulk select.
// The rows arrive already sorted.
export function RequestListTable({
  requests,
  members,
  settings,
  sortKey,
  sortDirection,
  onSort,
  onOpenRequest,
}: {
  requests: PipelineRequest[];
  members: Member[];
  settings: Settings;
  sortKey: string;
  sortDirection: string;
  onSort: (columnKey: string) => void;
  onOpenRequest: (requestId: number) => void;
}) {
  const columns = buildRequestColumns(members, settings);
  return (
    <div className="table-frame">
      <table className="item-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column.key}>
                <button type="button" className="sort-button" onClick={() => onSort(column.key)}>
                  {column.label}
                  {sortKey === column.key && (sortDirection === "desc" ? " ↓" : " ↑")}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {requests.map((request) => (
            <tr key={request.id} onClick={() => onOpenRequest(request.id)}>
              {columns.map((column) => (
                <td key={column.key} className={column.key === "title" ? "item-title" : undefined}>
                  {column.render(request)}
                </td>
              ))}
            </tr>
          ))}
          {requests.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="muted table-empty">
                Nothing matches these filters.
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
