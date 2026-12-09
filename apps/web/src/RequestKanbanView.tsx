import { useState } from "react";
import type { Goal, Item, Member, Request as PipelineRequest, RequestConvertResult, RequestUpdate, Settings } from "@platform/shared";
import { updateRequest } from "./api";
import { ConvertRequestModal } from "./ConvertRequestModal";
import { findBucketDay, formatDay } from "./dates";
import { KanbanBoard } from "./KanbanBoard";
import { kindLabels } from "./itemLabels";
import { requestGroupings, type RequestColumn } from "./requestKanban";
import { RequestKanbanCard } from "./RequestKanbanCard";

// Builds the PATCH body that puts a request into a column of the grouping; "" is the folded "nothing set" column.
function buildRequestChange(groupBy: string, columnKey: string): RequestUpdate {
  const value = columnKey === "" ? null : columnKey;
  if (groupBy === "reqType") return { reqType: value };
  if (groupBy === "brand") return { brand: value };
  if (groupBy === "assignee") return { assignee: value === null ? null : Number(value) };
  if (groupBy === "priority") return { priority: columnKey as PipelineRequest["priority"] };
  return { stage: columnKey as PipelineRequest["stage"] };
}

// The Pipeline Kanban (F13, legacy VIEWR.pipeline, lines 2884-2890, and the Priority and Needed by boards, line 5243):
// the board of the chosen grouping, request cards that open the drawer, and drops saved through the request's PATCH with
// the legacy toast "<title> · <Label>: A → B" and no Undo (decision 5). A drop on "In work" with no linked work opens
// "Convert to work" instead (decision 7). The Stage board's New column has "+ Request". Everyone may drag; the server
// decides and its refusals show as toasts. A polite live region announces each move.
export function RequestKanbanView({
  userId,
  groupBy,
  columns,
  members,
  settings,
  goals,
  allItems,
  onOpenRequest,
  onSaved,
  onAddRequest,
  showToast,
}: {
  userId: number;
  groupBy: string;
  columns: RequestColumn[];
  members: Member[];
  settings: Settings;
  goals: Goal[];
  allItems: Item[];
  onOpenRequest: (requestId: number) => void;
  onSaved: (request: PipelineRequest) => void;
  onAddRequest: () => void;
  showToast: (message: string) => void;
}) {
  const [converting, setConverting] = useState<PipelineRequest | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const fieldLabel = requestGroupings.find((grouping) => grouping.value === groupBy)!.label;

  // Finds a column's label, for the toast and the announcement.
  function findLabel(columnKey: string): string {
    return columns.find((column) => column.key === columnKey)?.label ?? columnKey;
  }

  // Saves one field change, shows "<title> · <Label>: <old> → <new>" (legacy moveField, line 1583) and announces the new
  // column; a refusal shows the server's message and announces nothing.
  async function saveMove(request: PipelineRequest, toKey: string, changes: RequestUpdate, oldText: string, newText: string) {
    try {
      onSaved(await updateRequest(userId, request.id, changes));
      showToast(`${request.title} · ${fieldLabel}: ${oldText} → ${newText}`);
      setAnnouncement(`${request.title} moved to ${findLabel(toKey)}.`);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Moves a request between needed-by columns (legacy moveDue for requests, line 5026): a past column only explains,
  // "No date" clears the date, and the others set this week's, next week's or a later Friday.
  function moveNeededBy(request: PipelineRequest, columnKey: string) {
    if (columnKey === "past") return showToast("Pick a past date in the card itself.");
    const day = columnKey === "none" ? null : findBucketDay(columnKey as "week" | "next" | "later");
    saveMove(request, columnKey, { neededBy: day }, formatDay(request.neededBy), formatDay(day));
  }

  // Handles a drop or key move to another column (legacy move, line 2888); a move inside a column changes nothing,
  // since cards are sorted by needed-by date.
  function dropRequest(request: PipelineRequest, fromKey: string, toKey: string) {
    if (fromKey === toKey) return;
    if (groupBy === "stage" && toKey === "converted" && request.convertedTo === null) return setConverting(request);
    if (groupBy === "neededBy") return moveNeededBy(request, toKey);
    saveMove(request, toKey, buildRequestChange(groupBy, toKey), findLabel(fromKey), findLabel(toKey));
  }

  // Closes the Convert modal once the work is made, puts the linked request on the board, shows the legacy toast and
  // opens the new work's drawer (legacy ACT['cv-go'], line 2078).
  function showConvertedWork(result: RequestConvertResult) {
    setConverting(null);
    onSaved(result.request);
    showToast(`Created ${kindLabels[result.item.kind].toLowerCase()} and linked it to the request`);
    location.hash = `item-${result.item.id}`;
  }

  return (
    <>
      <KanbanBoard
        columns={columns}
        boardKey={`pl|${groupBy}`}
        addLabel="Request"
        canAddTo={(columnKey) => groupBy === "stage" && columnKey === "new"}
        canMove={() => true}
        renderCard={(request, dragState) => (
          <RequestKanbanCard
            request={request}
            groupBy={groupBy}
            members={members}
            settings={settings}
            linkedWork={allItems.find((item) => item.id === request.convertedTo) ?? null}
            dragState={dragState}
            onOpen={() => onOpenRequest(request.id)}
          />
        )}
        onAdd={onAddRequest}
        onDrop={dropRequest}
        onRefused={() => undefined}
      />
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
      {converting && (
        <ConvertRequestModal
          userId={userId}
          request={converting}
          members={members}
          settings={settings}
          goals={goals}
          onConverted={showConvertedWork}
          onClose={() => setConverting(null)}
          showToast={showToast}
        />
      )}
    </>
  );
}
