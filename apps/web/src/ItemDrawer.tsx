import { useEffect, useRef, useState, type FocusEvent } from "react";
import type { CheckinCreate, Goal, Item, ItemDetail, ItemUpdate, Me, Member, Milestone, RoutineLogEntry, Settings } from "@platform/shared";
import {
  addLink,
  addMilestones,
  addSubtasks,
  approveDateRequest,
  approveItem,
  changeItemDate,
  createCheckins,
  declineDateRequest,
  deleteItem,
  duplicateItem,
  fetchItem,
  reorderSubtasks,
  saveRoutineLog,
  sendItemBack,
  submitItemForReview,
  restoreTrashedRecord,
  updateAttachment,
  updateItem,
  updateMilestone,
  updateSubtask,
  uploadFile,
} from "./api";
import { BlockerSection } from "./BlockerSection";
import { CheckinSection } from "./CheckinSection";
import { ContentSection } from "./ContentSection";
import { buildDateChange, describeDateChange } from "./dateChange";
import { DateChangeModal, type DateTarget, type ItemDateField } from "./DateChangeModal";
import { DateRequestSection } from "./DateRequestSection";
import { findQuickDay, formatMoment, quickDueChoices } from "./dates";
import { DeclineDateModal } from "./DeclineDateModal";
import { DeleteConfirmModal } from "./DeleteConfirmModal";
import { DiscussionSection } from "./DiscussionSection";
import { DueChangesSection } from "./DueChangesSection";
import { FilesSection } from "./FilesSection";
import { goalOptions, readGoalId } from "./goalOptions";
import { cadenceLabels, contentStageLabels, kindLabels, priorityLabels, statusLabels } from "./itemLabels";
import { ItemRequestLine } from "./ItemRequestLine";
import { MilestonesSection } from "./MilestonesSection";
import { activityTypeOptions, listOptions, memberOptions, readCode } from "./options";
import { ReviewSection } from "./ReviewSection";
import { RoutineSection } from "./RoutineSection";
import { describeRoutineTick } from "./routineLog";
import { RichTextField } from "./RichTextField";
import { SubtasksSection } from "./SubtasksSection";
import { WaitingOnSection } from "./WaitingOnSection";

// The legacy hint on a status button the person cannot use (legacy line 3733), and the ask that ends refusals.
const approverHint = "Priyanka or Amit approves, closes or sends back work";
const askApprovers = " Ask Priyanka or Amit.";

// The modal open over the drawer: moving a set date to a new day (F19), or declining a date change request.
type DateModal = { kind: "change"; target: DateTarget; to: string } | { kind: "decline" } | null;

// Tells whether a status closes the work.
function isClosed(status: Item["status"]): boolean {
  return status === "done" || status === "dropped";
}

// The legacy owner rule, for display only (the server decides): you own it, or nobody does and you made it,
// or you may edit others' work (legacy canEditItem, line 3651; helpers may not edit, Q5).
export function canEditItem(item: Item, me: Me): boolean {
  const ownsItem = item.owner === me.memberId || (item.owner === null && item.createdBy === me.memberId);
  return ownsItem || me.can.editOthers;
}

// Tells whether a status button is locked for this person (legacy statusRow, line 3729):
// without `approve`, they cannot close, drop or send back work, nor move it out of a closed status.
function isStatusLocked(status: Item["status"], item: Item, me: Me, canEdit: boolean): boolean {
  if (!canEdit) return true;
  if (me.can.approve || status === item.status) return false;
  return status === "done" || status === "dropped" || status === "revise" || isClosed(item.status);
}

// Describes an open item's progress like legacy reviewRec (line 3736): done milestones of a project that has them,
// else done sub-tasks, as "Progress 50% (from milestones)". Null when there is nothing to count.
function describeProgress(item: Item): string | null {
  const fromMilestones = item.kind === "project" && item.milestones.length > 0;
  const steps = fromMilestones ? item.milestones : item.subtasks;
  if (steps.length === 0) return null;
  const percent = Math.round((steps.filter((step) => step.done).length / steps.length) * 100);
  return `Progress ${percent}% (from ${fromMilestones ? "milestones" : "sub-tasks"})`;
}

