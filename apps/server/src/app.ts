import multipart, { type MultipartFile } from "@fastify/multipart";
import Fastify from "fastify";
import type { FastifyError, FastifyReply, FastifyRequest } from "fastify";
import {
  ApproveReviewSchema,
  AttachmentUpdateSchema,
  CheckinCreateSchema,
  CheckinListQuerySchema,
  CheckinSettingsUpdateSchema,
  CommentCreateSchema,
  CommentListQuerySchema,
  DateChangeSchema,
  DateRequestApproveSchema,
  DateRequestDeclineSchema,
  DemoTrashAllSchema,
  ExportCsvCollectionSchema,
  GoalCreateSchema,
  GoalUpdateSchema,
  HistoryQuerySchema,
  ItemBulkUpdateSchema,
  ItemCreateSchema,
  ItemDuplicateSchema,
  ItemListQuerySchema,
  ItemUpdateSchema,
  JobNameSchema,
  KpiCreateSchema,
  KpiUpdateSchema,
  KpiValueListQuerySchema,
  KpiValueUpdateSchema,
  JobScheduleUpdateSchema,
  LegacyLookupParamsSchema,
  LinkCreateSchema,
  ListNameSchema,
  ListOrderSchema,
  ListValueUpdateSchema,
  MatrixRoleSchema,
  MemberCreateSchema,
  MemberListQuerySchema,
  MemberUpdateSchema,
  MilestoneCreateSchema,
  MilestoneUpdateSchema,
  MonthSchema,
  NotificationListQuerySchema,
  NotificationReadSchema,
  OutputQuerySchema,
  PermissionCellUpdateSchema,
  PermissionSchema,
  PrefsSchema,
  QuarterSchema,
  QuarterUpdateSchema,
  RemindersUpdateSchema,
  ReportPeriodSchema,
  ReportQuerySchema,
  RequestConvertSchema,
  RequestCreateSchema,
  RequestUpdateSchema,
  RoutineLogUpdateSchema,
  SameAsYesterdaySchema,
  SendBackSchema,
  SettingsCodeSchema,
  SubmitReviewSchema,
  SubtaskCreateSchema,
  SubtaskOrderSchema,
  SubtaskUpdateSchema,
  TemplateUpdateSchema,
  TrashEntrySchema,
  TrashRestoreSchema,
  UpdateCreateSchema,
  UpdatePinSchema,
  WeeklySheetQuerySchema,
  type LegacyLookup,
  type ListName,
  type Me,
} from "@platform/shared";
import type { DbWithTransactions } from "./db";
import { requireAdmin, requirePermission, requireSignedIn, requireUser } from "./auth";
import { copyYesterdayCheckins, listCheckins, saveCheckins } from "./checkins";
import { addComment, deleteComment, listComments } from "./comments";
import { buildCsvExport } from "./csv-export";
import { buildHomeDashboard } from "./dashboard";
import { buildDataExport } from "./data-export";
import { trashAllDemoRecords } from "./demo-trash";
import type { FileStorage } from "./file-storage";
import { createGoal, deleteGoal, findGoalIdByLegacyId, goalRefusals, listGoals, updateGoal } from "./goals";
import {
  addFile,
  addLink,
  checkFileUploadAllowed,
  findDownloadableFile,
  updateAttachment,
  type AttachmentRecordType,
} from "./item-attachments";
import { bulkUpdateItems } from "./item-bulk";
import { approveDateRequest, changeItemDate, declineDateRequest } from "./item-dates";
import { readGoalHistoryFeed } from "./goal-history";
import { readItemHistoryFeed } from "./item-history";
import { deleteItem, duplicateItem } from "./item-menu";
import { addMilestones, updateMilestone } from "./item-milestones";
import { approveItem, sendItemBack, submitItemForReview } from "./item-review";
import { addSubtasks, reorderSubtasks, updateSubtask } from "./item-subtasks";
import {
  createItem,
  findItemDetail,
  findItemIdByLegacyId,
  listItems,
  refusals,
  updateItem,
  type Actor,
  type ItemRefusal,
} from "./items";
import { createKpi, kpiRefusals, listKpis, listKpiValues, saveKpiValue, updateKpi } from "./kpis";
import { resolveMe } from "./me";
import { createMember, listMembers, updateMember } from "./members";
import { listNotifications, markAllNotificationsRead, markNotificationRead } from "./notifications";
import { readOutput } from "./output";
import { readPrefs, savePrefs } from "./prefs";
import { buildReportPdf, buildReportWorkbook, findReportFileName } from "./report-files";
import { buildReport, findReportDays } from "./reports";
import { convertRequest } from "./request-convert";
import { readRequestHistoryFeed } from "./request-history";
import {
  createRequest,
  deleteRequest,
  findRequestDetail,
  findRequestIdByLegacyId,
  listRequests,
  requestRefusals,
  updateRequest,
} from "./requests";
import { setRoutineState } from "./routine-log";
import {
  mayChangeList,
  readSettings,
  reorderList,
  saveCheckinSettings,
  saveJobSchedule,
  saveListValue,
  savePermission,
  saveQuarter,
  saveReminders,
  saveTemplate,
} from "./settings";
import { addUpdate, deleteUpdate, listUpdates, pinUpdate } from "./team-updates";
import { listTrash, restoreFromTrash } from "./trash";
import { listUsers } from "./users";
import { buildWeeklySheet, indiaDay } from "./weekly-sheet";

