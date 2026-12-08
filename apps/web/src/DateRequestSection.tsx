import type { Item, Member } from "@platform/shared";
import { findIndiaDay, formatDay } from "./dates";

// The drawer's pending date change request (F19, legacy dueReqSec, lines 3821 and 4196): the dates, who asked,
// when and why, tinted green when earlier and red when later. People with `dates` get "Approve new date" and
// "Decline"; everyone else reads "Waiting for Priyanka or Amit."
export function DateRequestSection({
  item,
  members,
  canDecide,
  deciding,
  onApprove,
  onDecline,
}: {
  item: Item;
  members: Member[];
  canDecide: boolean;
  deciding: boolean;
  onApprove: () => void;
  onDecline: () => void;
}) {
  const request = item.dueReq;
  if (!request) return null;
  const requesterName = members.find((member) => member.id === request.by)?.name ?? "someone";
  const heading = request.label ? `Change requested · ${request.label}` : "Date change requested";
  return (
    <section className="drawer-section" aria-label="Date change request">
      <div className={`date-change-row ${request.to < request.from ? "earlier" : "later"}`}>
        <b>
          {heading}: {formatDay(request.from)} → {formatDay(request.to)}
        </b>{" "}
        · {requesterName} · {formatDay(findIndiaDay(new Date(request.at)))}
        <br />
        <span>{request.reason}</span>
        {canDecide ? (
          <div className="add-row date-change-actions">
            <button type="button" className="btn sm primary" disabled={deciding} onClick={onApprove}>
              Approve new date
            </button>
            <button type="button" className="btn sm" disabled={deciding} onClick={onDecline}>
              Decline
            </button>
          </div>
        ) : (
          <div className="muted date-change-actions">Waiting for Priyanka or Amit.</div>
        )}
      </div>
    </section>
  );
}