// The legacy item drawer (F3, F4; legacy itemForm, line 1912, with the vg-consistency-v2 header, line 5268):
// every field saves when it changes, with "Saves as you go" / "✓ Saved"; the status row; Output; details and
// deliverables with the formatting bar; helpers; the blocker, waiting on, the pipeline request it came from, and files
// and links; history; ‹ › through the items on the list; and the ⋯ menu (F28): Duplicate, Turn into, Copy link, Archive,
// Delete and, for admins, the DEMO label.
// Someone else's item opens view-only with the legacy banner. The server decides; refusals show as toasts.
export function ItemDrawer({
  userId,
  me,
  members,
  settings,
  goals,
  itemId,
  stepItemIds,
  onOpenItem,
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
  itemId: number;
  stepItemIds: number[];
  onOpenItem: (itemId: number) => void;
  onClose: () => void;
  onSaved: (item: Item) => void;
  onDeleted: (itemId: number) => void;
  showToast: (message: string, undo?: () => void) => void;
}) {
  const [item, setItem] = useState<ItemDetail | null>(null);
  const [loadError, setLoadError] = useState("");
  // Counts refusals. Each field is keyed by it, so only a refusal redraws the fields with the saved values;
  // a successful save leaves them, their focus and their caret as they are.
  const [resetCount, setResetCount] = useState(0);
  const [savedFlash, setSavedFlash] = useState<object | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [dateModal, setDateModal] = useState<DateModal>(null);
  // Counts redraws of the Due, Publish date and milestone date fields after a date modal closes, so they drop the day typed for the modal.
  const [dateFieldCount, setDateFieldCount] = useState(0);
  const [decidingDate, setDecidingDate] = useState(false);
  // True while a Status or Content stage change is on its way, so a second click cannot label its Undo toast with a stale old value.
  const [changingStage, setChangingStage] = useState(false);
  const drawerRef = useRef<HTMLElement>(null);
  // The saves wait in line: the newest one in the queue, how many are still on their way, and whether one was refused.
  const saveQueue = useRef(Promise.resolve());
  const savesOnTheirWay = useRef(0);
  const refusedSinceRedraw = useRef(false);

  // Loads the item and its history whenever another item is opened. An answer that comes back after
  // another item was opened is ignored, so the drawer never shows one item while saving to another.
  useEffect(() => {
    let cancelled = false;
    setItem(null);
    setLoadError("");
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

  // Saves the field being edited before the drawer closes or moves to another item, like legacy closeDrawer
  // (line 1748), which blurs the focused field first. Close, Escape, the scrim, ‹ › and Back all change the
  // address, and this runs on that change before the drawer is redrawn, so the field's leave-field save still runs.
  useEffect(() => {
    // Blurs the focused field when it is inside the drawer.
    function leaveFocusedField() {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && drawerRef.current?.contains(focused)) focused.blur();
    }
    addEventListener("hashchange", leaveFocusedField);
    return () => removeEventListener("hashchange", leaveFocusedField);
  }, []);

  // Escape closes the open modal, or else the drawer, like the legacy page (legacy line 1455).
  useEffect(() => {
    // Closes the modal or the drawer on Escape.
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      if (deleteConfirmOpen) setDeleteConfirmOpen(false);
      else if (dateModal) closeDateModal();
      else onClose();
    }
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [onClose, dateModal, deleteConfirmOpen]);

  // Shows "✓ Saved" for 2 seconds after a save, then "Saves as you go" again (legacy flash, line 4968).
  useEffect(() => {
    if (!savedFlash) return;
    const timer = setTimeout(() => setSavedFlash(null), 2000);
    return () => clearTimeout(timer);
  }, [savedFlash]);

  // Queues one write (a field change, a review step or a date change) behind the writes already on their way,
  // so the server gets them in order and every answer is newer than the one before it. Resolves to whether it was saved.
  function queueWrite(write: () => Promise<ItemDetail>): Promise<boolean> {
    savesOnTheirWay.current++;
    const saved = saveQueue.current.then(() => sendWrite(write));
    saveQueue.current = saved.then(() => undefined);
    return saved;
  }

  // Queues one field change.
  function save(changes: ItemUpdate) {
    queueWrite(() => updateItem(userId, itemId, changes));
  }

  // Sends one write. On success the drawer and the list show what the server saved; on refusal the server's
  // message is a toast. Once no write is on its way any more, a refusal redraws the fields from the newest
  // answer, so no field ever shows a value older than the server's.
  async function sendWrite(write: () => Promise<ItemDetail>): Promise<boolean> {
    let wasSaved = false;
    try {
      const saved = await write();
      setItem(saved);
      onSaved(saved);
      setSavedFlash({});
      wasSaved = true;
    } catch (error) {
      showToast((error as Error).message);
      refusedSinceRedraw.current = true;
    }
    savesOnTheirWay.current--;
    if (savesOnTheirWay.current === 0 && refusedSinceRedraw.current) {
      refusedSinceRedraw.current = false;
      setResetCount((count) => count + 1);
    }
    return wasSaved;
  }

  // Queues one write and resolves to the server's answer, or null when it was refused. An Undo sends the answer's
  // updatedAt as expectedUpdatedAt, so the server refuses it when someone changed the item since (F48, Q44).
  async function queueWriteForAnswer(write: () => Promise<ItemDetail>): Promise<ItemDetail | null> {
    const answer: { item: ItemDetail | null } = { item: null };
    await queueWrite(async () => (answer.item = await write()));
    return answer.item;
  }

  // Changes the status from the Status buttons and offers Undo in the legacy toast (legacy moveField, line 1577).
  // When the server turned a member's Done into "submit for review", there is nothing to undo, as in legacy.
  async function changeStatus(item: Item, status: Item["status"]) {
    setChangingStage(true);
    const saved = await queueWriteForAnswer(() => updateItem(userId, itemId, { status }));
    setChangingStage(false);
    if (!saved || saved.status !== status) return;
    showToast(`${item.title} · Status: ${statusLabels[item.status]} → ${statusLabels[status]}`, () =>
      save({ status: item.status, expectedUpdatedAt: saved.updatedAt }),
    );
  }

  // Changes the content stage from its buttons and offers Undo in the legacy toast (legacy moveField, line 1577).
  // No stage shows as "Planned", like legacy.
  async function changeContentStage(item: Item, stage: NonNullable<Item["cstage"]>) {
    setChangingStage(true);
    const saved = await queueWriteForAnswer(() => updateItem(userId, itemId, { cstage: stage }));
    setChangingStage(false);
    if (!saved) return;
    showToast(`${item.title} · Content stage: ${contentStageLabels[item.cstage ?? "planned"]} → ${contentStageLabels[stage]}`, () =>
      save({ cstage: item.cstage, expectedUpdatedAt: saved.updatedAt }),
    );
  }

  // Queues a sub-task, milestone, link or file write, then reloads the item: those routes answer with the changed
  // child rows only, and the reload also brings the new history and, after a template, the work type.
  function saveChild(write: () => Promise<unknown>): Promise<boolean> {
    return queueWrite(async () => {
      await write();
      return fetchItem(userId, itemId);
    });
  }

  // Reloads the item after a comment is posted or deleted, so the list and the board show its new comment count.
  function reloadAfterComment() {
    queueWrite(() => fetchItem(userId, itemId));
  }

  // Sets a routine's state for a period through the log route, then reloads the item for its log and history line.
  // The toast has no Undo (decision 4).
  async function tickRoutine(item: Item, periodKey: string, state: RoutineLogEntry["s"]) {
    if (await saveChild(() => saveRoutineLog(userId, itemId, periodKey, state))) showToast(describeRoutineTick(item, periodKey, state));
  }

  // Removes a sub-task and offers Undo in the toast, which restores it (legacy subdel, line 1852).
  async function removeSubtask(subtaskId: number) {
    if (await saveChild(() => updateSubtask(userId, itemId, subtaskId, { deleted: true }))) {
      showToast("Sub-task removed", () => saveChild(() => updateSubtask(userId, itemId, subtaskId, { deleted: false })));
    }
  }

  // Removes a milestone and offers Undo in the toast, which restores it (legacy msdel, line 1869).
  async function removeMilestone(milestoneId: number) {
    if (await saveChild(() => updateMilestone(userId, itemId, milestoneId, { deleted: true }))) {
      showToast("Milestone removed", () => saveChild(() => updateMilestone(userId, itemId, milestoneId, { deleted: false })));
    }
  }

  // Uploads a file (F25). A refusal shows as the legacy "Upload failed: <reason>." toast.
  function uploadItemFile(file: File): Promise<boolean> {
    return saveChild(async () => {
      try {
        await uploadFile(userId, itemId, file);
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

  // Runs a review or date step through the queue and shows its legacy toast once the server saved it.
  async function runAction(write: () => Promise<ItemDetail>, successMessage: string): Promise<boolean> {
    const saved = await queueWrite(write);
    if (saved) showToast(successMessage);
    return saved;
  }

  // Closes the date modal and redraws the Due, Publish date and milestone date fields, so they show the saved dates again
  // (legacy refreshDrawer).
  function closeDateModal() {
    setDateModal(null);
    setDateFieldCount((count) => count + 1);
  }

  // Moves a set date or asks for it to move (F19). The server decides which, so the toast follows its answer:
  // "Due date changed" or "Request sent to Priyanka and Amit". The modal closes once it is saved.
  async function sendDateChange(target: DateTarget, to: string, reason: string): Promise<boolean> {
    const outcome = { applied: false };
    const saved = await queueWrite(async () => {
      const result = await changeItemDate(userId, itemId, buildDateChange(target, to, reason));
      outcome.applied = result.applied;
      return result.item;
    });
    if (!saved) return false;
    showToast(describeDateChange(target, outcome.applied));
    closeDateModal();
    return true;
  }

  // Approves the pending date change request, with the legacy toast for a due date or another date.
  async function approveNewDate(field: string) {
    setDecidingDate(true);
    await runAction(() => approveDateRequest(userId, itemId), field === "due" ? "New due date approved" : "Approved");
    setDecidingDate(false);
  }

  // Declines the pending date change request with the note and closes the modal once it is saved.
  async function declineNewDate(note: string): Promise<boolean> {
    const saved = await runAction(() => declineDateRequest(userId, itemId, note), "Declined");
    if (saved) closeDateModal();
    return saved;
  }

  // Copies the item's direct link (F49), or shows it to copy by hand, with the legacy toasts.
  async function copyLink() {
    setMenuOpen(false);
    const link = `${location.origin}${location.pathname}#item-${itemId}`;
    try {
      await navigator.clipboard.writeText(link);
      showToast("Link copied");
    } catch {
      showToast(`Copy this link: ${link}`);
    }
  }

  // Saves a change chosen in the ⋯ menu (Turn into, the DEMO label) after closing the menu.
  function saveFromMenu(changes: ItemUpdate) {
    setMenuOpen(false);
    save(changes);
  }

  // Duplicates the item once the saves on their way are done, so the copy has them, then puts the copy in the list
  // and opens it, with no toast (F28, legacy ACT.dup). A refusal shows the server's message.
  async function duplicate() {
    setMenuOpen(false);
    await saveQueue.current;
    try {
      const copy = await duplicateItem(userId, itemId);
      onSaved(copy);
      onOpenItem(copy.id);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Archives the item or restores it from the archive with the legacy toast and its Undo (F28, F48, legacy ACT.archive).
  // The drawer stays open; the list leaves archived work out, and an undone archive puts the item back in the list.
  async function toggleArchive(item: Item) {
    setMenuOpen(false);
    const archived = !item.archived;
    const saved = await queueWriteForAnswer(() => updateItem(userId, itemId, { archived }));
    if (!saved) return;
    showToast(`${archived ? "Archived" : "Restored"} ${item.title}`, () => save({ archived: !archived, expectedUpdatedAt: saved.updatedAt }));
  }

  // Opens the "Delete this?" confirm box from the menu (legacy ACT.del).
  function askToDelete() {
    setMenuOpen(false);
    setDeleteConfirmOpen(true);
  }

  // Moves the item to the trash once the saves on their way are done (F28, legacy trashRec): the legacy toast shows
  // with Undo, and the drawer closes and the item leaves the list. A refusal shows the server's message.
  async function moveToTrash(item: Item) {
    setDeleteConfirmOpen(false);
    await saveQueue.current;
    try {
      await deleteItem(userId, itemId);
      showToast(`Moved to trash: ${item.title}`, () => restoreFromTrash(item));
      onDeleted(itemId);
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Undoes a Delete (F48, legacy restoreTrash): takes the item out of the trash with the legacy toast "Restored <title>",
  // which has no Undo, then puts the item back in the list. A refusal shows the server's message.
  async function restoreFromTrash(item: Item) {
    try {
      await restoreTrashedRecord(userId, "items", itemId);
      showToast(`Restored ${item.title}`);
      onSaved(await fetchItem(userId, itemId));
    } catch (error) {
      showToast((error as Error).message);
    }
  }

  // Posts today's update of this item (F6) once the saves on their way are done, then shows the item the server
  // answered with, in the drawer and the list. A refusal is thrown for the check-in box to show.
  async function postCheckin(entry: CheckinCreate["entries"][number]) {
    await saveQueue.current;
    const result = await createCheckins(userId, { entries: [entry] });
    const checkedIn = result.items[0];
    setItem((current) => current && { ...current, ...checkedIn });
    onSaved(checkedIn);
  }

  // Finds a member's first name, or the given fallback like the legacy mname().
  function findName(memberId: number | null, fallback: string): string {
    return members.find((member) => member.id === memberId)?.name ?? fallback;
  }

  const stepIndex = stepItemIds.indexOf(itemId);
  return (
    <>
      <div className="scrim" onClick={deleteConfirmOpen ? () => setDeleteConfirmOpen(false) : dateModal ? closeDateModal : onClose} />
      <aside ref={drawerRef} className="drawer" role="dialog" aria-modal="true" aria-label="Edit">
        {!item && (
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
        {item && renderItem(item)}
      </aside>
      {item && dateModal?.kind === "change" && (
        <DateChangeModal
          item={item}
          target={dateModal.target}
          to={dateModal.to}
          canChangeDirectly={me.can.dates}
          onSend={(reason) => sendDateChange(dateModal.target, dateModal.to, reason)}
          onCancel={closeDateModal}
          showToast={showToast}
        />
      )}
      {item?.dueReq && dateModal?.kind === "decline" && (
        <DeclineDateModal item={item} requesterName={findName(item.dueReq.by, "the requester")} onDecline={declineNewDate} onCancel={closeDateModal} />
      )}
      {item && deleteConfirmOpen && (
        <DeleteConfirmModal heading="Delete this?" text="It goes to the trash for 30 days." onDelete={() => moveToTrash(item)} onCancel={() => setDeleteConfirmOpen(false)} />
      )}
    </>
  );

  // Draws the loaded item: header, status row, fields, Output, texts, helpers, discussion and history.
  function renderItem(item: ItemDetail) {
    const canEdit = canEditItem(item, me);
    const isRoutine = item.kind === "routine";
    const outputLocked = item.status === "done" && !me.can.approve;
    const kicker = kindLabels[item.kind] + (item.archived ? " · Archived" : "");
    const progress = describeProgress(item);
    // Helpers offered: active members who are not managers, not helpers already and not the owner (legacy helpersF, line 1833,
    // with members() leaving managers out, line 4559).
    const helperChoices = members.filter((member) => member.active && !member.mgr && !item.helpers.includes(member.id) && member.id !== item.owner);

    // Saves the trimmed title when it is left changed; an empty title goes back to the saved one.
    function saveTitle(event: FocusEvent<HTMLInputElement>) {
      const title = event.target.value.trim();
      event.target.value = title || item.title;
      if (title && title !== item.title) save({ title });
    }

    // Saves a new due or publish date. A set due date moves only through the date modal, with a reason (F19, legacy
    // CHG.fld and qdate, lines 1811 and 1820). A set publish date moves straight away with `dates` and otherwise
    // opens the request modal (legacy patch wrapper and askDate, lines 4161-4176). Setting a first date or clearing
    // it is a normal save, which the server may refuse.
    function changeDate(field: ItemDateField, day: string) {
      if (day === (item[field] ?? "")) return;
      const needsModal = item[field] !== null && day !== "" && (field === "due" || !me.can.dates);
      if (needsModal) setDateModal({ kind: "change", target: { field }, to: day });
      else save({ [field]: readCode(day) });
    }

    // Saves a milestone's new date. Without `dates` a set date opens the request modal (legacy askDate, line 4179);
    // otherwise it is a normal save, which the server may refuse.
    function changeMilestoneDate(milestone: Milestone, day: string) {
      if (milestone.date !== null && day !== "" && !me.can.dates) {
        setDateModal({ kind: "change", target: { field: "milestone", milestone }, to: day });
        return;
      }
      saveChild(() => updateMilestone(userId, itemId, milestone.id, { date: readCode(day) }));
    }

    // Saves the estimate in hours when it is left changed; an empty field clears it.
    function saveEstimate(event: FocusEvent<HTMLInputElement>) {
      const hours = event.target.value === "" ? null : Number(event.target.value);
      if (hours !== item.estHours) save({ estHours: hours });
    }

    // Saves the quantity as a whole number when it is left changed; empty counts as 1. Anything below 1 goes back
    // to the saved quantity with the legacy message.
    function saveQuantity(event: FocusEvent<HTMLInputElement>) {
      const quantity = event.target.value === "" ? 1 : Math.floor(Number(event.target.value));
      if (!(quantity >= 1)) {
        event.target.value = String(item.qty);
        showToast("Quantity is a whole number, 1 or more.");
        return;
      }
      event.target.value = String(quantity);
      if (quantity !== item.qty) save({ qty: quantity });
    }

    return (
      <>
        <div className="drawer-head">
          <div className="drawer-bar">
            <nav className="drawer-crumb" aria-label="Breadcrumb">
              <span>Marketing Desk</span>
              <i>›</i>
              <span>{kicker}</span>
              <i>›</i>
              <b>{item.title.length > 48 ? `${item.title.slice(0, 47)}…` : item.title}</b>
            </nav>
            <button type="button" className="icon-button" aria-label="Previous" title="Previous" disabled={stepIndex <= 0} onClick={() => onOpenItem(stepItemIds[stepIndex - 1])}>
              ‹
            </button>
            <button
              type="button"
              className="icon-button"
              aria-label="Next"
              title="Next"
              disabled={stepIndex < 0 || stepIndex >= stepItemIds.length - 1}
              onClick={() => onOpenItem(stepItemIds[stepIndex + 1])}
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
                  <button type="button" role="menuitem" onClick={duplicate}>
                    Duplicate
                  </button>
                  {item.kind === "task" && (
                    <button type="button" role="menuitem" onClick={() => saveFromMenu({ kind: "project" })}>
                      Turn into a project
                    </button>
                  )}
                  {item.kind === "project" && (
                    <button type="button" role="menuitem" onClick={() => saveFromMenu({ kind: "task" })}>
                      Turn into a one-off task
                    </button>
                  )}
                  <button type="button" role="menuitem" onClick={copyLink}>
                    Copy link
                  </button>
                  <button type="button" role="menuitem" onClick={() => toggleArchive(item)}>
                    {item.archived ? "Restore from archive" : "Archive"}
                  </button>
                  <hr />
                  <button type="button" role="menuitem" className="danger" onClick={askToDelete}>
                    Delete (30-day trash)
                  </button>
                  {me.role === "admin" && (
                    <>
                      <hr />
                      <button type="button" role="menuitem" onClick={() => saveFromMenu({ demo: !item.demo })}>
                        {item.demo ? "Mark as real data (remove DEMO label)" : "Mark as DEMO / placeholder"}
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>
            <button type="button" className="icon-button" aria-label="Close" title="Close (Esc)" onClick={onClose}>
              ✕
            </button>
          </div>
          <div className="drawer-title-row">
            <input
              key={resetCount}
              className="drawer-title"
              type="text"
              aria-label="Title"
              defaultValue={item.title}
              readOnly={!canEdit}
              onBlur={saveTitle}
            />
            {item.demo && <span className="tag demo">DEMO</span>}
          </div>
        </div>
        <div className="drawer-body">
          {!canEdit && (
            <p className="banner info">
              View only. This is {findName(item.owner, "unassigned work")}'s work. You can comment below.{askApprovers}
            </p>
          )}
          {isRoutine && (
            <RoutineSection item={item} workDays={settings.checkin.days} canEdit={canEdit} onTick={(periodKey, state) => tickRoutine(item, periodKey, state)} />
          )}
          {!isRoutine && (
            <section className="drawer-section">
              <h3>Status</h3>
              <div className="button-row" role="group" aria-label="Status">
                {(Object.keys(statusLabels) as Item["status"][])
                  .filter((status) => status !== "dropped" || item.status === "dropped" || me.can.approve)
                  .map((status) => {
                    const locked = isStatusLocked(status, item, me, canEdit);
                    return (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={item.status === status}
                        disabled={locked || changingStage}
                        title={locked ? (canEdit ? approverHint : "View only") : undefined}
                        onClick={() => status !== item.status && changeStatus(item, status)}
                      >
                        {statusLabels[status]}
                      </button>
                    );
                  })}
              </div>
              {!me.can.approve && canEdit && item.status !== "done" && item.status !== "dropped" && item.status !== "review" && (
                <p className="muted status-hint">When it is ready, use Submit for review at the bottom. Priyanka or Amit approves and closes it.</p>
              )}
              {progress && item.status !== "done" && <p className="muted status-hint">{progress}</p>}
            </section>
          )}
          {!isRoutine && (item.status === "waiting" || item.blocked) && (
            <BlockerSection
              key={resetCount}
              item={item}
              members={members}
              myMemberId={me.memberId!}
              escalationDays={settings.reminders.escDays}
              canEdit={canEdit}
              onSave={save}
            />
          )}
          <CheckinSection
            key={item.id}
            item={item}
            members={members}
            myMemberId={me.memberId!}
            checkinSettings={settings.checkin}
            canEdit={canEdit}
            onPost={postCheckin}
            showToast={showToast}
          />
          <section className="drawer-section">
            <div className="field-grid quick">
              <label className="field">
                Owner
                <select
                  key={resetCount}
                  defaultValue={item.owner ?? ""}
                  disabled={!canEdit || !me.can.reassign}
                  title={me.can.reassign ? undefined : "Priyanka or Amit assigns work"}
                  onChange={(event) => save({ owner: event.target.value === "" ? null : Number(event.target.value) })}
                >
                  <option value="">No owner</option>
                  {memberOptions(members, item.owner)}
                </select>
              </label>
              <label className="field">
                Priority
                <select key={resetCount} defaultValue={item.priority} disabled={!canEdit} onChange={(event) => save({ priority: event.target.value as Item["priority"] })}>
                  {Object.entries(priorityLabels).map(([priority, label]) => (
                    <option key={priority} value={priority}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              {!isRoutine && (
                <label className="field">
                  Start
                  <input key={resetCount} type="date" defaultValue={item.start ?? ""} readOnly={!canEdit} onBlur={(event) => event.target.value !== (item.start ?? "") && save({ start: readCode(event.target.value) })} />
                </label>
              )}
              {isRoutine ? (
                <label className="field">
                  Cadence
                  <select key={resetCount} defaultValue={item.cadence ?? ""} disabled={!canEdit} onChange={(event) => save({ cadence: readCode(event.target.value) as Item["cadence"] })}>
                    {Object.entries(cadenceLabels).map(([cadence, label]) => (
                      <option key={cadence} value={cadence}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <div className="field">
                  <label className="field">
                    Due
                    <input
                      key={`${resetCount}-${dateFieldCount}-${item.due}`}
                      type="date"
                      defaultValue={item.due ?? ""}
                      readOnly={!canEdit}
                      onBlur={(event) => changeDate("due", event.target.value)}
                    />
                  </label>
                  {canEdit && (
                    <span className="quick-dates" role="group" aria-label="Quick due dates">
                      {quickDueChoices.map(({ choice, label }) => (
                        <button key={choice} type="button" onClick={() => changeDate("due", findQuickDay(choice))}>
                          {label}
                        </button>
                      ))}
                    </span>
                  )}
                </div>
              )}
              <label className="field">
                Work type
                <select key={`${resetCount}-${item.type}`} defaultValue={item.type ?? ""} disabled={!canEdit} onChange={(event) => save({ type: readCode(event.target.value) })}>
                  <option value="">No work type</option>
                  {listOptions(settings.workTypes, item.type)}
                </select>
              </label>
              <label className="field">
                Brand
                <select key={resetCount} defaultValue={item.brand ?? ""} disabled={!canEdit} onChange={(event) => save({ brand: readCode(event.target.value) })}>
                  <option value="">No brand</option>
                  {listOptions(settings.brands, item.brand)}
                </select>
              </label>
              {/* Copies legacy goalSel (line 3756): no choice clears the goal once one is set. */}
              <label className="field">
                <span>
                  Goal {item.goalId === null && <span className="hint required">required</span>}
                </span>
                <select
                  key={resetCount}
                  aria-label="Goal"
                  defaultValue={item.goalId ?? ""}
                  disabled={!canEdit}
                  onChange={(event) => event.target.value !== "" && save({ goalId: readGoalId(event.target.value)! })}
                >
                  {item.goalId === null && <option value="">Not linked yet (required)</option>}
                  {goalOptions(goals, item.goalId)}
                </select>
              </label>
              {isRoutine && (
                <label className="field">
                  When
                  <input
                    key={resetCount}
                    type="text"
                    defaultValue={item.when ?? ""}
                    placeholder="e.g. Every Monday, by 11 AM"
                    readOnly={!canEdit}
                    onBlur={(event) => readCode(event.target.value) !== item.when && save({ when: readCode(event.target.value) })}
                  />
                </label>
              )}
              <label className="field">
                Estimate (hours)
                <input
                  key={resetCount}
                  type="number"
                  min="0"
                  step="0.5"
                  defaultValue={item.estHours ?? ""}
                  readOnly={!canEdit}
                  onBlur={saveEstimate}
                />
              </label>
              {isRoutine && (
                <label className="field">
                  Active
                  <select key={resetCount} defaultValue={item.active ? "1" : "0"} disabled={!canEdit} onChange={(event) => save({ active: event.target.value === "1" })}>
                    <option value="1">Active</option>
                    <option value="0">Paused</option>
                  </select>
                </label>
              )}
            </div>
          </section>
          <section className="drawer-section">
            <RichTextField
              key={resetCount}
              label="Details"
              value={item.desc}
              placeholder="What needs to happen, links, specs. Type @ to mention someone."
              members={members}
              myMemberId={me.memberId!}
              readOnly={!canEdit}
              onSave={(desc) => save({ desc })}
            />
          </section>
          <SubtasksSection
            item={item}
            members={members}
            canEdit={canEdit}
            resetCount={resetCount}
            onAdd={(text) => saveChild(() => addSubtasks(userId, itemId, [text]))}
            onUpdate={(subtaskId, changes) => saveChild(() => updateSubtask(userId, itemId, subtaskId, changes))}
            onRemove={removeSubtask}
            onReorder={(ids) => saveChild(() => reorderSubtasks(userId, itemId, ids))}
          />
          <section className="drawer-section">
            <h3>
              Output {!item.actType && <span className="tag bad">Activity type required</span>}
            </h3>
            <div className="field-grid">
              <label className="field">
                Activity type
                <select
                  key={resetCount}
                  defaultValue={item.actType ?? ""}
                  disabled={!canEdit || (outputLocked && item.actType !== null)}
                  onChange={(event) => event.target.value !== "" && save({ actType: event.target.value })}
                >
                  {!item.actType && <option value="">Choose (required)</option>}
                  {activityTypeOptions(settings.activityTypes, item.actType)}
                </select>
              </label>
              <label className="field">
                <span>
                  Quantity <span className="hint">{isRoutine ? "per tick" : "batch count"}</span>
                </span>
                <input
                  key={resetCount}
                  type="number"
                  min="1"
                  step="1"
                  placeholder="1"
                  defaultValue={item.qty}
                  readOnly={!canEdit || outputLocked}
                  onBlur={saveQuantity}
                />
              </label>
              <p className="muted output-note">
                {isRoutine ? "Each time this routine is ticked done it counts as " : "Counts as "}
                {item.qty} {item.qty === 1 ? "activity" : "activities"} on the Output dashboard{isRoutine ? "." : " once approved."}
              </p>
            </div>
          </section>
          {!isRoutine && (
            <section className="drawer-section">
              <RichTextField
                key={resetCount}
                label="Deliverables"
                value={item.deliverables}
                placeholder="One per line: what will be handed over (e.g. 3 reels, landing page live, sell sheet PDF)."
                members={members}
                myMemberId={me.memberId!}
                readOnly={!canEdit}
                onSave={(deliverables) => save({ deliverables })}
              />
            </section>
          )}
          <section className="drawer-section">
            <div className="field">
              Helpers
              <div className="chips">
                {item.helpers.map((helperId) => (
                  <span key={helperId} className="chip">
                    {findName(helperId, "someone")}
                    {canEdit && (
                      <button type="button" className="link-button" aria-label={`Remove helper ${findName(helperId, "someone")}`} onClick={() => save({ helpers: item.helpers.filter((each) => each !== helperId) })}>
                        ×
                      </button>
                    )}
                  </span>
                ))}
                {canEdit && (
                  <select aria-label="Add helper" value="" onChange={(event) => save({ helpers: [...item.helpers, Number(event.target.value)] })}>
                    <option value="">+ Add</option>
                    {memberOptions(helperChoices, null)}
                  </select>
                )}
              </div>
            </div>
          </section>
          <DateRequestSection
            item={item}
            members={members}
            canDecide={me.can.dates}
            deciding={decidingDate}
            onApprove={() => approveNewDate(item.dueReq!.field)}
            onDecline={() => setDateModal({ kind: "decline" })}
          />
          <DueChangesSection item={item} members={members} />
          {!isRoutine && <WaitingOnSection item={item} userId={userId} members={members} canEdit={canEdit} onSave={save} onOpenItem={onOpenItem} />}
          <ContentSection
            key={`${resetCount}-${dateFieldCount}`}
            item={item}
            settings={settings}
            canEdit={canEdit}
            onSave={save}
            changingStage={changingStage}
            onChangeStage={(stage) => changeContentStage(item, stage)}
            onChangePublishDate={(day) => changeDate("publishDate", day)}
          />
          {item.requestId !== null && <ItemRequestLine key={item.requestId} userId={userId} requestId={item.requestId} />}
          {item.kind === "project" && (
            <MilestonesSection
              key={`${resetCount}-${dateFieldCount}`}
              item={item}
              templates={settings.templates}
              canEdit={canEdit}
              onAdd={(body) => saveChild(() => addMilestones(userId, itemId, body))}
              onUpdate={(milestoneId, changes) => saveChild(() => updateMilestone(userId, itemId, milestoneId, changes))}
              onChangeDate={changeMilestoneDate}
              onRemove={removeMilestone}
            />
          )}
          <FilesSection
            attachments={item.attachments}
            userId={userId}
            canEdit={canEdit}
            onAddLink={(link) => saveChild(() => addLink(userId, itemId, link))}
            onUpload={uploadItemFile}
            onRemove={removeAttachment}
            showToast={showToast}
          />
          {!isRoutine && (
            <ReviewSection
              item={item}
              me={me}
              members={members}
              canEdit={canEdit}
              onSubmit={(ask) => runAction(() => submitItemForReview(userId, itemId, ask), "Sent for review")}
              onApprove={(note) => runAction(() => approveItem(userId, itemId, note), "Approved and closed")}
              onSendBack={(note) => runAction(() => sendItemBack(userId, itemId, note), `Sent back to ${findName(item.owner, "no one")}`)}
              showToast={showToast}
            />
          )}
          <DiscussionSection
            userId={userId}
            me={me}
            members={members}
            recordRef={{ type: "items", id: itemId }}
            onCommentsChanged={reloadAfterComment}
            showToast={showToast}
          />
          <details className="history">
            <summary>History ({item.history.length})</summary>
            <ul>
              {item.history.map((entry) => (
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
