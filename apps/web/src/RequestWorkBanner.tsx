import { useEffect, useState } from "react";
import type { Item, Member } from "@platform/shared";
import { fetchItem } from "./api";
import { kindLabels, statusLabels } from "./itemLabels";

// The request drawer's banner for a request in work (legacy requestForm, line 1979): "In work as <title> · <Kind> ·
// owner <name> · <status>", where the title opens the work's drawer and a routine shows no status. It fetches the
// linked work by id; while it loads it shows "In work", and a failed fetch shows the server's message.
export function RequestWorkBanner({ userId, itemId, members }: { userId: number; itemId: number; members: Member[] }) {
  const [item, setItem] = useState<Item | null>(null);
  const [loadError, setLoadError] = useState("");

  // Loads the linked work. An answer that comes back after the banner closed is ignored.
  useEffect(() => {
    let cancelled = false;
    fetchItem(userId, itemId)
      .then((loaded) => {
        if (!cancelled) setItem(loaded);
      })
      .catch((error: Error) => {
        if (!cancelled) setLoadError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [userId, itemId]);

  if (!item) return <p className="banner info">{loadError ? `In work · ${loadError}` : "In work"}</p>;
  const ownerName = members.find((member) => member.id === item.owner)?.name ?? "No owner";
  return (
    <p className="banner info">
      In work as{" "}
      <button type="button" className="link-button" onClick={() => (location.hash = `item-${item.id}`)}>
        {item.title}
      </button>{" "}
      · {kindLabels[item.kind]} · owner {ownerName}
      {item.kind !== "routine" && ` · ${statusLabels[item.status]}`}
    </p>
  );
}
