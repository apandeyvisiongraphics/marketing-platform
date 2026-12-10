// The one place the web app talks to the server.
import type {
  ApiError,
  Attachment,
  Checkin,
  CheckinCreate,
  CheckinResult,
  CheckinSettingsUpdate,
  Comment,
  CommentCreate,
  DataExport,
  DateChange,
  DateChangeResult,
  DemoTrashAllResult,
  ExportCsvCollectionSchema,
  Goal,
  GoalCreate,
  GoalUpdate,
  HistoryFeedEntry,
  HistoryQuery,
  HomeDashboard,
  Item,
  ItemBulkResult,
  ItemBulkUpdate,
  ItemCreate,
  ItemDetail,
  ItemUpdate,
  JobName,
  JobScheduleUpdate,
  Kpi,
  KpiCreate,
  KpiUpdate,
  KpiValue,
  Month,
  LegacyLookup,
  LinkCreate,
  ListName,
  ListValue,
  ListValueUpdate,
  MatrixRole,
  Me,
  Member,
  MemberCreate,
  MemberUpdate,
  Milestone,
  MilestoneCreate,
  MilestoneUpdate,
  Notification,
  NotificationReadAllResult,
  OkResult,
  Output,
  OutputQuery,
  Permission,
  Prefs,
  QuarterSetting,
  QuarterUpdate,
  RemindersUpdate,
  Report,
  ReportPeriod,
  Request as PipelineRequest,
  RequestConvert,
  RequestConvertResult,
  RequestCreate,
  RequestDetail,
  RequestUpdate,
  RoutineLogEntry,
  SameAsYesterdayResult,
  Settings,
  Subtask,
  SubtaskUpdate,
  Template,
  TemplateUpdate,
  TrashEntry,
  Update,
  UpdateCreate,
  User,
} from "@platform/shared";

// Builds the header that tells the server which dev user is making the request.
function devUserHeaders(userId: number): Record<string, string> {
  return { "x-dev-user-id": String(userId) };
}

// Reads the server's answer, or throws its `error` text so the screen can show it.
async function readResponse<Body>(response: Response): Promise<Body> {
  if (!response.ok) {
    const body: ApiError = await response.json();
    throw new Error(body.error);
  }
  return response.json();
}

// Gets the list of test users for the dev login screen.
export async function fetchDevUsers(): Promise<User[]> {
  const response = await fetch("/api/dev/users");
  return response.json();
}

// Asks the server who the given dev user is. Fails if the server refuses the login.
export async function fetchMe(userId: number): Promise<Me> {
  const response = await fetch("/api/me", { headers: devUserHeaders(userId) });
  if (!response.ok) throw new Error("Not signed in");
  return response.json();
}

