import { useEffect, useState } from "react";
import type { Request as PipelineRequest } from "@platform/shared";
import { fetchRequest } from "./api";

// The item drawer's line for work made from a pipeline request (legacy itemForm, line 1928): "From pipeline request:
// <title> · requested by <requester or sales>", where the title opens the request's drawer. It fetches the request by id;
// nothing shows while it loads, and a failed fetch, such as a deleted request, shows the server's message.
export function ItemRequestLine({ userId, requestId }: { userId: number; requestId: number }) {
  const [request, setRequest] = useState<PipelineRequest | null>(null);
  const [loadError, setLoadError] = useState("");

  // Loads the request. An answer that comes back after the line closed is ignored.
  useEffect(() => {
    let cancelled = false;
    fetchRequest(userId, requestId)
      .then((loaded) => {
        if (!cancelled) setRequest(loaded);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, requestId]);

  if (loadError) return <p className="muted">From pipeline request: {loadError}</p>;
  if (!request) return null;
  return (
    <p className="muted">
      From pipeline request:{" "}
      <button type="button" className="link-button" onClick={() => (location.hash = `request-${request.id}`)}>
        {request.title}
      </button>{" "}
      · requested by {request.requester ?? "sales"}
    </p>
  );
}