// Builds the web server with all its routes. It does not start listening,
// so tests can call it directly and the real start-up lives in index.ts.
// Uploaded files are kept in the given storage (Q14).
export function buildApp(options: { db: DbWithTransactions; devAuth: boolean; storage: FileStorage }) {
  const app = Fastify({ logger: process.env.NODE_ENV !== "test" });
  app.register(multipart, {
    limits: { fileSize: maximumFileBytes, files: 1, fields: 0, parts: 1, fieldSize: 1024, fieldNameSize: 100 },
  });

  // Health check: answers "ok" so we know the server is up.
  app.get("/api/health", async () => ({ status: "ok" }));

  // Dev login screen data: only exists while dev login is switched on.
  if (options.devAuth) {
    app.get("/api/dev/users", async () => listUsers(options.db));
  }

  // Returns who is signed in, their team status and what they may do.
  // It answers unlinked and inactive accounts too, so the web app can tell them why.
  app.get(
    "/api/me",
    { preHandler: requireSignedIn(options.db, options.devAuth) },
    async (request) => resolveMe(options.db, request.user!),
  );

  // Returns the signed-in person's saved view preferences, or an empty object when there are none.
  app.get("/api/me/prefs", { preHandler: requireUser(options.db, options.devAuth) }, async (request) =>
    readPrefs(options.db, request.user!.id),
  );

  // Replaces the signed-in person's whole preferences object. The body may be at most 64 KB;
  // a bigger one answers 400 with a JSON error instead of Fastify's 413.
  app.put(
    "/api/me/prefs",
    {
      preHandler: requireUser(options.db, options.devAuth),
      bodyLimit: maximumPrefsBytes,
      errorHandler: answerTooLargePrefsBody,
    },
    async (request, reply) => {
      const body = PrefsSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return savePrefs(options.db, request.user!.id, body.data.prefs);
    },
  );

  // Returns every setting: lists, templates, quarters, check-in, reminders, permissions and job times.
  app.get(
    "/api/settings",
    { preHandler: requireUser(options.db, options.devAuth) },
    async () => readSettings(options.db),
  );

  // Creates or changes one goal quarter column (F15): hidden, archived or its order. Admin or `goals`; the refusal is
  // the artifact's goals toast. The id must be a quarter code such as 2026-Q1.
  app.put<{ Params: { id: string } }>(
    "/api/settings/quarters/:id",
    { preHandler: requirePermission(options.db, options.devAuth, "goals", goalRefusals.change.error) },
    async (request, reply) => {
      const id = QuarterSchema.safeParse(request.params.id);
      if (!id.success) {
        return reply.code(400).send({ error: "The quarter id must look like 2026-Q1." });
      }
      const changes = QuarterUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return saveQuarter(options.db, id.data, changes.data);
    },
  );

  // Puts the values of a settings list in a new order (F44). The body must name every code of the list once.
  // Admin, or Operations for the activity types. Registered as a fixed path, so "order" is never read as a code.
  app.put<{ Params: { list: string } }>(
    "/api/settings/lists/:list/order",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const list = readChangeableList(request.params.list, request.me!, reply);
      if (list === null) return reply;
      const body = ListOrderSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      const values = await reorderList(options.db, list, body.data.codes);
      if (values === null) {
        return reply.code(400).send({ error: "codes: Send every code of the list once." });
      }
      return values;
    },
  );

  // Creates or changes one value of a settings list (F44): name, colour, website, area or hidden. Codes never change.
  // Admin, or Operations for the activity types.
  app.put<{ Params: { list: string; code: string } }>(
    "/api/settings/lists/:list/:code",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const list = readChangeableList(request.params.list, request.me!, reply);
      if (list === null) return reply;
      const code = SettingsCodeSchema.safeParse(request.params.code);
      if (!code.success) {
        return reply.code(400).send({ error: describeInvalidInput(code.error.issues) });
      }
      const changes = ListValueUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return saveListValue(options.db, list, code.data, changes.data);
    },
  );

  // Creates or changes a project template (F44): name, default work type and all its milestones. Admin only.
  app.put<{ Params: { code: string } }>(
    "/api/settings/templates/:code",
    { preHandler: requireAdmin(options.db, options.devAuth, settingsRefusal) },
    async (request, reply) => {
      const code = SettingsCodeSchema.safeParse(request.params.code);
      if (!code.success) {
        return reply.code(400).send({ error: describeInvalidInput(code.error.issues) });
      }
      const changes = TemplateUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      const template = await saveTemplate(options.db, code.data, changes.data);
      if (template === null) {
        return reply.code(400).send({ error: "type: This code is not in the workTypes list." });
      }
      return template;
    },
  );

  // Admin only: changes the check-in due time (India) or weekdays (F44) and answers the check-in settings.
  app.patch(
    "/api/settings/checkin",
    { preHandler: requireAdmin(options.db, options.devAuth, settingsRefusal) },
    async (request, reply) => {
      const changes = CheckinSettingsUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return saveCheckinSettings(options.db, changes.data);
    },
  );

  // Admin only: changes after how many days a blocker escalates (F44) and answers the reminder settings.
  // The other reminder settings come with Wave 2 (Q46), so any other field is refused.
  app.patch(
    "/api/settings/reminders",
    { preHandler: requireAdmin(options.db, options.devAuth, settingsRefusal) },
    async (request, reply) => {
      const changes = RemindersUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return saveReminders(options.db, changes.data);
    },
  );

  // Admin only: changes when one server job runs (Q16), in India time, and answers every job's run time.
  // The running server uses the new time from the next minute.
  app.put<{ Params: { job: string } }>(
    "/api/settings/jobs/:job",
    { preHandler: requireAdmin(options.db, options.devAuth, settingsRefusal) },
    async (request, reply) => {
      const job = JobNameSchema.safeParse(request.params.job);
      if (!job.success) {
        return reply.code(404).send({ error: "No such job." });
      }
      const changes = JobScheduleUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return saveJobSchedule(options.db, job.data, changes.data);
    },
  );

  // Admin only: ticks or unticks one cell of the permission matrix (F21) for Operations or Member, and answers the
  // whole matrix. The admin column is fixed, so `:role` admin is not a cell. Everyone's next request uses the change.
  app.put<{ Params: { permission: string; role: string } }>(
    "/api/settings/perms/:permission/:role",
    { preHandler: requireAdmin(options.db, options.devAuth, "Only Amit can change permissions.") },
    async (request, reply) => {
      const permission = PermissionSchema.safeParse(request.params.permission);
      if (!permission.success) {
        return reply.code(404).send({ error: "No such permission." });
      }
      const role = MatrixRoleSchema.safeParse(request.params.role);
      if (!role.success) {
        return reply.code(404).send({ error: "No such role." });
      }
      const body = PermissionCellUpdateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return savePermission(options.db, permission.data, role.data, body.data.allowed);
    },
  );

  // Lists the team for any linked member. `?all=true` also lists members removed from the team.
  app.get("/api/members", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = MemberListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listMembers(options.db, query.data.all === "true");
  });

  // Sends a member's weekly sheet (F24) to any linked member (SPEC:510): a printable page built on the server with
  // every value escaped. It always downloads, as HTML with nosniff and a sandbox policy, and is never kept in a
  // shared cache. `?week=` is a Monday; without it the sheet shows this week, India time.
  app.get<{ Params: { id: string } }>(
    "/api/members/:id/weekly-sheet.html",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const memberId = readRecordId(request.params.id);
      if (memberId === null) {
        return reply.code(400).send({ error: "The member id must be a whole number." });
      }
      const query = WeeklySheetQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
      }
      const sheet = await buildWeeklySheet(options.db, memberId, query.data.week);
      if (!sheet) {
        return reply.code(404).send({ error: "Member not found." });
      }
      return reply
        .header("Content-Type", "text/html; charset=utf-8")
        .header("Content-Disposition", describeDownload(sheet.fileName))
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'")
        .header("Cache-Control", "private, no-store")
        .send(sheet.html);
    },
  );

  // Admin only: adds a member to the team (F21, legacy `madd`), with an optional email that links their login.
  // An email another member already has, in any capitals, is refused with 409.
  app.post(
    "/api/members",
    { preHandler: requireAdmin(options.db, options.devAuth, "Only Amit can change team members.") },
    async (request, reply) => {
      const body = MemberCreateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      try {
        return reply.code(201).send(await createMember(options.db, body.data, request.me!.memberId!));
      } catch (error) {
        if (isDuplicateEmailError(error)) {
          return reply.code(409).send({ error: "Another team member already has this email." });
        }
        throw error;
      }
    },
  );

  // Admin only: changes a member's first name, full name, role, colour, manager flag, order or email, or removes
  // them from the team or reactivates them. An admin may not remove themselves or change their own email, and no
  // change may leave the team without an active admin who has an email, so the team cannot lock itself out.
  app.patch<{ Params: { id: string } }>(
    "/api/members/:id",
    { preHandler: requireAdmin(options.db, options.devAuth, "Only Amit can change team members.") },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The member id must be a whole number." });
      }
      const changes = MemberUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      const me = request.me!;
      if (changes.data.active === false && id === me.memberId) {
        return reply.code(400).send({ error: "You cannot remove yourself from the team. Ask another admin." });
      }
      if (changes.data.email !== undefined && id === me.memberId) {
        return reply.code(400).send({ error: "You cannot change your own email. Ask another admin." });
      }
      try {
        const result = await updateMember(options.db, id, changes.data, me.memberId!);
        if (result === "not found") {
          return reply.code(404).send({ error: "Team member not found." });
        }
        if (result === "last admin") {
          return reply.code(400).send({ error: "The team must keep at least one active admin with an email." });
        }
        return result;
      } catch (error) {
        if (isDuplicateEmailError(error)) {
          return reply.code(409).send({ error: "Another team member already has this email." });
        }
        throw error;
      }
    },
  );

  // Lists the work items for the Work plan List view, in creation order.
  // `?kind=`, `?archived=true|false` and `?brand=` narrow the list.
  app.get("/api/items", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = ItemListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listItems(options.db, query.data);
  });

  // Returns one item with its history, newest first, for the drawer.
  app.get<{ Params: { id: string } }>(
    "/api/items/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const item = await findItemDetail(options.db, id);
      if (!item) {
        return reply.code(404).send({ error: "Item not found." });
      }
      return item;
    },
  );

  // Creates a routine, one-off task, content piece or project (F2). It starts Assigned, Medium priority,
  // entered by hand; the owner is notified when it is someone else. Work for someone else needs `reassign`.
  // A project may start from a template, which adds its milestones.
  app.post("/api/items", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = ItemCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await createItem(options.db, body.data, toActor(request.me!)), 201);
  });

  // Changes only the sent fields of an item (F3, F4), under the owner rule and the field rules
  // of spec section 6. History and notifications are written in the same transaction.
  app.patch<{ Params: { id: string } }>(
    "/api/items/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const changes = ItemUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateItem(options.db, id, changes.data, toActor(request.me!)), 200);
    },
  );

  // Applies the same changes to many items at once (F30): status, priority, owner, due, work type, brand or goal.
  // Every item gets the rules of a single PATCH, all in one transaction; one refusal saves nothing.
  app.post("/api/items/bulk", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = ItemBulkUpdateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await bulkUpdateItems(options.db, body.data, toActor(request.me!)), 200);
  });

  // Sets a routine's state for one period (F8), under the owner rule. The period must be one of the routine's
  // cadence, not in the future and not before the routine was created. The answer is the saved log entry.
  app.put<{ Params: { id: string; periodKey: string } }>(
    "/api/items/:id/log/:periodKey",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = RoutineLogUpdateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      const actor = toActor(request.me!);
      return sendItemResult(reply, await setRoutineState(options.db, id, request.params.periodKey, body.data.s, actor), 200);
    },
  );

  // Duplicates an item (F28) under the owner rule of the original. The answer is the copy, a fresh to-do.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/duplicate",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = ItemDuplicateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await duplicateItem(options.db, id, toActor(request.me!)), 201);
    },
  );

  // Moves an item to the trash for 30 days (F28). Needs `delete`; the refusal is the artifact's toast.
  app.delete<{ Params: { id: string } }>(
    "/api/items/:id",
    { preHandler: requirePermission(options.db, options.devAuth, "delete", "Only Priyanka or Amit can delete work.") },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      return sendItemResult(reply, await deleteItem(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Lists what was deleted in the last 30 days, newest first, for any linked member (F28, F46).
  app.get("/api/trash", { preHandler: requireUser(options.db, options.devAuth) }, async () => listTrash(options.db));

  // Restores an item, goal or request from the trash (F28, F46), with the same permission as deleting it: `delete`,
  // `goals` or `pipeline`, checked in restoreFromTrash.
  app.post<{ Params: { type: string; id: string } }>(
    "/api/trash/:type/:id/restore",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const type = TrashEntrySchema.shape.type.safeParse(request.params.type);
      const id = readRecordId(request.params.id);
      if (!type.success || id === null) {
        return reply.code(400).send({ error: "The type must be items, goals or requests and the id a whole number." });
      }
      const body = TrashRestoreSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await restoreFromTrash(options.db, type.data, id, toActor(request.me!)), 200);
    },
  );

  // Moves every DEMO item, goal and request to the trash in one transaction (F46). Admin only (Q8), with the
  // artifact's DEMO refusal.
  app.post(
    "/api/demo/trash-all",
    { preHandler: requireAdmin(options.db, options.devAuth, refusals.demoLabel.error) },
    async (request, reply) => {
      const body = DemoTrashAllSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return trashAllDemoRecords(options.db, request.me!.memberId!);
    },
  );

  // Sends "Download everything (JSON)" (F46) to any linked member: settings, data dictionary and every collection
  // without deleted records, with only the caller's own notifications. It always downloads and is never kept in a
  // shared cache.
  app.get("/api/export.json", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const file = await buildDataExport(options.db, request.me!.memberId!);
    return sendDownload(reply, file.fileName, "application/json; charset=utf-8", JSON.stringify(file.data, null, 2));
  });

  // Sends the CSV of items, goals, requests, check-ins or KPI values (F46) to any linked member, with the artifact's
  // columns. Any other name is unknown.
  app.get<{ Params: { fileName: string } }>(
    "/api/export/:fileName",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const { fileName } = request.params;
      const collection = ExportCsvCollectionSchema.safeParse(fileName.replace(/\.csv$/, ""));
      if (!fileName.endsWith(".csv") || !collection.success) {
        return reply.code(404).send({ error: "No such export." });
      }
      return sendDownload(reply, fileName, "text/csv; charset=utf-8", await buildCsvExport(options.db, collection.data));
    },
  );

  // Submits open work for review (F5), under the owner rule, with an optional "what should the reviewer check".
  // The reviewers are told and a content piece moves to Submitted.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/submit-review",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = SubmitReviewSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await submitItemForReview(options.db, id, body.data.ask ?? "", toActor(request.me!)), 200);
    },
  );

  // Approves and closes work waiting for review (F5), with an optional note. Needs `approve`;
  // the refusal is the artifact's toast.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/approve",
    { preHandler: requirePermission(options.db, options.devAuth, "approve", refusals.closeOrReopen.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = ApproveReviewSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await approveItem(options.db, id, body.data.note ?? "", toActor(request.me!)), 200);
    },
  );

  // Sends work waiting for review back to its owner (F5) with a required note, which is also
  // written as the comment "Review: <note>". Needs `approve`; the refusal is the artifact's toast.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/send-back",
    { preHandler: requirePermission(options.db, options.devAuth, "approve", refusals.closeOrReopen.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = SendBackSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await sendItemBack(options.db, id, body.data.note, toActor(request.me!)), 200);
    },
  );

  // Moves an existing due, publish or milestone date with a reason (F19), under the owner rule. With `dates`
  // the date moves at once (applied: true); without it a request is stored for an approver (applied: false).
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/date-change",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = DateChangeSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await changeItemDate(options.db, id, body.data, toActor(request.me!)), 200);
    },
  );

  // Approves an item's pending date change request (F19). Needs `dates`; the refusal is the artifact's toast.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/date-request/approve",
    { preHandler: requirePermission(options.db, options.devAuth, "dates", "Only Priyanka or Amit can approve a date change.") },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = DateRequestApproveSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await approveDateRequest(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Declines an item's pending date change request (F19) with an optional note for the person who asked.
  // Needs `dates`; the refusal is the artifact's toast.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/date-request/decline",
    { preHandler: requirePermission(options.db, options.devAuth, "dates", "Only Priyanka or Amit can decline a date change.") },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = DateRequestDeclineSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await declineDateRequest(options.db, id, body.data.note ?? "", toActor(request.me!)), 200);
    },
  );

  // Adds sub-tasks at the end of an item's list (F12), under the owner rule.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/subtasks",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = SubtaskCreateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await addSubtasks(options.db, id, body.data.texts, toActor(request.me!)), 201);
    },
  );

  // Puts an item's sub-tasks in a new order (F12), under the owner rule. The body lists every sub-task once.
  app.put<{ Params: { id: string } }>(
    "/api/items/:id/subtasks/order",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = SubtaskOrderSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await reorderSubtasks(options.db, id, body.data.ids, toActor(request.me!)), 200);
    },
  );

  // Changes only the sent fields of one sub-task (F12): text, done, owner, due, or deleted (remove or restore),
  // under the owner rule. A new owner is told.
  app.patch<{ Params: { id: string; subtaskId: string } }>(
    "/api/items/:id/subtasks/:subtaskId",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      const subtaskId = readRecordId(request.params.subtaskId);
      if (id === null || subtaskId === null) {
        return reply.code(400).send({ error: "The item and sub-task ids must be whole numbers." });
      }
      const changes = SubtaskUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateSubtask(options.db, id, subtaskId, changes.data, toActor(request.me!)), 200);
    },
  );

  // Adds milestones to a project (F11), under the owner rule: one named milestone, a template's milestones
  // next to the existing ones, or dates for the undated ones counted from the start.
  app.post<{ Params: { id: string } }>(
    "/api/items/:id/milestones",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The item id must be a whole number." });
      }
      const body = MilestoneCreateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await addMilestones(options.db, id, body.data, toActor(request.me!)), 201);
    },
  );

  // Changes only the sent fields of one milestone (F11): name, done, deleted (remove or restore), or date,
  // under the owner rule. A set date moves here only with `dates`.
  app.patch<{ Params: { id: string; milestoneId: string } }>(
    "/api/items/:id/milestones/:milestoneId",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      const milestoneId = readRecordId(request.params.milestoneId);
      if (id === null || milestoneId === null) {
        return reply.code(400).send({ error: "The item and milestone ids must be whole numbers." });
      }
      const changes = MilestoneUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateMilestone(options.db, id, milestoneId, changes.data, toActor(request.me!)), 200);
    },
  );

  // The link and file upload routes exist for items and for requests (F25, SPEC:506-507): an item needs the owner
  // rule, a request `pipeline`.
  for (const recordType of ["items", "requests"] as const) {
    // Adds a link to an item or request (F25). Only http and https links are accepted.
    app.post<{ Params: { id: string } }>(
      `/api/${recordType}/:id/links`,
      { preHandler: requireUser(options.db, options.devAuth) },
      async (request, reply) => {
        const id = readRecordId(request.params.id);
        if (id === null) {
          return reply.code(400).send({ error: badRecordIdMessages[recordType] });
        }
        const body = LinkCreateSchema.safeParse(request.body);
        if (!body.success) {
          return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
        }
        return sendItemResult(reply, await addLink(options.db, recordType, id, body.data, toActor(request.me!)), 201);
      },
    );

    // Uploads one file to an item or request (F25): multipart form data with the file in the field named "file",
    // up to 20 MB, with a name of at most 255 characters. The whole file is read first, so a file that is too large
    // stores nothing. The record and the caller's right to change it are checked before the bytes are read.
    app.post<{ Params: { id: string } }>(
      `/api/${recordType}/:id/files`,
      { preHandler: requireUser(options.db, options.devAuth) },
      async (request, reply) => {
        const id = readRecordId(request.params.id);
        if (id === null) {
          return reply.code(400).send({ error: badRecordIdMessages[recordType] });
        }
        const part = await readUploadedFilePart(request);
        const name = part?.filename.trim();
        if (!part || part.fieldname !== "file" || !name) {
          return reply.code(400).send({ error: "Choose a file to upload." });
        }
        if (name.length > 255) {
          return reply.code(400).send({ error: "Shorten the file name to 255 characters or fewer." });
        }
        const actor = toActor(request.me!);
        const refusal = await checkFileUploadAllowed(options.db, recordType, id, actor);
        if (refusal) {
          return reply.code(refusal.statusCode).send({ error: refusal.error });
        }
        let content: Buffer;
        try {
          content = await part.toBuffer();
        } catch (error) {
          if (error instanceof app.multipartErrors.RequestFileTooLargeError) {
            return reply.code(400).send({ error: "That file is over 20 MB. Upload it to Drive or OneDrive and add the link." });
          }
          throw error;
        }
        const file = { name, type: part.mimetype, content };
        return sendItemResult(reply, await addFile(options.db, options.storage, recordType, id, file, actor), 201);
      },
    );
  }

  // Removes or restores a link or file (F25), with the rule of its record: the owner rule for an item,
  // `pipeline` for a request.
  app.patch<{ Params: { attachmentId: string } }>(
    "/api/attachments/:attachmentId",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const attachmentId = readRecordId(request.params.attachmentId);
      if (attachmentId === null) {
        return reply.code(400).send({ error: "The attachment id must be a whole number." });
      }
      const body = AttachmentUpdateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await updateAttachment(options.db, attachmentId, body.data.deleted, toActor(request.me!)), 200);
    },
  );

  // Sends an uploaded file of an item or request to any linked member (Q14: every member sees every record). It always downloads,
  // with the stored content type, nosniff and a sandbox policy, so an uploaded web page can never run inside
  // the app. It is never kept in a shared cache.
  app.get<{ Params: { attachmentId: string } }>(
    "/api/files/:attachmentId",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const attachmentId = readRecordId(request.params.attachmentId);
      if (attachmentId === null) {
        return reply.code(400).send({ error: "The file id must be a whole number." });
      }
      const file = await findDownloadableFile(options.db, attachmentId);
      if (!file) {
        return reply.code(404).send({ error: "File not found." });
      }
      return reply
        .header("Content-Type", file.type)
        .header("Content-Disposition", describeDownload(file.name))
        .header("X-Content-Type-Options", "nosniff")
        .header("Content-Security-Policy", "sandbox; default-src 'none'")
        .header("Cache-Control", "private, no-store")
        .send(options.storage.open(file.storageKey));
    },
  );

  // Lists every member's check-ins from one India day to another, both included (F6), for any linked member.
  // Both days are required and at most 62 days apart. Entries of deleted items are left out.
  app.get("/api/checkins", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = CheckinListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listCheckins(options.db, query.data);
  });

  // Counts the approved work and done routine ticks of a period of India days (F31, Output dashboard), by person or
  // by brand, with the people table, for any linked member. from, to and by are required; at most 366 days.
  app.get("/api/output", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = OutputQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return readOutput(options.db, query.data);
  });

  // Sends a weekly, monthly or yearly report (F36) to any linked member: its sections as JSON, or the Excel or PDF
  // file built on the server from the same sections (`/api/reports/month.xlsx`, `.pdf`), always as a download.
  // `?date=` is any day of the period; without it the server picks the period as the artifact does.
  app.get<{ Params: { name: string } }>(
    "/api/reports/:name",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const [periodName, extension, ...rest] = request.params.name.split(".");
      const period = ReportPeriodSchema.safeParse(periodName);
      if (!period.success || rest.length > 0 || (extension !== undefined && extension !== "xlsx" && extension !== "pdf")) {
        return reply.code(404).send({ error: "No such report." });
      }
      const query = ReportQuerySchema.safeParse(request.query);
      if (!query.success) {
        return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
      }
      const today = indiaDay(new Date().toISOString());
      const report = await buildReport(options.db, findReportDays(period.data, query.data.date, today), today);
      if (extension === "xlsx") {
        const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        return sendDownload(reply, findReportFileName(report, "xlsx"), contentType, await buildReportWorkbook(report));
      }
      if (extension === "pdf") {
        return sendDownload(reply, findReportFileName(report, "pdf"), "application/pdf", await buildReportPdf(report));
      }
      return report;
    },
  );

  // Saves the caller's check-in for today, India time (F6, F7): 1 to 200 open projects and tasks, each under the
  // owner rule (helpers are refused). All or nothing: the first refused entry is the answer and nothing is saved.
  app.post("/api/checkins", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = CheckinCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await saveCheckins(options.db, body.data, toActor(request.me!)), 200);
  });

  // Copies the caller's check-ins of the previous work day to today ("Same as yesterday"), skipping items checked in
  // today and items that may not be checked in. No one is notified.
  app.post("/api/checkins/same-as-yesterday", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = SameAsYesterdaySchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return copyYesterdayCheckins(options.db, toActor(request.me!));
  });

  // Sends the Home dashboard (F22) to any linked member: the header stats, the items that need attention, the
  // milestones in the next 14 days and the team workload, computed on the server as of India today (Q31).
  app.get("/api/dashboard/home", { preHandler: requireUser(options.db, options.devAuth) }, async () =>
    buildHomeDashboard(options.db),
  );

  // Lists the history of items, or of goals with `type=goals` or requests with `type=requests`, written since a moment,
  // newest first, optionally by one member. The review queue's "Reviewed in the last 14 days" reads the items' approved
  // and sent_back lines; the goal drawer shows its goal's lines; Home "Recent activity" reads all three.
  app.get("/api/history", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = HistoryQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    if (query.data.type === "goals") return readGoalHistoryFeed(options.db, query.data);
    if (query.data.type === "requests") return readRequestHistoryFeed(options.db, query.data);
    return readItemHistoryFeed(options.db, query.data);
  });

  // Lists the pipeline requests that are not deleted, in every stage, in creation order (F13), for any linked member.
  app.get("/api/requests", { preHandler: requireUser(options.db, options.devAuth) }, async () => listRequests(options.db));

  // Returns one request with its links, files and history, newest first, for the drawer.
  app.get<{ Params: { id: string } }>(
    "/api/requests/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The request id must be a whole number." });
      }
      const found = await findRequestDetail(options.db, id);
      if (!found) {
        return reply.code(404).send({ error: requestRefusals.notFound.error });
      }
      return found;
    },
  );

  // Adds a pipeline request (F13) for any linked member: stage New, entered by hand, numbered by the server.
  // Admins and the assignee are told, and people @named in the details.
  app.post("/api/requests", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = RequestCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await createRequest(options.db, body.data, toActor(request.me!)), 201);
  });

  // Changes only the sent fields of a request (F13). Needs `pipeline`; an assignee change also needs `reassign`.
  // History and notifications are written in the same transaction.
  app.patch<{ Params: { id: string } }>(
    "/api/requests/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The request id must be a whole number." });
      }
      const changes = RequestUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateRequest(options.db, id, changes.data, toActor(request.me!)), 200);
    },
  );

  // Converts a request into a project or one-off task linked back to it (F14), in one transaction. Needs `pipeline`;
  // an owner other than the caller also needs `reassign`. A request already in work answers 409.
  app.post<{ Params: { id: string } }>(
    "/api/requests/:id/convert",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The request id must be a whole number." });
      }
      const body = RequestConvertSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await convertRequest(options.db, id, body.data, toActor(request.me!)), 200);
    },
  );

  // Moves a request to the trash (decision 4). Needs `pipeline`; the refusal is the artifact's toast.
  app.delete<{ Params: { id: string } }>(
    "/api/requests/:id",
    { preHandler: requirePermission(options.db, options.devAuth, "pipeline", requestRefusals.delete.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The request id must be a whole number." });
      }
      return sendItemResult(reply, await deleteRequest(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Lists the goals that are not deleted, in their saved order (F15), for any linked member.
  app.get("/api/goals", { preHandler: requireUser(options.db, options.devAuth) }, async () => listGoals(options.db));

  // Adds a goal (F15) with the "+ Goal" modal's title, quarter and owner. Needs `goals`; the refusal is the artifact's toast.
  app.post(
    "/api/goals",
    { preHandler: requirePermission(options.db, options.devAuth, "goals", goalRefusals.change.error) },
    async (request, reply) => {
      const body = GoalCreateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await createGoal(options.db, body.data, toActor(request.me!)), 201);
    },
  );

  // Changes only the sent fields of a goal (F15, F16), each metric field on its own; kpiIds replaces the linked KPIs.
  // Needs `goals`, and the DEMO label is admin only. History is written in the same transaction.
  app.patch<{ Params: { id: string } }>(
    "/api/goals/:id",
    { preHandler: requirePermission(options.db, options.devAuth, "goals", goalRefusals.change.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The goal id must be a whole number." });
      }
      const changes = GoalUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateGoal(options.db, id, changes.data, toActor(request.me!)), 200);
    },
  );

  // Moves a goal to the trash (slice 6 brief, decision 3); its linked work keeps the goal. Needs `goals`.
  app.delete<{ Params: { id: string } }>(
    "/api/goals/:id",
    { preHandler: requirePermission(options.db, options.devAuth, "goals", goalRefusals.change.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The goal id must be a whole number." });
      }
      return sendItemResult(reply, await deleteGoal(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Lists the KPIs that are not deleted, archived ones too, in their saved order (F34), for any linked member.
  app.get("/api/kpis", { preHandler: requireUser(options.db, options.devAuth) }, async () => listKpis(options.db));

  // Adds a KPI (F34) with the "New KPI" form. Admin only, with the artifact's refusal; history in the same transaction.
  app.post(
    "/api/kpis",
    { preHandler: requireAdmin(options.db, options.devAuth, kpiRefusals.definitions.error) },
    async (request, reply) => {
      const body = KpiCreateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await createKpi(options.db, body.data, toActor(request.me!)), 201);
    },
  );

  // Changes only the sent fields of a KPI (F34), archiving included; there is no delete. Admin only, with the
  // artifact's refusal; history in the same transaction.
  app.patch<{ Params: { id: string } }>(
    "/api/kpis/:id",
    { preHandler: requireAdmin(options.db, options.devAuth, kpiRefusals.definitions.error) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The KPI id must be a whole number." });
      }
      const changes = KpiUpdateSchema.safeParse(request.body);
      if (!changes.success) {
        return reply.code(400).send({ error: describeInvalidInput(changes.error.issues) });
      }
      return sendItemResult(reply, await updateKpi(options.db, id, changes.data, toActor(request.me!)), 200);
    },
  );

  // Lists the KPI values from one month to another (F34), for any linked member: typed values and the automatic
  // KPIs' values computed now. `?from=&to=` are both required, at most 36 months.
  app.get("/api/kpi-values", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = KpiValueListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listKpiValues(options.db, query.data.from, query.data.to);
  });

  // Saves or clears (v null) one month's value of a KPI (F34). Needs `numbers`, with the artifact's refusal;
  // an automatic KPI is refused.
  app.put<{ Params: { kpiId: string; month: string } }>(
    "/api/kpi-values/:kpiId/:month",
    { preHandler: requirePermission(options.db, options.devAuth, "numbers", kpiRefusals.numbers.error) },
    async (request, reply) => {
      const kpiId = readRecordId(request.params.kpiId);
      if (kpiId === null) {
        return reply.code(400).send({ error: "The KPI id must be a whole number." });
      }
      const month = MonthSchema.safeParse(request.params.month);
      if (!month.success) {
        return reply.code(400).send({ error: describeInvalidInput(month.error.issues) });
      }
      const body = KpiValueUpdateSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await saveKpiValue(options.db, kpiId, month.data, body.data.v, toActor(request.me!)), 200);
    },
  );

  // Lists the comments of an item, goal or request, newest first, every kind (F17), for any linked member.
  // `?type=&id=` are both required; a deleted or unknown record answers its "not found".
  app.get("/api/comments", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = CommentListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return sendItemResult(reply, await listComments(options.db, query.data), 200);
  });

  // Adds a comment to an item, goal or request (F17) for any linked member, with its mention and comment notifications
  // in the same transaction. A deleted or unknown record answers its "not found".
  app.post("/api/comments", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = CommentCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await addComment(options.db, body.data, toActor(request.me!)), 201);
  });

  // Deletes a comment for good (F17). Only its author or an admin may (Q24); the server checks it in the transaction.
  app.delete<{ Params: { id: string } }>(
    "/api/comments/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The comment id must be a whole number." });
      }
      return sendItemResult(reply, await deleteComment(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Lists the caller's own notifications, newest first (F18). `?unread=true` keeps unread ones, `?kind=` one kind.
  app.get("/api/notifications", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const query = NotificationListQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({ error: describeInvalidInput(query.error.issues) });
    }
    return listNotifications(options.db, request.me!.memberId!, query.data);
  });

  // Marks all the caller's unread notifications read and deletes their read ones older than 30 days (F18, Q33).
  app.post("/api/notifications/read-all", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = NotificationReadSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return markAllNotificationsRead(options.db, request.me!.memberId!);
  });

  // Marks one notification read (F18). Only its recipient may; anyone else gets the same 404 as an unknown id.
  app.post<{ Params: { id: string } }>(
    "/api/notifications/:id/read",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The notification id must be a whole number." });
      }
      const body = NotificationReadSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await markNotificationRead(options.db, id, request.me!.memberId!), 200);
    },
  );

  // Lists every key update, pinned first, then newest first (F23), for any linked member.
  app.get("/api/updates", { preHandler: requireUser(options.db, options.devAuth) }, async () => {
    return listUpdates(options.db);
  });

  // Posts a key update (F23) for any linked member, with its mention notifications in the same transaction.
  // Posting it pinned is admin only, checked on the server.
  app.post("/api/updates", { preHandler: requireUser(options.db, options.devAuth) }, async (request, reply) => {
    const body = UpdateCreateSchema.safeParse(request.body);
    if (!body.success) {
      return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
    }
    return sendItemResult(reply, await addUpdate(options.db, body.data, toActor(request.me!)), 201);
  });

  // Pins or unpins a key update (F23). Admin only, checked on the server.
  app.patch<{ Params: { id: string } }>(
    "/api/updates/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The update id must be a whole number." });
      }
      const body = UpdatePinSchema.safeParse(request.body);
      if (!body.success) {
        return reply.code(400).send({ error: describeInvalidInput(body.error.issues) });
      }
      return sendItemResult(reply, await pinUpdate(options.db, id, body.data, toActor(request.me!)), 200);
    },
  );

  // Deletes a key update for good (F23). Only its author or an admin may (Q24); the server checks it in the transaction.
  app.delete<{ Params: { id: string } }>(
    "/api/updates/:id",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const id = readRecordId(request.params.id);
      if (id === null) {
        return reply.code(400).send({ error: "The update id must be a whole number." });
      }
      return sendItemResult(reply, await deleteUpdate(options.db, id, toActor(request.me!)), 200);
    },
  );

  // Finds a record's new id from its old artifact id, so old links like #item-it-… keep working (F49, Q45).
  app.get<{ Params: { type: string; legacyId: string } }>(
    "/api/legacy/:type/:legacyId",
    { preHandler: requireUser(options.db, options.devAuth) },
    async (request, reply) => {
      const params = LegacyLookupParamsSchema.safeParse(request.params);
      if (!params.success) {
        return reply.code(400).send({ error: describeInvalidInput(params.error.issues) });
      }
      const { type, legacyId } = params.data;
      const id = await findIdByLegacyId(options.db, type, legacyId);
      if (id === null) {
        return reply.code(404).send({ error: "No record has this old id." });
      }
      const found: LegacyLookup = { type, id };
      return found;
    },
  );

  return app;
}

