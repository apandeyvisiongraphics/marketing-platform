import type { FocusEvent } from "react";
import type { Item, ItemUpdate, Settings } from "@platform/shared";
import { findIndiaDay } from "./dates";
import { listOptions } from "./options";

// The content stages and their legacy labels, in the legacy order (legacy CSTAGE, line 3404).
const contentStageLabels: Record<NonNullable<Item["cstage"]>, string> = {
  planned: "Planned",
  inprogress: "In progress",
  submitted: "Submitted",
  revise: "Revision required",
  approved: "Approved",
  published: "Published",
};

// Tells whether a content piece missed its publish date (legacy contentLate, line 3767).
function isContentLate(item: Item): boolean {
  return item.contentType !== null && !item.archived && item.publishDate !== null && item.publishDate < findIndiaDay() && item.cstage !== "published" && item.status !== "dropped";
}

// Reads a text or select value as a code, null when it is empty ("not set" is null, spec section 5).
function readCode(value: string): string | null {
  return value.trim() === "" ? null : value.trim();
}

// The drawer's "Content (for the calendar and KPIs)" section (F33, legacy itemForm, line 1926): content type, channel
// and publish date; for a content piece also the stage buttons, the published link and "Actually published on",
// and a red note when the publish date passed. The server decides who may set which stage and fills
// "Actually published on" when it is marked Published; its refusals show as toasts.
export function ContentSection({
  item,
  settings,
  canEdit,
  onSave,
  onChangePublishDate,
}: {
  item: Item;
  settings: Settings;
  canEdit: boolean;
  onSave: (changes: ItemUpdate) => void;
  onChangePublishDate: (day: string) => void;
}) {
  const currentStage = item.cstage ?? "planned";

  // Saves the trimmed published link when it is left changed; an empty box clears it.
  function savePublishedUrl(event: FocusEvent<HTMLInputElement>) {
    const link = readCode(event.target.value);
    if (link !== item.publishedUrl) onSave({ publishedUrl: link });
  }

  return (
    <section className="drawer-section" aria-label="Content">
      <h3>Content (for the calendar and KPIs)</h3>
      <div className="field-grid">
        <label className="field">
          Content type
          <select defaultValue={item.contentType ?? ""} disabled={!canEdit} onChange={(event) => onSave({ contentType: readCode(event.target.value) })}>
            <option value="">Not a content piece</option>
            {listOptions(settings.contentTypes, item.contentType)}
          </select>
        </label>
        <label className="field">
          Channel
          <select defaultValue={item.channel ?? ""} disabled={!canEdit} onChange={(event) => onSave({ channel: readCode(event.target.value) })}>
            <option value="">No channel</option>
            {listOptions(settings.channels, item.channel)}
          </select>
        </label>
        <label className="field">
          Publish date
          <input key={item.publishDate} type="date" defaultValue={item.publishDate ?? ""} readOnly={!canEdit} onBlur={(event) => onChangePublishDate(event.target.value)} />
        </label>
      </div>
      {item.contentType && (
        <>
          <div className="field">
            Content stage
            <div className="button-row" role="group" aria-label="Content stage">
              {(Object.keys(contentStageLabels) as NonNullable<Item["cstage"]>[]).map((stage) => (
                <button key={stage} type="button" aria-pressed={currentStage === stage} disabled={!canEdit} onClick={() => stage !== currentStage && onSave({ cstage: stage })}>
                  {contentStageLabels[stage]}
                </button>
              ))}
            </div>
          </div>
          <div className="field-grid">
            <label className="field">
              Published link{item.cstage === "published" ? "" : " (needed to mark Published)"}
              <input key={item.publishedUrl} type="text" placeholder="https://…" defaultValue={item.publishedUrl ?? ""} readOnly={!canEdit} onBlur={savePublishedUrl} />
            </label>
            <label className="field">
              Actually published on
              <input
                key={item.publishedOn}
                type="date"
                defaultValue={item.publishedOn ?? ""}
                readOnly={!canEdit}
                onBlur={(event) => readCode(event.target.value) !== item.publishedOn && onSave({ publishedOn: readCode(event.target.value) })}
              />
            </label>
            {isContentLate(item) && <p className="late-note">Overdue: the publish date has passed and it is not published yet.</p>}
          </div>
        </>
      )}
    </section>
  );
}
