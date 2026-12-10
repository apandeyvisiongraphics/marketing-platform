import { useEffect, useRef, useState, type FocusEvent } from "react";
import type { Goal, Me, Member, Request as PipelineRequest, RequestConvertResult, RequestDetail, RequestUpdate, Settings } from "@platform/shared";
import { addRequestLink, deleteRequest, fetchRequest, updateAttachment, updateRequest, uploadRequestFile } from "./api";
import { ConvertRequestModal } from "./ConvertRequestModal";
import { formatMoment } from "./dates";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { DiscussionSection } from "./DiscussionSection";
import { FilesSection } from "./FilesSection";
import { goalOptions, readGoalId } from "./goalOptions";
import { kindLabels, priorityLabels } from "./itemLabels";
import { listOptions, memberOptions, readCode } from "./options";
import { findCompletedDay, formatRequestNumber, requestStageLabels } from "./requestLabels";
import { RequestWorkBanner } from "./RequestWorkBanner";
import { renderRichText, RichTextField } from "./RichTextField";

// The legacy request drawer (F13, legacy requestForm, lines 1976-1990, with the shared header, line 1781): every field
// saves when it changes, with "Saves as you go" / "✓ Saved"; the Stage buttons, where "In work" opens "Convert to work"
// while no work is linked (decision 7); the "In work as …" banner or the "Convert to work…" button; the request fields;
// purpose and details with @ mentions; the read-only creative brief; files and links (F25); history; ‹ › through the
// requests on the list; and the ⋯ menu with Copy link and Delete. Everyone may edit the fields; the server decides and
// its refusals show as toasts, after which the fields show the saved values again.
export function RequestDrawer({
  userId,
  me,
  members,
  settings,
  goals,
  requestId,
  stepRequestIds,
  onOpenRequest,
  onClose,
  onSaved,
  onDeleted,
  showToast,
}: {
  userId: number;
  me: Me;
  members: Member[];
  settings: Settings;
  goals: Goal[];
  requestId: number;
  stepRequestIds: number[];
  onOpenRequest: (requestId: number) => void;
  onClose: () => void;
  onSaved: (request: PipelineRequest) => void;
  onDeleted: (requestId: number) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [request, setRequest] = useState<RequestDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  // Counts refusals. Each field is keyed by it, so only a refusal redraws the fields with the saved values;
  // a successful save leaves them, their focus and their caret as they are.
  const [resetCount, setResetCount] = useState(0);
  const [savedFlash, setSavedFlash] = useState<object | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [convertOpen, setConvertOpen] = useState(false);
  // True while a Stage change is on its way, so a second click cannot label its toast with a stale old stage.
  const [changingStage, setChangingStage] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  // The saves wait in line: the newest one in the queue, how many are still on their way, and whether one was refused.
  const saveQueue = useRef(Promise.resolve());
  const savesOnTheirWay = useRef(0);
  const refusedSinceRedraw = useRef(false);

  // Loads the request and its history whenever another request is opened. An answer that comes back after
  // another request was opened is ignored, so the drawer never shows one request while saving to another.
  useEffect(() => {
    let cancelled = false;
    setRequest(null);
    setLoadError("");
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

  // Saves the field being edited before the drawer closes or moves to another request, like the item drawer:
  // Close, Escape, the scrim, ‹ › and Back all change the address, and this blurs the focused field first.
  useEffect(() => {
    // Blurs the focused field when it is inside the drawer.
    function leaveFocusedField() {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && drawerRef.current?.contains(focused)) focused.blur();
    }
    addEventListener("hashchange", leaveFocusedField);
    return () => removeEventListener("hashchange", leaveFocusedField);
  }, []);

  // Escape closes the confirm box or the Convert modal, or else the drawer, like the legacy page (legacy line 1455).
  useEffect(() => {
    // Closes the confirm box, the Convert modal or the drawer on Escape.
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (deleteConfirmOpen) setDeleteConfirmOpen(false);
      else if (convertOpen) setConvertOpen(false);
      else onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, deleteConfirmOpen, convertOpen]);

  // Shows "✓ Saved" for 2 seconds after a save, then "Saves as you go" again (legacy flash, line 4968).
  useEffect(() => {
    if (!savedFlash) return;
    const timer = setTimeout(() => setSavedFlash(null), 2000);
    return () => clearTimeout(timer);
  }, [savedFlash]);

  // Queues one field change behind the saves already on their way, so the server gets them in order.
  // Resolves to whether it was saved.
  function save(changes: RequestUpdate): Promise<boolean> {
    return queueWrite(() => updateRequest(userId, requestId, changes));
  }

  // Queues a link or file write. Its answer is only the changed attachment, so the drawer shows the change once the
  // request is reloaded.
  function saveChild(write: () => Promise<unknown>): Promise<boolean> {
    return queueWrite(async () => {
      await write();
      return null;
    });
  }

  // Queues one write behind the writes already on their way, so the server gets them in order. Resolves to whether it
  // was saved.
  function queueWrite(write: () => Promise<PipelineRequest | null>): Promise<boolean> {
    savesOnTheirWay.current++;
    const saved = saveQueue.current.then(() => sendWrite(write));
    saveQueue.current = saved.then(() => undefined);
    return saved;
  }

  // Sends one write. On success the drawer and the list show the saved request a field change answers with, then the
  // request is reloaded. On refusal the server's message is a toast. Once no write is on its way any more, a refusal
  // redraws the fields from the newest answer, so no field ever shows a value older than the server's.
  async function sendWrite(write: () => Promise<PipelineRequest | null>): Promise<boolean> {
    let wasSaved = false;
    try {
      const saved = await write();
      if (saved) {
        setRequest((current) => current && { ...current, ...saved });
        onSaved(saved);
      }
      setSavedFlash({});
      wasSaved = true;
    } catch (error) {
      showToast((error as Error).message);
      refusedSinceRedraw.current = true;
    }
    if (wasSaved) await reloadRequest();
    savesOnTheirWay.current--;
    if (savesOnTheirWay.current === 0 && refusedSinceRedraw.current) {
      refusedSinceRedraw.current = false;
      setResetCount((count) => count + 1);
    }
    return wasSaved;
  }

  // Reloads the request after a saved write, for its new history line and, after a link or file change, the files and
  // links and their count for the list and the board. A failed reload keeps the saved change and says so plainly.
  async function reloadRequest() {
    try {
      const reloaded = await fetchRequest(userId, requestId);
      setRequest(reloaded);
      onSaved(reloaded);
    } catch {
      showToast("Saved, but the request could not be reloaded. Close and open it again.");
    }
  }

  // Uploads a file (F25). A refusal shows as the legacy "Upload failed: <reason>." toast, as in the item drawer.
  function uploadRequestFileWithMessage(file: File): Promise<boolean> {
    return saveChild(async () => {
      try {
        await uploadRequestFile(userId, requestId, file);
      } catch (error) {
        throw new Error(`Upload failed: ${(error as Error).message.replace(/\.$/, "")}.`);
      }
    });
  }

  // Removes a link or file and offers Undo in the toast, which restores it (legacy filedel, line 1886).
  async function removeAttachment(attachmentId: number) {
    if (await saveChild(() => updateAttachment(userId, attachmentId, true))) {
      showToast("Removed", () => saveChild(() => updateAttachment(userId, attachmentId, false)));
    }
  }

  // Moves the request to another stage from the Stage buttons, with the legacy toast "<title> · Stage: A → B"
  // (legacy moveField, line 1577). It has no Undo (decision 5). "In work" with no linked work opens "Convert to work"
  // instead (decision 7).
  async function changeStage(current: PipelineRequest, stage: PipelineRequest["stage"]) {
    if (stage === "converted" && current.convertedTo === null) {
      setConvertOpen(true);
      return;
    }
    setChangingStage(true);
    const saved = await save({ stage });
    setChangingStage(false);
    if (saved) showToast(`${current.title} · Stage: ${requestStageLabels[current.stage]} → ${requestStageLabels[stage]}`);
  }

  // Closes the Convert modal once the work is made, puts the linked request in the list, shows the legacy toast and
  // opens the new work's drawer (legacy ACT['cv-go'], line 2078).
  function showConvertedWork(result: RequestConvertResult) {
    setConvertOpen(false);
    onSaved(result.request);
    showToast(`Created ${kindLabels[result.item.kind].toLowerCase()} and linked it to the request`);
    location.hash = `item-${result.item.id}`;
  }

  // Copies the request's direct link (F49), or shows it to copy by hand, with the legacy toasts (legacy ACT.copylink).
  async function copyLink() {
    setMenuOpen(false);
    const link = `${location.origin}${location.pathname}#request-${requestId}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast("Link copied");
    } catch {
      showToast(`Copy this link: ${link}`);
    }
  }

  // Opens the "Delete this?" confirm box from the menu (legacy ACT.del).
  function askToDelete() {
    setMenuOpen(false);
    setDeleteConfirmOpen(true);
  }

  // Moves the request to the trash once the saves on their way are done (decision 4, legacy trashRec): the legacy toast
  // shows without Undo, since Restore comes with slice 8, and the drawer closes and the request leaves the list.
  // A refusal shows the server's message.
  async function moveToTrash(current: PipelineRequest) {
    setDeleteConfirmOpen(false);
    await saveQueue.current;
    try {
      await deleteRequest(userId, requestId);
      showToast(`Moved to trash: ${current.title}`);
      onDeleted(requestId);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Finds a member's name as the team list shows it (Member.name, not fullName), or the given fallback like the legacy mname().
  function findName(memberId: number | null, fallback: string): string {
    return members.find((member) => member.id === memberId)?.name ?? fallback;
  }

  const stepIndex = stepRequestIds.indexOf(requestId);
  return (
    <>
      <div className="scrim" onClick={deleteConfirmOpen ? () => setDeleteConfirmOpen(false) : onClose} />
      <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label="Edit">
        {!request && (
          <div className="drawer-head">
            <div className="drawer-bar">
              <span className="drawer-crumb" />
              <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
                ✕
              </button>
            </div>
            {loadError ? (
              <p className="banner" role="alert">
                {loadError}
              </p>
            ) : (
              <p className="muted">Loading…</p>
            )}
          </div>
        )}
        {request && renderRequest(request)}
      </aside>
      {request && convertOpen && (
        <ConvertRequestModal
          userId={userId}
          request={request}
          members={members}
          settings={settings}
          goals={goals}
          onConverted={showConvertedWork}
          onClose={() => setConvertOpen(false)}
          showToast={showToast}
        />
      )}
      {request && deleteConfirmOpen && (
        <DeleteConfirmModal
          heading="Delete this?"
          text="It goes to the trash for 30 days. You can restore it from Settings → Data & backups."
          onDelete={() => moveToTrash(request)}
          onCancel={() => setDeleteConfirmOpen(false)}
        />
      )}
    </>
  );

  // Draws the loaded request: header, Stage buttons, fields, texts, creative brief, files and links, discussion and history.
  function renderRequest(request: RequestDetail) {
    const typeName = settings.requestTypes.find((value) => value.id === request.reqType)?.name ?? "Request";
    const completedDay = findCompletedDay(request) ?? "";

    // Saves the trimmed title when it is left changed; an empty title goes back to the saved one.
    function saveTitle(event: FocusEvent<HTMLInputElement>) {
      const title = event.target.value.trim();
      event.target.value = title || request.title;
      if (title && title !== request.title) save({ title });
    }

    // Saves a text or date field when it is left changed; an empty field clears it.
    function saveText(field: "requester" | "account" | "neededBy" | "deliverableUrl", event: FocusEvent<HTMLInputElement>) {
      const value = readCode(event.target.value);
      if (value !== request[field]) save({ [field]: value });
    }

    // Saves Completed on when it is left different from the day shown (Completed on, else the day of completedAt).
    function saveCompletedOn(event: FocusEvent<HTMLInputElement>) {
      if (event.target.value !== completedDay) save({ completedOn: readCode(event.target.value) });
    }

    return (
      <>
        <div className="drawer-head">
          <div className="drawer-bar">
            <p className="drawer-crumb kicker">
              {formatRequestNumber(request)} · Pipeline request · {typeName}
            </p>
            <button
              type="button"
              className="icon-button"
              aria-label="Previous"
              title="Previous"
              disabled={stepIndex <= 0}
              onClick={() => onOpenRequest(stepRequestIds[stepIndex - 1])}
            >
              ‹
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Next"
              title="Next"
              disabled={stepIndex < 0 || stepIndex >= stepRequestIds.length - 1}
              onClick={() => onOpenRequest(stepRequestIds[stepIndex + 1])}
            >
              ›
            </button>
            <span className="saved-note" aria-live="polite">
              {savedFlash ? "✓ Saved" : "Saves as you go"}
            </span>
            <div className="menu-anchor">
              <button type="button" className="icon-button" aria-label="More actions" title="More actions" aria-expanded={menuOpen} onClick={() => setMenuOpen(!menuOpen)}>
                ⋯
              </button>
              {menuOpen && (
                <div className="menu" role="menu">
                  <button type="button" role="menuitem" onClick={copyLink}>
                    Copy link
                  </button>
                  <hr />
                  <button type="button" role="menuitem" className="danger" onClick={askToDelete}>
                    Delete (30-day trash)
                  </button>
                </div>
              )}
            </div>
            <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              ✕
            </button>
          </div>
          <div className="drawer-title-row">
            <input key={resetCount} className="drawer-title" type="text" aria-label="Title" defaultValue={request.title} onBlur={saveTitle} />
          </div>
        </div>
        <div className="drawer-body">
          <section className="drawer-section">
            <h3>Stage</h3>
            <div className="button-row" role="group" aria-label="Stage">
              {(Object.keys(requestStageLabels) as PipelineRequest["stage"][]).map((stage) => (
                <button
                  key={stage}
                  type="button"
                  aria-pressed={request.stage === stage}
                  disabled={changingStage}
                  onClick={() => stage !== request.stage && changeStage(request, stage)}
                >
                  {requestStageLabels[stage]}
                </button>
              ))}
            </div>
          </section>
          {request.convertedTo !== null ? (
            <RequestWorkBanner key={request.convertedTo} userId={userId} itemId={request.convertedTo} members={members} />
          ) : (
            <div className="add-row">
              <button type="button" className="btn primary" onClick={() => setConvertOpen(true)}>
                Convert to work…
              </button>
              <span className="muted">Creates a project or a one-off work plan task, linked back to this request.</span>
            </div>
          )}
          <section className="drawer-section">
            <div className="field-grid">
              <label className="field">
                Request type
                <select key={resetCount} defaultValue={request.reqType ?? ""} onChange={(event) => save({ reqType: readCode(event.target.value) })}>
                  <option value="">Choose a type</option>
                  {listOptions(settings.requestTypes, request.reqType)}
                </select>
              </label>
              <label className="field">
                Brand
                <select key={resetCount} defaultValue={request.brand ?? ""} onChange={(event) => save({ brand: readCode(event.target.value) })}>
                  <option value="">No brand</option>
                  {listOptions(settings.brands, request.brand)}
                </select>
              </label>
              <label className="field">
                Priority
                <select key={resetCount} defaultValue={request.priority} onChange={(event) => save({ priority: event.target.value as PipelineRequest["priority"] })}>
                  {Object.entries(priorityLabels).map(([priority, label]) => (
                    <option key={priority} value={priority}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Salesperson
                <select key={resetCount} defaultValue={request.salesperson ?? ""} onChange={(event) => save({ salesperson: readCode(event.target.value) })}>
                  <option value="">Choose a salesperson</option>
                  {listOptions(settings.salespeople, request.salesperson)}
                </select>
              </label>
              <label className="field">
                Requested by (notes)
                <input key={resetCount} type="text" defaultValue={request.requester ?? ""} placeholder="If not in the list" onBlur={(event) => saveText("requester", event)} />
              </label>
              <label className="field">
                Customer / account
                <input key={resetCount} type="text" defaultValue={request.account ?? ""} placeholder="e.g. Coca-Cola" onBlur={(event) => saveText("account", event)} />
              </label>
              <label className="field">
                Needed by
                <input key={resetCount} type="date" defaultValue={request.neededBy ?? ""} onBlur={(event) => saveText("neededBy", event)} />
              </label>
              <label className="field">
                Assigned to
                <select
                  key={resetCount}
                  defaultValue={request.assignee ?? ""}
                  onChange={(event) => save({ assignee: event.target.value === "" ? null : Number(event.target.value) })}
                >
                  <option value="">Not assigned</option>
                  {memberOptions(members, request.assignee)}
                </select>
              </label>
              <label className="field">
                Goal
                <select key={resetCount} aria-label="Goal" defaultValue={request.goalId ?? ""} onChange={(event) => save({ goalId: readGoalId(event.target.value) })}>
                  <option value="">No goal</option>
                  {goalOptions(goals, request.goalId)}
                </select>
              </label>
              <label className="field">
                Source
                <input type="text" value={request.source === "vector" ? "Vector sales app" : "Entered by hand"} readOnly />
              </label>
              <label className="field">
                Deliverable link
                <input
                  key={resetCount}
                  type="text"
                  defaultValue={request.deliverableUrl ?? ""}
                  placeholder="https://… final file or live page"
                  onBlur={(event) => saveText("deliverableUrl", event)}
                />
              </label>
              <label className="field">
                Completed on
                <input key={`${resetCount}-${completedDay}`} type="date" defaultValue={completedDay} onBlur={saveCompletedOn} />
              </label>
            </div>
          </section>
          <section className="drawer-section">
            <RichTextField
              key={`purpose-${resetCount}`}
              label="Purpose and audience"
              value={request.purpose}
              placeholder="Why is this needed? Who will see it? What should they do next?"
              members={members}
              myMemberId={me.memberId!}
              readOnly={false}
              onSave={(purpose) => save({ purpose })}
            />
            <RichTextField
              key={`details-${resetCount}`}
              label="Details and specs"
              value={request.details}
              placeholder="Sizes, length, channels, copy points, deadlines, examples. Type @ to mention someone."
              members={members}
              myMemberId={me.memberId!}
              readOnly={false}
              onSave={(details) => save({ details })}
            />
          </section>
          <section className="drawer-section">
            <h3>Creative brief</h3>
            {request.brief ? <div className="rich-text">{renderRichText(request.brief, members, me.memberId!)}</div> : <p className="muted">No brief yet.</p>}
          </section>
          <FilesSection
            attachments={request.attachments}
            userId={userId}
            canEdit
            onAddLink={(link) => saveChild(() => addRequestLink(userId, requestId, link))}
            onUpload={uploadRequestFileWithMessage}
            onRemove={removeAttachment}
            showToast={showToast}
          />
          <DiscussionSection
            userId={userId}
            me={me}
            members={members}
            recordRef={{ type: "requests", id: requestId }}
            onCommentsChanged={reloadRequest}
            showToast={showToast}
          />
          <details className="history">
            <summary>History ({request.history.length})</summary>
            <ul>
              {request.history.map((entry) => (
                <li key={entry.id}>
                  <b>{findName(entry.by, "Someone")}</b> · {entry.t} · {formatMoment(entry.at)}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </>
    );
  }
}