// The 400 message for a record id in the URL that is not a positive whole number, by record type.
const badRecordIdMessages = {
  items: "The item id must be a whole number.",
  requests: "The request id must be a whole number.",
} satisfies Record<AttachmentRecordType, string>;

// The largest file an item or request accepts: 20 MB, as in the artifact.
const maximumFileBytes = 20 * 1024 * 1024;

// The largest preferences body accepted: 64 KB (slice 4 brief, decision 1).
const maximumPrefsBytes = 64 * 1024;

// The caller of an item, request or goal write. requireUser has already made sure they are a linked, active member.
function toActor(me: Me): Actor {
  return { memberId: me.memberId!, can: me.can, isAdmin: me.role === "admin" };
}

// Finds the new id of an item, goal or request from its old artifact id.
async function findIdByLegacyId(db: DbWithTransactions, type: LegacyLookup["type"], legacyId: string): Promise<number | null> {
  if (type === "items") return findItemIdByLegacyId(db, legacyId);
  if (type === "goals") return findGoalIdByLegacyId(db, legacyId);
  return findRequestIdByLegacyId(db, legacyId);
}

// Answers an item, request or goal write: its result with the success status, or the refusal's status and message.
function sendItemResult<Result extends object>(reply: FastifyReply, result: Result | ItemRefusal, successCode: 200 | 201) {
  if ("statusCode" in result) {
    return reply.code(result.statusCode).send({ error: result.error });
  }
  return reply.code(successCode).send(result);
}