// Gets every team member, including those removed from the team, for the Team page.
export async function fetchAllMembers(userId: number): Promise<Member[]> {
  const response = await fetch("/api/members?all=true", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Adds a team member (admin only, legacy madd): role Member, the next palette colour, last in the order.
export async function createMember(userId: number, member: MemberCreate): Promise<Member> {
  const response = await fetch("/api/members", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(member),
  });
  return readResponse(response);
}

// Changes a team member's names, email, role, colour, manager flag, order or active flag (admin only)
// and returns the saved member.
export async function updateMember(userId: number, memberId: number, update: MemberUpdate): Promise<Member> {
  const response = await fetch(`/api/members/${memberId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(update),
  });
  return readResponse(response);
}

// Gets the signed-in person's saved preferences (views, sort orders, top-bar brand).
export async function fetchPrefs(userId: number): Promise<Prefs> {
  const response = await fetch("/api/me/prefs", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Saves the signed-in person's whole preferences object, replacing the saved one.
export async function savePrefs(userId: number, prefs: Prefs["prefs"]): Promise<Prefs> {
  const response = await fetch("/api/me/prefs", {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ prefs }),
  });
  return readResponse(response);
}

// Gets the settings lists (work types, brands, activity types, content types…) for the item screens.
export async function fetchSettings(userId: number): Promise<Settings> {
  const response = await fetch("/api/settings", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Creates or changes one value of a settings list (F44); the code never changes. Admin, or Operations for activity types.
export async function saveListValue(userId: number, list: ListName, code: string, changes: ListValueUpdate): Promise<ListValue> {
  const response = await fetch(`/api/settings/lists/${list}/${encodeURIComponent(code)}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Creates or changes a project template with all its milestones (F44). Admin only.
export async function saveTemplate(userId: number, code: string, changes: TemplateUpdate): Promise<Template> {
  const response = await fetch(`/api/settings/templates/${encodeURIComponent(code)}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Changes the check-in due time (India) and weekdays (F44). Admin only.
export async function saveCheckinSettings(userId: number, changes: CheckinSettingsUpdate): Promise<Settings["checkin"]> {
  const response = await fetch("/api/settings/checkin", {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Changes the reminder settings; only escDays until Wave 2 (F44, Q46). Admin only.
export async function saveReminders(userId: number, changes: RemindersUpdate): Promise<Settings["reminders"]> {
  const response = await fetch("/api/settings/reminders", {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Changes when one server job runs, in India time (Q16). Admin only.
export async function saveJobSchedule(userId: number, job: JobName, changes: JobScheduleUpdate): Promise<Settings["jobs"]> {
  const response = await fetch(`/api/settings/jobs/${job}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Ticks or unticks one cell of the permission matrix for Operations or Member (admin only) and returns the whole matrix.
export async function savePermission(userId: number, permission: Permission, role: MatrixRole, allowed: boolean): Promise<Settings["perms"]> {
  const response = await fetch(`/api/settings/perms/${permission}/${role}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ allowed }),
  });
  return readResponse(response);
}

// Gets every team member, removed ones too, so old work still shows its owner's name.
export async function fetchMembers(userId: number): Promise<Member[]> {
  const response = await fetch("/api/members?all=true", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets the work items that are not archived, for the Work plan and Projects lists.
export async function fetchItems(userId: number): Promise<Item[]> {
  const response = await fetch("/api/items?archived=false", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets every work item, archived ones too, so the drawer's "Waiting on" can name archived items it waits on (F27).
export async function fetchAllItems(userId: number): Promise<Item[]> {
  const response = await fetch("/api/items", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets one item with its history, for the drawer.
export async function fetchItem(userId: number, itemId: number): Promise<ItemDetail> {
  const response = await fetch(`/api/items/${itemId}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Creates a routine, one-off task or project (F2) and returns it with its history.
export async function createItem(userId: number, item: ItemCreate): Promise<ItemDetail> {
  const response = await fetch("/api/items", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(item),
  });
  return readResponse(response);
}

// Saves only the given fields of an item (F3, F4) and returns the item as the server saved it.
export async function updateItem(userId: number, itemId: number, changes: ItemUpdate): Promise<ItemDetail> {
  const response = await fetch(`/api/items/${itemId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Applies the same changes to many items in one server transaction (F30), all or nothing, and returns the ids it changed.
export async function bulkUpdateItems(userId: number, bulkUpdate: ItemBulkUpdate): Promise<ItemBulkResult> {
  const response = await fetch("/api/items/bulk", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(bulkUpdate),
  });
  return readResponse(response);
}

// Sets a routine's state for one period (F8) and returns the saved log entry.
export async function saveRoutineLog(userId: number, itemId: number, periodKey: string, state: RoutineLogEntry["s"]): Promise<RoutineLogEntry> {
  const response = await fetch(`/api/items/${itemId}/log/${encodeURIComponent(periodKey)}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ s: state }),
  });
  return readResponse(response);
}

// Duplicates an item (F28) and returns the copy, a fresh to-do, with its history.
export async function duplicateItem(userId: number, itemId: number): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "duplicate", {});
}

// Moves an item to the trash for 30 days (F28). The server needs the `delete` permission.
export async function deleteItem(userId: number, itemId: number): Promise<OkResult> {
  const response = await fetch(`/api/items/${itemId}`, { method: "DELETE", headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Takes a deleted item, goal or request back out of the trash (F28, the Undo of Delete F48, the trash list F46).
// The server checks the permission that deletes that type: `delete`, `goals` or `pipeline`.
export async function restoreTrashedRecord(userId: number, type: TrashEntry["type"], id: number): Promise<OkResult> {
  const response = await fetch(`/api/trash/${type}/${id}/restore`, {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return readResponse(response);
}

// Lists what was deleted in the last 30 days, newest first (F46), for the trash panel of Settings → Data & backups.
export async function fetchTrash(userId: number): Promise<TrashEntry[]> {
  const response = await fetch("/api/trash", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Moves every DEMO item, goal and request to the trash (F46, admin only) and returns how many moved.
export async function moveDemoRecordsToTrash(userId: number): Promise<DemoTrashAllResult> {
  const response = await fetch("/api/demo/trash-all", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return readResponse(response);
}

// Reads the whole data export (F46) to count each collection and list the DEMO records on Settings → Data & backups.
export async function fetchDataExport(userId: number): Promise<DataExport> {
  const response = await fetch("/api/export.json", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Downloads "Download everything (JSON)" (F46). Like files, it is fetched so the dev login header goes with it.
export async function downloadDataExport(userId: number): Promise<{ content: Blob; fileName: string | null }> {
  return downloadFile(userId, "/api/export.json");
}

// Downloads the CSV of items, goals, requests or check-ins (F46), fetched so the dev login header goes with it.
export async function downloadCsvExport(
  userId: number,
  collection: (typeof ExportCsvCollectionSchema)["options"][number],
): Promise<{ content: Blob; fileName: string | null }> {
  return downloadFile(userId, `/api/export/${collection}.csv`);
}

// Sends a JSON body to an item action route (duplicate, review and date changes) and reads the answer.
async function postItemAction<Body>(userId: number, itemId: number, action: string, body: object): Promise<Body> {
  const response = await fetch(`/api/items/${itemId}/${action}`, {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return readResponse(response);
}

// Submits an item for review (F5) with what the reviewer should check, which may be empty.
export async function submitItemForReview(userId: number, itemId: number, ask: string): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "submit-review", { ask });
}

// Approves and closes an item waiting for review (F5), with an optional note for the owner.
export async function approveItem(userId: number, itemId: number, note: string): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "approve", { note });
}

// Sends an item waiting for review back to its owner (F5). The note is required; the server refuses an empty one.
export async function sendItemBack(userId: number, itemId: number, note: string): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "send-back", { note });
}

// Moves a set due or publish date with a reason (F19). The answer says whether it moved now
// (the `dates` permission) or was stored as a request for an approver.
export async function changeItemDate(userId: number, itemId: number, change: DateChange): Promise<DateChangeResult> {
  return postItemAction(userId, itemId, "date-change", change);
}

// Approves an item's pending date change request (F19).
export async function approveDateRequest(userId: number, itemId: number): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "date-request/approve", {});
}

// Declines an item's pending date change request (F19), with an optional note for the person who asked.
export async function declineDateRequest(userId: number, itemId: number, note: string): Promise<ItemDetail> {
  return postItemAction(userId, itemId, "date-request/decline", { note });
}

// Sends a JSON body to a sub-task, milestone or link route of an item and reads the answer.
async function sendItemChildChange<Body>(userId: number, itemId: number, method: "POST" | "PATCH" | "PUT", path: string, body: object): Promise<Body> {
  const response = await fetch(`/api/items/${itemId}/${path}`, {
    method,
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return readResponse(response);
}

// Adds sub-tasks at the end of an item's list (F12) and returns the new ones.
export async function addSubtasks(userId: number, itemId: number, texts: string[]): Promise<Subtask[]> {
  return sendItemChildChange(userId, itemId, "POST", "subtasks", { texts });
}

// Saves only the given fields of one sub-task (F12); deleted true removes it and false restores it.
export async function updateSubtask(userId: number, itemId: number, subtaskId: number, changes: SubtaskUpdate): Promise<Subtask> {
  return sendItemChildChange(userId, itemId, "PATCH", `subtasks/${subtaskId}`, changes);
}

// Saves a new order of an item's sub-tasks (F12). The ids must list every sub-task that is not removed.
export async function reorderSubtasks(userId: number, itemId: number, ids: number[]): Promise<Subtask[]> {
  return sendItemChildChange(userId, itemId, "PUT", "subtasks/order", { ids });
}

// Adds milestones to a project (F11): one named milestone, a template's milestones, or dates for the undated ones.
export async function addMilestones(userId: number, itemId: number, body: MilestoneCreate): Promise<Milestone[]> {
  return sendItemChildChange(userId, itemId, "POST", "milestones", body);
}

// Saves only the given fields of one milestone (F11); deleted true removes it and false restores it.
export async function updateMilestone(userId: number, itemId: number, milestoneId: number, changes: MilestoneUpdate): Promise<Milestone> {
  return sendItemChildChange(userId, itemId, "PATCH", `milestones/${milestoneId}`, changes);
}

// Adds a link with an optional label to an item (F25) and returns it.
export async function addLink(userId: number, itemId: number, link: LinkCreate): Promise<Attachment> {
  return sendItemChildChange(userId, itemId, "POST", "links", link);
}

// Uploads one file to an item (F25) and returns it.
export async function uploadFile(userId: number, itemId: number, file: File): Promise<Attachment> {
  return uploadFileTo(userId, `/api/items/${itemId}/files`, file);
}

// Adds a link with an optional label to a pipeline request (F25) and returns it.
export async function addRequestLink(userId: number, requestId: number, link: LinkCreate): Promise<Attachment> {
  const response = await fetch(`/api/requests/${requestId}/links`, {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(link),
  });
  return readResponse(response);
}

// Uploads one file to a pipeline request (F25) and returns it.
export async function uploadRequestFile(userId: number, requestId: number, file: File): Promise<Attachment> {
  return uploadFileTo(userId, `/api/requests/${requestId}/files`, file);
}

// Posts one file as multipart form data in the field `file` and reads the answer. The browser sets the content type
// with its boundary.
async function uploadFileTo(userId: number, path: string, file: File): Promise<Attachment> {
  const form = new FormData();
  form.append("file", file);
  const response = await fetch(path, { method: "POST", headers: devUserHeaders(userId), body: form });
  return readResponse(response);
}

// Removes a link or file (deleted true) or restores it (deleted false) (F25) and returns it.
export async function updateAttachment(userId: number, attachmentId: number, deleted: boolean): Promise<Attachment> {
  const response = await fetch(`/api/attachments/${attachmentId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ deleted }),
  });
  return readResponse(response);
}

// Downloads an uploaded file from its url (/api/files/<id>, F25). It is fetched rather than linked, because the dev
// login travels in a request header that a plain link cannot send.
// It returns the content and the file name the server gave in Content-Disposition, or null when it gave none.
export async function downloadFile(userId: number, fileUrl: string): Promise<{ content: Blob; fileName: string | null }> {
  const response = await fetch(fileUrl, { headers: devUserHeaders(userId) });
  if (!response.ok) await readResponse(response);
  return { content: await response.blob(), fileName: readFileName(response.headers.get("content-disposition")) };
}

// Saves a downloaded file through a temporary link, under the name the server gave or else the fallback name.
// A failed download is passed on to the caller, which shows why.
export async function saveDownloadedFile(download: Promise<{ content: Blob; fileName: string | null }>, fallbackName: string): Promise<void> {
  const { content, fileName } = await download;
  const objectUrl = URL.createObjectURL(content);
  const saveLink = document.createElement("a");
  saveLink.href = objectUrl;
  saveLink.download = fileName ?? fallbackName;
  saveLink.click();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

// Reads the file name from a Content-Disposition header: the UTF-8 percent-encoded filename* first, else the plain filename.
function readFileName(disposition: string | null): string | null {
  if (!disposition) return null;
  const encodedName = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(disposition)?.[1];
  if (encodedName) return decodeURIComponent(encodedName.trim());
  return /filename\s*=\s*"?([^";]+)"?/i.exec(disposition)?.[1] ?? null;
}

// Downloads a member's weekly sheet for the current week (F24), a printable HTML page built on the server.
// Like files, it is fetched so the dev login header goes with it.
export async function downloadWeeklySheet(userId: number, memberId: number): Promise<{ content: Blob; fileName: string | null }> {
  return downloadFile(userId, `/api/members/${memberId}/weekly-sheet.html`);
}

// Posts today's check-in (India day, set by the server) of the given items (F6) and returns those items after it.
export async function createCheckins(userId: number, checkin: CheckinCreate): Promise<CheckinResult> {
  const response = await fetch("/api/checkins", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(checkin),
  });
  return readResponse(response);
}

// Gets every member's check-ins from one India day to another, both included (at most 62 days apart).
export async function fetchCheckins(userId: number, from: string, to: string): Promise<Checkin[]> {
  const response = await fetch(`/api/checkins?from=${from}&to=${to}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets the Output dashboard counts of a period of India days, both included, by person or by brand (F31).
export async function fetchOutput(userId: number, query: OutputQuery): Promise<Output> {
  const response = await fetch(`/api/output?from=${query.from}&to=${query.to}&by=${query.by}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets the report of a week, month or year (F36), built on the server. With a date the server reports the period that
// day is in; without one it picks the default period (slice 9 brief, decision 13).
export async function fetchReport(userId: number, period: ReportPeriod, date: string | null): Promise<Report> {
  const response = await fetch(`/api/reports/${period}${date ? `?date=${date}` : ""}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Downloads the Excel or PDF file of a report (F36), fetched so the dev login header goes with it.
export async function downloadReportFile(
  userId: number,
  period: ReportPeriod,
  date: string | null,
  fileType: "xlsx" | "pdf",
): Promise<{ content: Blob; fileName: string | null }> {
  return downloadFile(userId, `/api/reports/${period}.${fileType}${date ? `?date=${date}` : ""}`);
}

// Copies the previous work day's light and note to each of my items not checked in today ("Same as yesterday").
export async function copyYesterdayCheckins(userId: number): Promise<SameAsYesterdayResult> {
  const response = await fetch("/api/checkins/same-as-yesterday", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: "{}",
  });
  return readResponse(response);
}

// Gets the history lines of one record type written since a moment, newest first, each with the record it belongs to.
// The server answers with the items' history when no type is given.
export async function fetchHistorySince(userId: number, since: Date, type?: HistoryQuery["type"]): Promise<HistoryFeedEntry[]> {
  const typeQuery = type ? `&type=${type}` : "";
  const response = await fetch(`/api/history?since=${encodeURIComponent(since.toISOString())}${typeQuery}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets every comment on one item, goal or request, newest first (F17), for the drawer's Discussion section.
export async function fetchComments(userId: number, ref: CommentCreate["ref"]): Promise<Comment[]> {
  const response = await fetch(`/api/comments?type=${ref.type}&id=${ref.id}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Posts a comment on an item, goal or request (F17) and returns it. The server notifies the people it names.
export async function createComment(userId: number, comment: CommentCreate): Promise<Comment> {
  const response = await fetch("/api/comments", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(comment),
  });
  return readResponse(response);
}

// Deletes a comment for good (F17). The server allows only its author or an admin.
export async function deleteComment(userId: number, commentId: number): Promise<OkResult> {
  const response = await fetch(`/api/comments/${commentId}`, { method: "DELETE", headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets my notifications, newest first (F18), for the Inbox and its menu badge.
export async function fetchNotifications(userId: number): Promise<Notification[]> {
  const response = await fetch("/api/notifications", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Marks one of my notifications read (F18) and returns it.
export async function markNotificationRead(userId: number, notificationId: number): Promise<Notification> {
  const response = await fetch(`/api/notifications/${notificationId}/read`, {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return readResponse(response);
}

// Marks all my unread notifications read (F18) and says how many. The server also deletes my read ones older than 30 days.
export async function markAllNotificationsRead(userId: number): Promise<NotificationReadAllResult> {
  const response = await fetch("/api/notifications/read-all", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({}),
  });
  return readResponse(response);
}

// Gets every key update, pinned first, then newest first (F23), for the Home panel.
export async function fetchUpdates(userId: number): Promise<Update[]> {
  const response = await fetch("/api/updates", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Posts a key update (F23) and returns it. Only an admin may pin it; the server notifies the people it names.
export async function createUpdate(userId: number, update: UpdateCreate): Promise<Update> {
  const response = await fetch("/api/updates", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(update),
  });
  return readResponse(response);
}

// Pins or unpins a key update (F23). The server allows only an admin.
export async function pinUpdate(userId: number, updateId: number, pinned: boolean): Promise<Update> {
  const response = await fetch(`/api/updates/${updateId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ pinned }),
  });
  return readResponse(response);
}

// Deletes a key update for good (F23). The server allows only its author or an admin.
export async function deleteUpdate(userId: number, updateId: number): Promise<OkResult> {
  const response = await fetch(`/api/updates/${updateId}`, { method: "DELETE", headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Finds the new id of an item, goal or request from its old artifact id (`it-…`, `g-…`, `rq-…`), so old links keep working (F49).
export async function findIdByLegacyId(userId: number, type: LegacyLookup["type"], legacyId: string): Promise<number> {
  const response = await fetch(`/api/legacy/${type}/${encodeURIComponent(legacyId)}`, { headers: devUserHeaders(userId) });
  const found: LegacyLookup = await readResponse(response);
  return found.id;
}

// Gets every pipeline request that is not deleted (F13), for the Pipeline page and its menu badge.
export async function fetchRequests(userId: number): Promise<PipelineRequest[]> {
  const response = await fetch("/api/requests", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets one pipeline request with its history, for the request drawer.
export async function fetchRequest(userId: number, requestId: number): Promise<RequestDetail> {
  const response = await fetch(`/api/requests/${requestId}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Adds a pipeline request (F13) and returns it as the server saved it, with its number.
export async function createRequest(userId: number, request: RequestCreate): Promise<PipelineRequest> {
  const response = await fetch("/api/requests", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(request),
  });
  return readResponse(response);
}

// Saves only the given fields of a pipeline request (F13) and returns the request as the server saved it.
export async function updateRequest(userId: number, requestId: number, changes: RequestUpdate): Promise<PipelineRequest> {
  const response = await fetch(`/api/requests/${requestId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Converts a pipeline request into a project or one-off task linked back to it (F14) and returns both.
export async function convertRequest(userId: number, requestId: number, conversion: RequestConvert): Promise<RequestConvertResult> {
  const response = await fetch(`/api/requests/${requestId}/convert`, {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(conversion),
  });
  return readResponse(response);
}

// Moves a pipeline request to the trash for 30 days. The server needs the `pipeline` permission.
export async function deleteRequest(userId: number, requestId: number): Promise<OkResult> {
  const response = await fetch(`/api/requests/${requestId}`, { method: "DELETE", headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets every goal that is not deleted (F15), for the Goals board.
export async function fetchGoals(userId: number): Promise<Goal[]> {
  const response = await fetch("/api/goals", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Adds a goal from the "New goal" modal (F15) and returns it as the server saved it. The server needs `goals`.
export async function createGoal(userId: number, goal: GoalCreate): Promise<Goal> {
  const response = await fetch("/api/goals", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(goal),
  });
  return readResponse(response);
}

// Saves only the given fields of a goal (F15) and returns the goal as the server saved it. The server needs `goals`.
export async function updateGoal(userId: number, goalId: number, changes: GoalUpdate): Promise<Goal> {
  const response = await fetch(`/api/goals/${goalId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Moves a goal to the trash for 30 days (F16); its linked work keeps the link. The server needs `goals`.
export async function deleteGoal(userId: number, goalId: number): Promise<OkResult> {
  const response = await fetch(`/api/goals/${goalId}`, { method: "DELETE", headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Gets every KPI that is not deleted, archived ones too, in their saved order (F34).
export async function fetchKpis(userId: number): Promise<Kpi[]> {
  const response = await fetch("/api/kpis", { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Adds a KPI from the "New KPI" form (F34) and returns it as the server saved it. Admin only.
export async function createKpi(userId: number, kpi: KpiCreate): Promise<Kpi> {
  const response = await fetch("/api/kpis", {
    method: "POST",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(kpi),
  });
  return readResponse(response);
}

// Saves only the given fields of a KPI from the "Edit KPI" form (F34) and returns the saved KPI. Admin only.
export async function updateKpi(userId: number, kpiId: number, changes: KpiUpdate): Promise<Kpi> {
  const response = await fetch(`/api/kpis/${kpiId}`, {
    method: "PATCH",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Gets the KPI values from one month to another, both included: typed values and the automatic KPIs' values (F34).
export async function fetchKpiValues(userId: number, from: Month, to: Month): Promise<KpiValue[]> {
  const response = await fetch(`/api/kpi-values?from=${from}&to=${to}`, { headers: devUserHeaders(userId) });
  return readResponse(response);
}

// Saves one month's value of a KPI, or clears it with null (F34). The server needs `numbers`.
export async function saveKpiValue(userId: number, kpiId: number, month: Month, value: number | null): Promise<KpiValue> {
  const response = await fetch(`/api/kpi-values/${kpiId}/${month}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify({ v: value }),
  });
  return readResponse(response);
}

// Creates or changes one goal quarter column: hidden, archived or its order (F15). Admin or `goals`.
export async function saveQuarter(userId: number, quarterId: string, changes: QuarterUpdate): Promise<QuarterSetting> {
  const response = await fetch(`/api/settings/quarters/${encodeURIComponent(quarterId)}`, {
    method: "PUT",
    headers: { ...devUserHeaders(userId), "content-type": "application/json" },
    body: JSON.stringify(changes),
  });
  return readResponse(response);
}

// Gets the Home dashboard (F22): the header stats, the items that need attention, the milestones in the next 14 days
// and the team workload, all computed by the server as of India today.
export async function fetchHomeDashboard(userId: number): Promise<HomeDashboard> {
  const response = await fetch("/api/dashboard/home", { headers: devUserHeaders(userId) });
  return readResponse(response);
}
