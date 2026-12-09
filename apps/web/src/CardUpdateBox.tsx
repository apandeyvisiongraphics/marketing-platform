import { useState } from "react";
import type { Health } from "@platform/shared";
import { healthLabels } from "./itemLabels";

// The card's inline "Post today's update" box (legacy cpBoxHtml, line 4887): the "Status light" segment, On track
// first picked, and the note. The note is optional for On track only (decision 12). onPost answers whether it was saved.
export function CardUpdateBox({
  onPost,
  onCancel,
  showToast,
}: {
  onPost: (light: Health, note: string) => Promise<boolean>;
  onCancel: () => void;
  showToast: (message: string) => void;
}) {
  const [light, setLight] = useState<Health>("on");
  const [note, setNote] = useState("");
  const [posting, setPosting] = useState(false);

  // Asks for a note unless On track (legacy cp-go, line 4893), then posts and lets the parent close the box.
  async function post() {
    if (light !== "on" && !note.trim()) {
      showToast(`Say what is wrong for ${healthLabels[light]}.`);
      return;
    }
    setPosting(true);
    const saved = await onPost(light, note);
    if (!saved) setPosting(false);
  }

  return (
    <div className="card-box" onClick={(event) => event.stopPropagation()}>
      <div className="segmented-control" role="group" aria-label="Status light">
        {(Object.keys(healthLabels) as Health[]).map((each) => (
          <button key={each} type="button" aria-pressed={light === each} onClick={() => setLight(each)}>
            {healthLabels[each]}
          </button>
        ))}
      </div>
      <textarea
        rows={2}
        autoFocus
        aria-label="Today's update"
        placeholder="What moved today? Required for At risk, Blocked and Late. Type @ to tag someone."
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className="card-box-actions">
        <button type="button" className="btn sm" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="btn sm primary" disabled={posting} onClick={post}>
          Post update
        </button>
      </div>
    </div>
  );
}