// Reads a record id from the URL. Returns null unless it is a positive whole number PostgreSQL can store.
function readRecordId(text: string): number | null {
  return /^[1-9]\d{0,8}$/.test(text) ? Number(text) : null;
}

// Reads the first file part of an upload's form, without its bytes. Returns undefined when the body is not
// multipart form data, has no file, or sends a text field before the file, which the limits refuse unread.
async function readUploadedFilePart(request: FastifyRequest): Promise<MultipartFile | undefined> {
  if (!request.isMultipart()) return undefined;
  try {
    return await request.file();
  } catch (error) {
    if (isFieldsLimitError(error)) return undefined;
    throw error;
  }
}

// Tells whether an error is the multipart plugin refusing a text field (the limits allow none).
function isFieldsLimitError(error: unknown): boolean {
  return error instanceof Object && "code" in error && error.code === "FST_FIELDS_LIMIT";
}

// Answers with a file the browser saves under the given name: a safe content type, nosniff and a sandbox policy,
// so it never runs inside the app, and never kept in a shared cache.
function sendDownload(reply: FastifyReply, fileName: string, contentType: string, content: string | Buffer) {
  return reply
    .header("Content-Type", contentType)
    .header("Content-Disposition", describeDownload(fileName))
    .header("X-Content-Type-Options", "nosniff")
    .header("Content-Security-Policy", "sandbox; default-src 'none'")
    .header("Cache-Control", "private, no-store")
    .send(content);
}

