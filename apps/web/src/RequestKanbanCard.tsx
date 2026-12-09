import type { Item, Member, Request as PipelineRequest, Settings } from "@platform/shared";
import { countDaysUntil, formatDayMonth } from "./dates";
import type { CardDragState } from "./KanbanBoard";
import { indicatorPaths, renderIndicator } from "./KanbanCard";
import { findProgress, kindLabels, priorityLabels, statusLabels } from "./itemLabels";
import { formatRequestNumber, requestStageLabels } from "./requestLabels";

// The stages where a request still waits, so its needed-by chip warns when the date is near or past.
const waitingStages: PipelineRequest["stage"][] = ["new", "review", "accepted", "hold"];

// Draws the needed-by chip, "8-Dec", red with "Past its date" when a waiting request is late, amber within 3 days
// (legacy dueChip, line 4959).
function renderNeededByChip(request: PipelineRequest) {
  if (!request.neededBy) return null;
  const daysLeft = countDaysUntil(request.neededBy);
  const isWaiting = waitingStages.includes(request.stage);
  const isLate = isWaiting && daysLeft < 0;
  const urgency = isLate ? " late" : isWaiting && daysLeft <= 3 ? " soon" : "";
  return (
    <span className={`due${urgency}`} title={isLate ? "Past its date" : undefined}>
      {formatDayMonth(request.neededBy)}
    </span>
  );
}

// Describes the linked work's line, "→ <Kind>: <status>" with its progress when it has one (legacy reqCard, line 5215).
function describeLinkedWork(item: Item): string {
  const progress = findProgress(item);
  return `→ ${kindLabels[item.kind]}: ${statusLabels[item.status]}${progress === null ? "" : ` · ${progress}%`}`;
}

// One Pipeline Kanban card (legacy reqCard override, lines 5205-5216): the ≡ handle, a priority edge, "REQ-0001 <title>",
// chips for Urgent or High priority, stage, request type, brand, Vector, assignee or "Not assigned" (the grouped one
// hidden), the needed-by chip, the files and comments indicators, "From <requester> · <customer>" or "No requester yet",
// and the linked work's line whenever its converted work is found (In work, and Delivered too). Delivered and declined
// requests show as closed.
// A click on the card opens the request drawer.
export function RequestKanbanCard({
  request,
  groupBy,
  members,
  settings,
  linkedWork,
  dragState,
  onOpen,
}: {
  request: PipelineRequest;
  groupBy: string;
  members: Member[];
  settings: Settings;
  linkedWork: Item | null;
  dragState: CardDragState;
  onOpen: () => void;
}) {
  const title = `${formatRequestNumber(request)} ${request.title}`;
  const typeName = settings.requestTypes.find((value) => value.id === request.reqType)?.name;
  const brand = settings.brands.find((value) => value.id === request.brand);
  const assigneeName = members.find((member) => member.id === request.assignee)?.name;
  const isClosed = request.stage === "declined" || request.stage === "done";
  const showsPriority = groupBy !== "priority" && (request.priority === "urgent" || request.priority === "high");
  const fromLine = [request.requester ? `From ${request.requester}` : "", request.account ?? ""].filter(Boolean).join(" · ");
  return (
    <article
      data-card-id={request.id}
      className={`kanban-card without-tick${isClosed ? " is-closed" : ""}${dragState.isDragged ? " dragging" : ""}`}
      onClick={onOpen}
    >
      <span
        className="grip"
        role="button"
        tabIndex={0}
        data-handle-id={request.id}
        aria-label={`Move ${request.title}. Drag, or use the arrow keys.`}
        title="Drag to move"
        onClick={(event) => event.stopPropagation()}
        {...dragState.handleProps}
      >
        ≡
      </span>
      <span className={`edge p-${request.priority}`} aria-hidden="true" />
      <div className="card-body">
        <button type="button" className="card-title">
          {title}
        </button>
        <div className="card-meta">
          {showsPriority && <span className={`pri p-${request.priority}`}>{priorityLabels[request.priority]}</span>}
          {groupBy !== "stage" && <span>{requestStageLabels[request.stage]}</span>}
          {typeName && groupBy !== "reqType" && <span>{typeName}</span>}
          {brand && groupBy !== "brand" && (
            <span className="tag">
              <span className="dot" style={{ background: brand.color ?? "#8e8e92" }} />
              {brand.name}
            </span>
          )}
          {request.source === "vector" && <span className="tag info">Vector</span>}
          {groupBy !== "assignee" && <span className={assigneeName ? undefined : "muted"}>{assigneeName ?? "Not assigned"}</span>}
          {renderNeededByChip(request)}
          {request.attachmentCount > 0 && renderIndicator("Files and links", indicatorPaths.files, request.attachmentCount)}
          {request.commentCount > 0 && renderIndicator("Comments", indicatorPaths.comments, request.commentCount)}
        </div>
        <p className="card-line">{fromLine || "No requester yet"}</p>
        {linkedWork && <p className="card-line">{describeLinkedWork(linkedWork)}</p>}
      </div>
    </article>
  );
}
