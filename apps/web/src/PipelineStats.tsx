import type { Request as PipelineRequest } from "@platform/shared";
import { findIndiaDay } from "./dates";

// The stages whose needed-by date still matters: the request is not in work, delivered or declined yet.
const waitingStages: PipelineRequest["stage"][] = ["new", "review", "accepted", "hold"];

// The stats row of the Pipeline page (legacy VIEWR.pipeline head, line 2865), counted over every request of the
// top-bar brand, whatever the filters: New, Reviewing, Accepted, On hold, In work, and Past needed-by (needed before
// today in India while still waiting). New is blue and Past needed-by red when they are not zero; In work is green.
export function PipelineStats({ requests }: { requests: PipelineRequest[] }) {
  const today = findIndiaDay();
  // Counts the requests in one stage.
  const countStage = (stage: PipelineRequest["stage"]) => requests.filter((request) => request.stage === stage).length;
  const pastNeededBy = requests.filter((request) => request.neededBy !== null && request.neededBy < today && waitingStages.includes(request.stage)).length;
  const stats = [
    { label: "New", count: countStage("new"), tone: countStage("new") ? "info" : "" },
    { label: "Reviewing", count: countStage("review"), tone: "" },
    { label: "Accepted", count: countStage("accepted"), tone: "" },
    { label: "On hold", count: countStage("hold"), tone: "" },
    { label: "In work", count: countStage("converted"), tone: "ok" },
    { label: "Past needed-by", count: pastNeededBy, tone: pastNeededBy ? "bad" : "" },
  ];
  return (
    <ul className="stats" aria-label="Pipeline stats">
      {stats.map((stat) => (
        <li key={stat.label} className={`stat ${stat.tone}`}>
          <b>{stat.count}</b>
          <span>{stat.label}</span>
        </li>
      ))}
    </ul>
  );
}