// The Content-Disposition header that makes the browser save a file under its name: a plain ASCII name
// for old browsers (other characters become "_") and the exact name, percent-encoded, for the rest.
function describeDownload(name: string): string {
  const plainName = name.replace(/[^A-Za-z0-9 ._-]/g, "_");
  return `attachment; filename="${plainName}"; filename*=UTF-8''${encodeRfc5987(name)}`;
}

// Percent-encodes a file name for filename* (RFC 5987), which also needs ' ( ) * encoded.
function encodeRfc5987(name: string): string {
  return encodeURIComponent(name).replace(/['()*]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
}

// The refusal of every settings write for a caller without the right (legacy text, Q30).
const settingsRefusal = "Only Amit can change settings.";

// Reads the :list of a settings list route and checks that the caller may change it (F44): 404 for an unknown list,
// 403 when the caller may not. Returns the list, or null when it has already answered.
function readChangeableList(listParameter: string, me: Me, reply: FastifyReply): ListName | null {
  const list = ListNameSchema.safeParse(listParameter);
  if (!list.success) {
    reply.code(404).send({ error: "No such list." });
    return null;
  }
  if (!mayChangeList(me, list.data)) {
    reply.code(403).send({ error: settingsRefusal });
    return null;
  }
  return list.data;
}

// Turns the problems a Zod schema found into one short message for a 400 answer.
function describeInvalidInput(issues: { path: PropertyKey[]; message: string }[]): string {
  return issues
    .map((issue) => (issue.path.length > 0 ? `${issue.path.join(".")}: ${issue.message}` : issue.message))
    .join("; ");
}

// Tells whether a database error is the unique email index refusing an email another member has
// (compared without regard to capital letters, migration 004).
function isDuplicateEmailError(error: unknown): boolean {
  return error instanceof Object && "constraint" in error && error.constraint === "team_members_email_lower_key";
}

// Answers a prefs body over the size limit with 400 and a JSON error; any other error keeps its own answer.
function answerTooLargePrefsBody(error: FastifyError, _request: FastifyRequest, reply: FastifyReply) {
  if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
    return reply.code(400).send({ error: "The preferences are too large (at most 64 KB)." });
  }
  return reply.send(error);
}
