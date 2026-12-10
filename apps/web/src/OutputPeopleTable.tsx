import type { Member, Output } from "@platform/shared";
import { findInitials } from "./ReviewQueueCard";

// Shows a whole percent, or "no data" when the server has none (Q42).
function formatPercent(percent: number | null): string {
  return percent === null ? "no data" : `${percent}%`;
}

// The legacy "People · <period>" panel (VIEWR.output body, line 4441): one row per person the server lists, with
// Activities, Approved work items, Routine ticks, On time and Approval rate. A person's name opens all their output
// of the period. Legacy's "N approved, M sent back" tooltip is left out: the route does not return those counts.
export function OutputPeopleTable({
  people,
  members,
  periodLabel,
  onShowPerson,
}: {
  people: Output["people"];
  members: Member[];
  periodLabel: string;
  onShowPerson: (memberId: number) => void;
}) {
  return (
    <section className="panel output-panel">
      <h3 className="panel-heading">
        People · {periodLabel} <small className="muted">counts sit next to on-time and approval rate; do not judge on counts alone</small>
      </h3>
      <div className="table-frame output-table-frame">
        <table className="item-table output-table">
          <thead>
            <tr>
              <th>Person</th>
              <th className="number">Activities</th>
              <th className="number">Approved work items</th>
              <th className="number">Routine ticks</th>
              <th className="number">On time</th>
              <th className="number">Approval rate</th>
            </tr>
          </thead>
          <tbody>
            {people.map((person) => {
              const member = members.find((each) => each.id === person.member);
              return (
                <tr key={person.member}>
                  <td>
                    <span className="avatar" style={{ background: member?.color ?? "#626265" }} aria-hidden="true">
                      {member ? findInitials(member.name) : "–"}
                    </span>{" "}
                    <button type="button" className="link-button" onClick={() => onShowPerson(person.member)}>
                      {member?.name ?? "No owner"}
                    </button>
                  </td>
                  <td className="number">
                    <b>{person.activities}</b>
                  </td>
                  <td className="number">{person.approvedItems}</td>
                  <td className="number">{person.routineTicks}</td>
                  <td className="number">{formatPercent(person.onTimePct)}</td>
                  <td className="number">{formatPercent(person.approvalRatePct)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="output-page-note">
        On time: approved work finished by its due date. Approval rate: reviews approved out of all reviews (approved plus sent back) in the
        period.
      </p>
    </section>
  );
}
