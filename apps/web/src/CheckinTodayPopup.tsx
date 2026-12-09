import { useEffect, useRef, useState } from "react";
import type { Health, Item } from "@platform/shared";
import { shortenTitle, type DayStatus } from "./checkinStatus";
import { findIndiaDay, formatDayMonth } from "./dates";

// The height the pop-up can grow to once a reason field shows, in pixels.
const popupRoomNeeded = 240;

// The three lights the pop-up and the phone cards offer (decision 16): Green, Yellow and Red.
export const todayLights: { health: Health; label: string }[] = [
  { health: "on", label: "Green" },
  { health: "risk", label: "Yellow" },
  { health: "blocked", label: "Red" },
];

// Tells whether a light button shows pressed for today's state: Red also shows pressed for Late (decision 16).
export function isLightPressed(light: Health, status: DayStatus): boolean {
  return status === light || (light === "blocked" && status === "late");
}

// The pop-up of today's grid cell (legacy ckPop, line 5334): Green saves at once; Yellow and Red ask for a reason
// first. It opens under the cell or phone button it belongs to, and a click outside it closes it.
export function CheckinTodayPopup({
  item,
  anchor,
  status,
  startLight,
  onSave,
  onClose,
  showToast,
}: {
  item: Item;
  anchor: DOMRect;
  status: DayStatus;
  startLight: Health | null;
  onSave: (health: Health, reason: string) => void;
  onClose: () => void;
  showToast: (message: string) => void;
}) {
  const [pickedLight, setPickedLight] = useState<Health | null>(startLight);
  const [reason, setReason] = useState("");
  const firstLightRef = useRef<HTMLButtonElement>(null);

  // Moves focus into the dialog, onto the first light, when the pop-up opens.
  useEffect(() => {
    firstLightRef.current?.focus();
  }, []);

  // Picks a light: Green closes and saves; Yellow and Red show the reason box.
  function pickLight(light: Health) {
    if (light === "on") {
      onClose();
      onSave("on", "");
      return;
    }
    setPickedLight(light);
  }

  // Saves the picked light with its reason, or asks for a reason when it is empty.
  function save() {
    const trimmed = reason.trim();
    if (!trimmed) {
      showToast("Add a one-line reason.");
      return;
    }
    onClose();
    onSave(pickedLight!, trimmed);
  }

  const heading = `${shortenTitle(item.title)} · ${formatDayMonth(findIndiaDay())} (today)`;
  const left = Math.min(Math.max(8, anchor.left + anchor.width / 2 - 130), window.innerWidth - 268);
  // Opens above the cell when there is too little room below it, so the fixed pop-up never falls out of the window.
  const opensAbove = window.innerHeight - anchor.bottom < popupRoomNeeded && anchor.top > popupRoomNeeded;
  const placement = opensAbove ? { left, bottom: window.innerHeight - anchor.top + 6 } : { left, top: anchor.bottom + 6 };
  return (
    <>
      <div className="checkin-popup-backdrop" onClick={onClose} />
      <div className="checkin-popup" role="dialog"
        aria-modal="true"
        aria-label={heading}
        onKeyDown={(event) => {
          if (event.key === "Escape") onClose();
        }}
        style={placement}>
        <h4>{heading}</h4>
        <div className="checkin-gyr" role="group" aria-label="Status">
          {todayLights.map(({ health, label }) => (
            <button
              key={health}
              ref={health === "on" ? firstLightRef : undefined}
              type="button"
              data-health={health}
              aria-pressed={pickedLight ? pickedLight === health : isLightPressed(health, status)}
              onClick={() => pickLight(health)}
            >
              {label}
            </button>
          ))}
        </div>
        {pickedLight && pickedLight !== "on" && (
          <>
            <input
              type="text"
              autoFocus
              value={reason}
              placeholder={pickedLight === "risk" ? "Why at risk? (required)" : "What is blocking it, and who can clear it? (required)"}
              aria-label="Reason"
              onChange={(event) => setReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") save();
              }}
            />
            <div className="checkin-actions">
              <button type="button" className="btn sm primary" onClick={save}>
                Save
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
