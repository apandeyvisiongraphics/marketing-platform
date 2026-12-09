import type { Request as PipelineRequest } from "@platform/shared";
import { findIndiaDay } from "./dates";

// The pipeline stages and their legacy names, in the legacy order (legacy RSTAGE, line 1080).
export const requestStageLabels: Record<PipelineRequest["stage"], string> = {
  new: "New",
  review: "Reviewing",
  accepted: "Accepted",
  hold: "On hold",
  converted: "In work",
  done: "Delivered",
  declined: "Declined",
};

// Shows a request's number like the legacy page: "REQ-0001" (legacy reqNo, line 3887).
export function formatRequestNumber(request: PipelineRequest): string {
  return `REQ-${String(request.num).padStart(4, "0")}`;
}

// Gives the day a request was completed: Completed on, else the India day of completedAt, else null (legacy reqDone, line 3889).
export function findCompletedDay(request: PipelineRequest): string | null {
  return request.completedOn ?? (request.completedAt ? findIndiaDay(new Date(request.completedAt)) : null);
}
