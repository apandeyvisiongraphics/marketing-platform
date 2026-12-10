// This file is the contract between the server and the web app.
// Every request and response shape lives here, so both sides always agree.
import { z } from "zod";

// A quarter code, written "YYYY-Qn". It is also the quarter's display label.
export const QuarterSchema = z.string().regex(/^\d{4}-Q[1-4]$/, "Write the quarter as YYYY-Qn, for example 2026-Q1.");
export type Quarter = z.infer<typeof QuarterSchema>;

// A moment in time set by the server, as an ISO 8601 string.
const TimestampSchema = z.iso.datetime({ offset: true });

// A time of day, written "HH:MM" (24-hour clock).
const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as HH:MM, for example 18:00.");

// A weekday number: 0 = Sunday … 6 = Saturday, as in the artifact.
const WeekdaySchema = z
  .number()
  .int("Days are whole numbers from 0 (Sunday) to 6 (Saturday).")
  .min(0, "Days are whole numbers from 0 (Sunday) to 6 (Saturday).")
  .max(6, "Days are whole numbers from 0 (Sunday) to 6 (Saturday).");

// The weekdays sent in a settings change (F44): each day once, stored from Sunday to Saturday.
const WeekdayChoiceSchema = z
  .array(WeekdaySchema)
  .max(7, "Pick each day once.")
  .refine((days) => new Set(days).size === days.length, "Pick each day once.")
  .transform((days) => [...days].sort((first, second) => first - second));

// The roles a team member can have. The server uses them to decide what a person may do.
export const RoleSchema = z.enum(["admin", "ops", "member"]);
export type Role = z.infer<typeof RoleSchema>;

// The nine permissions in the editable matrix. Admin always has all of them.
export const PermissionSchema = z.enum([
  "approve",
  "reassign",
  "dates",
  "editOthers",
  "goals",
  "pipeline",
  "numbers",
  "delete",
  "exec",
]);
export type Permission = z.infer<typeof PermissionSchema>;

// A login account. It holds identity only; the role lives on the linked team member.
export const UserSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  email: z.string(),
});
export type User = z.infer<typeof UserSchema>;

// A person on the marketing team, exactly as the API returns them.
export const MemberSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  fullName: z.string(),
  email: z.string().nullable(),
  role: RoleSchema,
  color: z.string(),
  active: z.boolean(),
  mgr: z.boolean(),
  order: z.number(),
  userId: z.number().int().nullable(),
  linkedAt: TimestampSchema.nullable(),
  linkedBy: z.enum(["name", "email"]).nullable(),
});
export type Member = z.infer<typeof MemberSchema>;

// The query of GET /api/members: `?all=true` also lists members removed from the team.
export const MemberListQuerySchema = z.object({
  all: z.literal("true").optional(),
});

// An email address: spaces around it are removed first, then the format is checked (at most 254 characters).
// The server compares emails without regard to capital letters.
const EmailSchema = z
  .string()
  .trim()
  .pipe(z.email("Enter a valid email address.").max(254, describeTooLong(254)));

// A member's first name: trimmed, required, at most 200 characters (slice 8 brief, decisions 2 and 3).
const MemberNameSchema = z
  .string({ error: "Give a first name." })
  .trim()
  .min(1, "Give a first name.")
  .max(200, describeTooLong(200));

// A member's full name as typed: trimmed, at most 200 characters.
const MemberFullNameSchema = z.string().trim().max(200, describeTooLong(200));

// A colour written "#rrggbb", as the colour input sends it.
const ColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Write the colour as #rrggbb.");

// The body of POST /api/members (F21, legacy `madd`). The server keeps the first word of `name` as the first name,
// and uses `fullName`, or the whole typed name when it is empty, as the full name. The member starts with role
// member, the next colour of the legacy palette, active, and last in the order. `email` follows the PATCH rules.
export const MemberCreateSchema = z.strictObject({
  name: MemberNameSchema,
  fullName: MemberFullNameSchema.optional(),
  email: EmailSchema.optional(),
});
export type MemberCreate = z.infer<typeof MemberCreateSchema>;

// The body of PATCH /api/members/:id (spec section 5, Q52, slice 8 brief decision 3). Only the sent fields change.
// email is trimmed and null clears it; active false = Remove from team, true = Reactivate; an empty fullName
// is saved as null (the full name then shows the first name); order places the member (smallest first).
export const MemberUpdateSchema = z.strictObject({
  name: MemberNameSchema.optional(),
  fullName: MemberFullNameSchema.transform((fullName) => fullName || null).optional(),
  email: EmailSchema.nullable().optional(),
  role: RoleSchema.optional(),
  color: ColorSchema.optional(),
  active: z.boolean().optional(),
  mgr: z.boolean().optional(),
  order: z.number().int().min(-2147483648).max(2147483647).optional(),
});
export type MemberUpdate = z.infer<typeof MemberUpdateSchema>;

// Who is signed in and what they may do. The status says whether the account is usable:
// - "linked": a team member has this email and is active; role, mgr and can come from that member.
// - "unlinked": no team member has this email; memberId null, role null, mgr false, every can false.
// - "inactive": the team member with this email was removed from the team; memberId is that member,
//   role null, mgr false, every can false. Unlinked and inactive accounts cannot use any other route.
export const MeSchema = z.object({
  user: UserSchema,
  status: z.enum(["linked", "unlinked", "inactive"]),
  memberId: z.number().int().nullable(),
  role: RoleSchema.nullable(),
  mgr: z.boolean(),
  can: z.record(PermissionSchema, z.boolean()),
});
export type Me = z.infer<typeof MeSchema>;

// A person's saved view preferences, synced across devices (spec Q36). The server keeps the object as is;
// its keys copy the legacy names (wpView, pjBy, gBrand, kord and so on). PUT replaces the whole object.
export const PrefsSchema = z.object({ prefs: z.record(z.string(), z.unknown()) });
export type Prefs = z.infer<typeof PrefsSchema>;

// The names of the settings lists.
export const ListNameSchema = z.enum([
  "brands",
  "workTypes",
  "requestTypes",
  "contentTypes",
  "channels",
  "salespeople",
  "activityTypes",
]);
export type ListName = z.infer<typeof ListNameSchema>;

// One value in a settings list. `id` is its text code, which never changes.
export const ListValueSchema = z.object({
  id: z.string(),
  name: z.string(),
  color: z.string().optional(),
  domain: z.string().optional(),
  area: z.string().optional(),
  hidden: z.boolean(),
});
export type ListValue = z.infer<typeof ListValueSchema>;

// A project template: milestones as [name, days after the project start].
export const TemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.literal("project"),
  type: z.string().nullable(),
  ms: z.array(z.tuple([z.string(), z.number().int()])),
});
export type Template = z.infer<typeof TemplateSchema>;

// The code of a list value or template in a URL (F44): never renamed, and seeded codes such as "c_blog" fit it.
export const SettingsCodeSchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{1,40}$/, "The code must be 1 to 40 letters, digits, _ or -.");

// The name of a list value or template (F44): trimmed, 1 to 200 characters (spec Q57).
const SettingsNameSchema = z
  .string()
  .trim()
  .min(1, "Give it a name.")
  .max(200, "Keep it under 200 characters.");

// The body of PUT /api/settings/lists/:list/:code (F44): creates or changes one value; only the sent fields change.
// An empty domain clears it. area is one of the work areas the database allows.
export const ListValueUpdateSchema = z.strictObject({
  name: SettingsNameSchema,
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, "Write the colour as #rrggbb.")
    .optional(),
  domain: z.string().trim().max(200, "Keep it under 200 characters.").optional(),
  area: z.enum(["content", "creative", "website", "crm", "seo", "ads", "other"]).optional(),
  hidden: z.boolean().optional(),
});
export type ListValueUpdate = z.infer<typeof ListValueUpdateSchema>;

// The body of PUT /api/settings/lists/:list/order (F44): every code of the list once, in the new order.
export const ListOrderSchema = z.strictObject({
  codes: z.array(SettingsCodeSchema).max(1000, "Send every code of the list once."),
});

// The body of PUT /api/settings/templates/:code (F44, legacy tset): name, default work type code or null, and the
// milestones as [name, whole days after start from 0 to 3650]; it replaces every milestone of the template.
export const TemplateUpdateSchema = z.strictObject({
  name: SettingsNameSchema,
  type: SettingsCodeSchema.nullable(),
  ms: z
    .array(
      z.tuple([
        SettingsNameSchema,
        z
          .number()
          .int("Days after start are whole numbers.")
          .min(0, "Days after start cannot be negative.")
          .max(3650, "Keep days after start at 3650 or less."),
      ]),
    )
    .max(100, "Keep it to 100 milestones."),
});
export type TemplateUpdate = z.infer<typeof TemplateUpdateSchema>;

// When a server job runs, in India time.
export const JobScheduleSchema = z.object({
  time: TimeOfDaySchema,
  days: z.array(WeekdaySchema),
});
export type JobSchedule = z.infer<typeof JobScheduleSchema>;

// The server jobs whose run times an admin may change (`:job` of PUT /api/settings/jobs/:job, Q16).
export const JobNameSchema = z.enum(["escalation", "trashPurge", "notificationCleanup"]);
export type JobName = z.infer<typeof JobNameSchema>;

// The body of PUT /api/settings/jobs/:job (Q16): only the sent fields change. Days are stored sorted.
export const JobScheduleUpdateSchema = z.strictObject({
  time: TimeOfDaySchema.optional(),
  days: WeekdayChoiceSchema.optional(),
});
export type JobScheduleUpdate = z.infer<typeof JobScheduleUpdateSchema>;

// The body of PATCH /api/settings/checkin (F44): due time (India) and check-in weekdays; only the sent fields
// change. Days are stored sorted.
export const CheckinSettingsUpdateSchema = z.strictObject({
  due: TimeOfDaySchema.optional(),
  days: WeekdayChoiceSchema.optional(),
});
export type CheckinSettingsUpdate = z.infer<typeof CheckinSettingsUpdateSchema>;

// The body of PATCH /api/settings/reminders (F44): only escDays, whole days from 1 to 30, until Wave 2 (Q46).
export const RemindersUpdateSchema = z.strictObject(
  {
    escDays: z
      .number()
      .int("Escalation days are a whole number.")
      .min(1, "Escalate after 1 to 30 days.")
      .max(30, "Escalate after 1 to 30 days.")
      .optional(),
  },
  { error: (issue) => (issue.code === "unrecognized_keys" ? "Only escDays can change before Wave 2." : undefined) },
);
export type RemindersUpdate = z.infer<typeof RemindersUpdateSchema>;

// Whether ops and members have one permission: 1 = yes, 0 = no.
const PermissionCellSchema = z.object({
  ops: z.union([z.literal(0), z.literal(1)]),
  member: z.union([z.literal(0), z.literal(1)]),
});

// The roles whose column of the permission matrix an admin may change (`:role` of PUT /api/settings/perms/...).
// The admin column is fixed: admin may do everything.
export const MatrixRoleSchema = PermissionCellSchema.keyof();
export type MatrixRole = z.infer<typeof MatrixRoleSchema>;

// The body of PUT /api/settings/perms/:permission/:role (F21): whether that role now has that permission.
export const PermissionCellUpdateSchema = z.strictObject({ allowed: z.boolean() });

// One goal quarter column in settings (F15): its code, and whether it is hidden or archived.
// It is also the answer of PUT /api/settings/quarters/:id.
export const QuarterSettingSchema = z.object({ id: QuarterSchema, hidden: z.boolean(), archived: z.boolean() });
export type QuarterSetting = z.infer<typeof QuarterSettingSchema>;

// The body of PUT /api/settings/quarters/:id (F15): only the sent fields change; a missing quarter is created.
// order places the column (smallest first) and fits PostgreSQL's integer.
export const QuarterUpdateSchema = z.strictObject({
  hidden: z.boolean().optional(),
  archived: z.boolean().optional(),
  order: z.number().int().min(-2147483648).max(2147483647).optional(),
});
export type QuarterUpdate = z.infer<typeof QuarterUpdateSchema>;

// Every setting the app needs: the lists, templates, quarters and the app_settings keys.
export const SettingsSchema = z.object({
  brands: z.array(ListValueSchema),
  workTypes: z.array(ListValueSchema),
  requestTypes: z.array(ListValueSchema),
  contentTypes: z.array(ListValueSchema),
  channels: z.array(ListValueSchema),
  salespeople: z.array(ListValueSchema),
  activityTypes: z.array(ListValueSchema),
  templates: z.array(TemplateSchema),
  quarters: z.array(QuarterSettingSchema),
  checkin: z.object({
    due: TimeOfDaySchema,
    tz: z.literal("Asia/Kolkata"),
    days: z.array(WeekdaySchema),
  }),
  reminders: z.object({
    popup: z.boolean(),
    soonDays: z.number(),
    msDays: z.number(),
    escDays: z.number(),
    show: z.record(
      z.enum(["overdue", "soon", "revise", "review", "routines", "milestones", "datereq", "blocked"]),
      z.union([z.literal(0), z.literal(1)]),
    ),
  }),
  perms: z.record(PermissionSchema, PermissionCellSchema),
  jobs: z.object({
    escalation: JobScheduleSchema,
    trashPurge: JobScheduleSchema,
    notificationCleanup: JobScheduleSchema,
  }),
});
export type Settings = z.infer<typeof SettingsSchema>;

// A calendar day, written "YYYY-MM-DD" (India dates, spec section 1).
const DaySchema = z.iso.date();

// The id of a team member or item sent in a body: a positive whole number that fits PostgreSQL's integer,
// so a huge id is refused with 400 before the server uses it.
const RecordIdSchema = z.number().int().positive().max(2147483647);

// The three kinds of work item. A one-off task and a content piece are both "task".
const ItemKindSchema = z.enum(["routine", "task", "project"]);

// Where an item is in its life, from Assigned (todo) to Approved & closed (done) or Dropped.
const StatusSchema = z.enum(["todo", "doing", "waiting", "review", "revise", "done", "dropped"]);

// How urgent an item is.
const PrioritySchema = z.enum(["urgent", "high", "medium", "low"]);

// How often a routine repeats.
const CadenceSchema = z.enum(["daily", "weekly", "monthly", "quarterly"]);

// Where a content piece is, from Planned to Published (F33).
const ContentStageSchema = z.enum(["planned", "inprogress", "submitted", "revise", "approved", "published"]);

// A settings list code or other short text. "Not set" is null, never "" (spec section 5).
const CodeSchema = z.string().min(1, "Send null instead of an empty value.");

// The message for text longer than its limit (spec Q57).
function describeTooLong(limit: number): string {
  return `Keep it under ${limit} characters.`;
}

// An item title: required, at most 200 characters (spec Q57). The empty message is the artifact's toast.
const TitleSchema = z
  .string({ error: "Give it a title first." })
  .trim()
  .min(1, "Give it a title first.")
  .max(200, describeTooLong(200));

// A short optional text such as a routine's "when" or an initiative code: at most 200 characters (spec Q57).
const ShortTextSchema = CodeSchema.max(200, describeTooLong(200));

// A long text such as details or deliverables: at most 20000 characters (spec Q57).
const LongTextSchema = z.string().max(20000, describeTooLong(20000));

// A whole-number quantity of 1 or more, with the artifact's message when it is not.
const QuantitySchema = z
  .number({ error: "Quantity is a whole number, 1 or more." })
  .int("Quantity is a whole number, 1 or more.")
  .min(1, "Quantity is a whole number, 1 or more.");

// One line of a record's history. `t` is the display text the server makes,
// for example "Owner: Asha → Mira" (imported rows show their old text).
const HistoryEntrySchema = z.object({
  id: z.number().int(),
  at: TimestampSchema,
  by: z.number().int().nullable(),
  action: z.string().nullable(),
  field: z.string().nullable(),
  old: z.unknown(),
  new: z.unknown(),
  t: z.string(),
});
export type HistoryEntry = z.infer<typeof HistoryEntrySchema>;

// One applied change of an existing date (F19, legacy dueHist). `field` is null for the due date
// and names the other dates, for example "Publish date". approvedBy is set when a request was approved.
const DueChangeSchema = z.object({
  id: z.number().int(),
  field: z.string().nullable(),
  from: DaySchema,
  to: DaySchema,
  by: z.number().int(),
  approvedBy: z.number().int().nullable(),
  at: TimestampSchema,
  reason: z.string(),
});

// The pending request to move a date, at most one per item (F19, legacy dueReq).
// `label` is null for the due date and names the other dates, for example "Publish date".
const DueRequestSchema = z.object({
  field: z.union([z.enum(["due", "publishDate"]), z.templateLiteral(["ms:", z.number().int()])]),
  label: z.string().nullable(),
  from: DaySchema,
  to: DaySchema,
  reason: z.string(),
  by: z.number().int(),
  at: TimestampSchema,
});

// One sub-task of an item (F12). Removed sub-tasks are not listed.
export const SubtaskSchema = z.object({
  id: z.number().int(),
  text: z.string(),
  done: z.boolean(),
  doneAt: TimestampSchema.nullable(),
  owner: z.number().int().nullable(),
  due: DaySchema.nullable(),
  order: z.number(),
});
export type Subtask = z.infer<typeof SubtaskSchema>;

// One milestone of a project (F11). `off` is the template's days after the start. Removed milestones are not listed.
export const MilestoneSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  date: DaySchema.nullable(),
  off: z.number().int().nullable(),
  done: z.boolean(),
  doneAt: TimestampSchema.nullable(),
  order: z.number(),
});
export type Milestone = z.infer<typeof MilestoneSchema>;

// One link or uploaded file of an item or request (F25). A file's url is its download route, /api/files/<id>;
// size (bytes) and type (content type) are null for links. Removed attachments are not listed.
export const AttachmentSchema = z.object({
  id: z.number().int(),
  kind: z.enum(["link", "file"]),
  url: z.string(),
  label: z.string().nullable(),
  name: z.string().nullable(),
  size: z.number().int().nullable(),
  type: z.string().nullable(),
  at: TimestampSchema,
  by: z.number().int(),
});
export type Attachment = z.infer<typeof AttachmentSchema>;

// A status light of a project or task: On track, At risk, Blocked or Late (F6).
export const HealthSchema = z.enum(["on", "risk", "blocked", "late"]);
export type Health = z.infer<typeof HealthSchema>;

// The latest check-in entry of an item, by anyone (F6): its India day, light, note, blocker, who and when.
export const LastCheckSchema = z.object({
  date: DaySchema,
  h: HealthSchema,
  note: z.string(),
  blocker: z.string(),
  by: z.number().int(),
  at: TimestampSchema,
});
export type LastCheck = z.infer<typeof LastCheckSchema>;

// A routine's state for one period (F8): To do, In progress, Done or Skipped (legacy RSTATE).
const RoutineStateSchema = z.enum(["todo", "doing", "done", "skip"]);

// One routine's state for one period, who set it and when (F8). periodKey is "YYYY-MM-DD" (daily),
// "W<Monday YYYY-MM-DD>" (weekly), "YYYY-MM" (monthly) or "YYYY-Qn" (quarterly).
export const RoutineLogEntrySchema = z.object({
  periodKey: z.string(),
  s: RoutineStateSchema,
  by: z.number().int(),
  at: TimestampSchema,
});
export type RoutineLogEntry = z.infer<typeof RoutineLogEntrySchema>;

// A work item as the API returns it (spec section 5), with the fields slices 2a to 2d have tables for.
// Sub-tasks come in their saved order; milestones by date (undated last), then their saved order.
// dependsOn lists the items this one waits on (F27); attachmentCount counts its links and files that are not removed.
// goalId is "_adhoc" for Ad hoc / business as usual. Not set is null; text fields are "" when empty.
// log lists a routine's ticked periods, oldest first, and is empty for other kinds (F8). commentCount counts its comments.
// lastCheck and streak are computed by the server from the check-ins and never stored (Q21): streak counts the work
// days in a row, back from the latest entry, that have an entry for the item; it is 0 with no entry.
export const ItemSchema = z.object({
  id: z.number().int(),
  kind: ItemKindSchema,
  title: z.string(),
  status: StatusSchema,
  health: HealthSchema.nullable(),
  priority: PrioritySchema,
  owner: z.number().int().nullable(),
  helpers: z.array(z.number().int()),
  type: z.string().nullable(),
  brand: z.string().nullable(),
  goalId: z.union([z.number().int(), z.literal("_adhoc")]).nullable(),
  initId: z.string().nullable(),
  cadence: CadenceSchema.nullable(),
  when: z.string().nullable(),
  active: z.boolean(),
  start: DaySchema.nullable(),
  due: DaySchema.nullable(),
  dueOrig: DaySchema.nullable(),
  estHours: z.number().nullable(),
  desc: z.string(),
  deliverables: z.string(),
  contentType: z.string().nullable(),
  channel: z.string().nullable(),
  publishDate: DaySchema.nullable(),
  cstage: ContentStageSchema.nullable(),
  publishedUrl: z.string().nullable(),
  publishedOn: DaySchema.nullable(),
  requestId: z.number().int().nullable(),
  template: z.string().nullable(),
  actType: z.string().nullable(),
  qty: z.number().int(),
  reviewAsk: z.string(),
  reviewNote: z.string(),
  reviewAt: TimestampSchema.nullable(),
  reviewBy: z.number().int().nullable(),
  approvedAt: TimestampSchema.nullable(),
  approvedBy: z.number().int().nullable(),
  doneAt: TimestampSchema.nullable(),
  blocked: z.boolean(),
  blockedSince: TimestampSchema.nullable(),
  blockNote: z.string(),
  blockWho: z.number().int().nullable(),
  blockDept: z.string().nullable(),
  blockEta: DaySchema.nullable(),
  escalatedAt: TimestampSchema.nullable(),
  dependsOn: z.array(z.number().int()),
  dueReq: DueRequestSchema.nullable(),
  dueHist: z.array(DueChangeSchema),
  subtasks: z.array(SubtaskSchema),
  milestones: z.array(MilestoneSchema),
  log: z.array(RoutineLogEntrySchema),
  attachmentCount: z.number().int(),
  commentCount: z.number().int(),
  lastCheck: LastCheckSchema.nullable(),
  streak: z.number().int(),
  archived: z.boolean(),
  demo: z.boolean(),
  source: z.enum(["manual", "pipeline", "starter", "email", "teams", "vector"]),
  order: z.number(),
  createdAt: TimestampSchema,
  createdBy: z.number().int().nullable(),
  updatedAt: TimestampSchema,
  updatedBy: z.number().int().nullable(),
});
export type Item = z.infer<typeof ItemSchema>;

// One item with its links and files (oldest first) and its history (newest first): what the drawer shows.
export const ItemDetailSchema = ItemSchema.extend({ attachments: z.array(AttachmentSchema), history: z.array(HistoryEntrySchema) });
export type ItemDetail = z.infer<typeof ItemDetailSchema>;

// The query of GET /api/items. Each filter applies only when it is given.
export const ItemListQuerySchema = z.object({
  kind: ItemKindSchema.optional(),
  archived: z.enum(["true", "false"]).optional(),
  brand: z.string().optional(),
});
export type ItemListQuery = z.infer<typeof ItemListQuerySchema>;

// The query of GET /api/members/:id/weekly-sheet.html (F24): `?week=` is the Monday of the week shown.
// Without it the server uses this week's Monday, India time.
export const WeeklySheetQuerySchema = z.object({
  week: DaySchema.refine((day) => new Date(`${day}T00:00:00Z`).getUTCDay() === 1, "Pick the Monday of the week (YYYY-MM-DD).").optional(),
});

// The goal of an item or request: a goal id or "_adhoc" (Ad hoc / business as usual). The server checks that the id
// is a goal that is not deleted. The message is the artifact's toast.
const GoalIdSchema = z.union([RecordIdSchema, z.literal("_adhoc")], { error: "Pick a goal, or Ad hoc / business as usual." });

// An activity type code. Every card needs one (F31), so it cannot be cleared; the message is the artifact's toast.
const ActivityTypeSchema = z
  .string({ error: "Pick an activity type. It is what the Output dashboard counts." })
  .min(1, "Pick an activity type. It is what the Output dashboard counts.");

// A web link, such as published content (F33) or a link on an item (F25): http or https only,
// so a link can never run script when clicked.
const WebUrlSchema = z
  .url({ protocol: /^https?$/, error: "Enter a link that starts with http:// or https://." })
  .max(2000, describeTooLong(2000));

// The body of POST /api/items. The goal must be chosen: a goal id or "_adhoc".
// The activity type is required (F31). Messages are the artifact's toasts.
// A project may name a template (templateId), which adds its milestones dated from the start (F2).
export const ItemCreateSchema = z.strictObject({
  kind: ItemKindSchema,
  title: TitleSchema,
  owner: RecordIdSchema.nullish(),
  goalId: GoalIdSchema,
  type: CodeSchema.nullish(),
  brand: CodeSchema.nullish(),
  actType: ActivityTypeSchema,
  qty: QuantitySchema.optional(),
  cadence: CadenceSchema.nullish(),
  when: ShortTextSchema.nullish(),
  due: DaySchema.nullish(),
  contentType: CodeSchema.nullish(),
  publishDate: DaySchema.nullish(),
  templateId: CodeSchema.optional(),
  start: DaySchema.nullish(),
  initId: ShortTextSchema.nullish(),
  priority: PrioritySchema.optional(),
});
export type ItemCreate = z.infer<typeof ItemCreateSchema>;

// The fields an undo (F48) may send: the change it takes back, and the updatedAt it saw.
const undoFields = ["status", "cstage", "archived", "expectedUpdatedAt"];

// The body of PATCH /api/items/:id: only the sent fields change.
// blockWho is the team member who can clear the blocker (F26); dependsOn lists every item this one waits on (F27).
// The ⋯ menu (F28): kind turns a one-off task into a project or back (never a routine), archived needs `delete`,
// and demo (the DEMO / placeholder label) is admin only.
// An undo (F48, Q44) also sends expectedUpdatedAt, the updatedAt of the answer to the change it undoes;
// the server refuses it with 409 when the item changed since. An undo may change only the status,
// the content stage or the archive, so it cannot hide other changes from history and notifications.
export const ItemUpdateSchema = z
  .strictObject({
    title: TitleSchema.optional(),
    owner: RecordIdSchema.nullable().optional(),
    helpers: z.array(RecordIdSchema).optional(),
    priority: PrioritySchema.optional(),
    type: CodeSchema.nullable().optional(),
    brand: CodeSchema.nullable().optional(),
    goalId: GoalIdSchema.optional(),
    initId: ShortTextSchema.nullable().optional(),
    cadence: CadenceSchema.nullable().optional(),
    when: ShortTextSchema.nullable().optional(),
    active: z.boolean().optional(),
    start: DaySchema.nullable().optional(),
    due: DaySchema.nullable().optional(),
    estHours: z.number().min(0).nullable().optional(),
    desc: LongTextSchema.optional(),
    deliverables: LongTextSchema.optional(),
    contentType: CodeSchema.nullable().optional(),
    channel: CodeSchema.nullable().optional(),
    publishDate: DaySchema.nullable().optional(),
    cstage: ContentStageSchema.nullable().optional(),
    publishedUrl: WebUrlSchema.nullable().optional(),
    publishedOn: DaySchema.nullable().optional(),
    actType: ActivityTypeSchema.optional(),
    qty: QuantitySchema.optional(),
    status: StatusSchema.optional(),
    blockNote: LongTextSchema.optional(),
    blockWho: RecordIdSchema.nullable().optional(),
    blockDept: ShortTextSchema.nullable().optional(),
    blockEta: DaySchema.nullable().optional(),
    dependsOn: z.array(RecordIdSchema).max(100, "An item can wait on at most 100 items.").optional(),
    kind: ItemKindSchema.optional(),
    archived: z.boolean().optional(),
    demo: z.boolean().optional(),
    expectedUpdatedAt: TimestampSchema.optional(),
  })
  .refine(
    (body) => body.expectedUpdatedAt === undefined || Object.keys(body).every((field) => undoFields.includes(field)),
    "An undo can only change the status, content stage or archive.",
  );
export type ItemUpdate = z.infer<typeof ItemUpdateSchema>;

// The body of POST /api/items/bulk (F30): the same changes applied to every listed item, all or nothing.
// null clears owner, due, type or brand, as in PATCH. The goal cannot be cleared (it is required, F2).
// At most 500 ids (slice 4 brief), which bounds the work of one request.
export const ItemBulkUpdateSchema = z.strictObject({
  ids: z.array(RecordIdSchema).min(1, "Pick at least one item.").max(500, "Bulk edit at most 500 items at a time."),
  changes: z
    .strictObject({
      status: StatusSchema.optional(),
      priority: PrioritySchema.optional(),
      owner: RecordIdSchema.nullable().optional(),
      due: DaySchema.nullable().optional(),
      type: CodeSchema.nullable().optional(),
      brand: CodeSchema.nullable().optional(),
      goalId: GoalIdSchema.optional(),
    })
    .refine((changes) => Object.keys(changes).length > 0, "Pick at least one change."),
});
export type ItemBulkUpdate = z.infer<typeof ItemBulkUpdateSchema>;

// The answer of POST /api/items/bulk: the ids of the items that really changed, in id order.
export type ItemBulkResult = { updated: number[] };

// The body of POST /api/items/:id/duplicate (F28): nothing to send. The answer is the new copy, an ItemDetail.
export const ItemDuplicateSchema = z.strictObject({});

// One record in the trash (F28, F46): an item, goal or request deleted in the last 30 days and not purged yet.
// `at` and `by` say when and by whom.
export const TrashEntrySchema = z.object({
  type: z.enum(["items", "goals", "requests"]),
  id: z.number().int(),
  title: z.string(),
  at: TimestampSchema,
  by: z.number().int(),
});
export type TrashEntry = z.infer<typeof TrashEntrySchema>;

// The body of POST /api/trash/:type/:id/restore (F28): nothing to send.
export const TrashRestoreSchema = z.strictObject({});

// The answer of DELETE /api/items/:id (moved to the trash) and POST /api/trash/:type/:id/restore.
export type OkResult = { ok: true };

// The body of POST /api/demo/trash-all (F46, admin only): nothing to send.
export const DemoTrashAllSchema = z.strictObject({});

// The answer of POST /api/demo/trash-all: how many DEMO items, goals and requests were moved to the trash.
export type DemoTrashAllResult = { trashed: number };

// The collections GET /api/export/:collection.csv sends (F46).
export const ExportCsvCollectionSchema = z.enum(["items", "goals", "requests", "checkins", "kpis"]);

// One item's check-in on a day (F6): its light, note, blocker, kind and when it was saved.
export const CheckinEntrySchema = z.object({
  itemId: z.number().int(),
  h: HealthSchema,
  note: z.string(),
  blocker: z.string(),
  kind: z.enum(["task", "project"]),
  at: TimestampSchema,
});
export type CheckinEntry = z.infer<typeof CheckinEntrySchema>;

// One member's check-in on an India day, with its entries (F6). Entries of deleted items are left out.
export const CheckinSchema = z.object({
  date: DaySchema,
  member: z.number().int(),
  by: z.number().int(),
  at: TimestampSchema,
  entries: z.array(CheckinEntrySchema),
});
export type Checkin = z.infer<typeof CheckinSchema>;

// The longest range GET /api/checkins answers, in days between from and to.
const maximumCheckinRangeDays = 62;

// The query of GET /api/checkins: every member's check-ins from one India day to another, both included,
// at most 62 days apart.
export const CheckinListQuerySchema = z
  .object({ from: DaySchema, to: DaySchema })
  .refine((query) => query.from <= query.to, "from must be on or before to.")
  .refine(
    (query) => Date.parse(query.to) - Date.parse(query.from) <= maximumCheckinRangeDays * 24 * 60 * 60 * 1000,
    `from and to must be at most ${maximumCheckinRangeDays} days apart.`,
  );
export type CheckinListQuery = z.infer<typeof CheckinListQuerySchema>;

// The longest period GET /api/output counts, in days, both ends included (a leap year).
const maximumOutputPeriodDays = 366;

// The query of GET /api/output (F31): the India days the period starts and ends on, both included, at most 366 days,
// and whether the counts are grouped by person or by brand. All three are required.
export const OutputQuerySchema = z
  .object({ from: DaySchema, to: DaySchema, by: z.enum(["person", "brand"]) })
  .refine((query) => query.from <= query.to, "from must be on or before to.")
  .refine(
    (query) => Date.parse(query.to) - Date.parse(query.from) < maximumOutputPeriodDays * 24 * 60 * 60 * 1000,
    `The period can be at most ${maximumOutputPeriodDays} days.`,
  );
export type OutputQuery = z.infer<typeof OutputQuerySchema>;

// The answer of GET /api/output (F31, computed on the server, Q31). Each row is the sum of quantities of the approved
// work and done routine ticks of one key (a member id or brand code, "none" when there is no owner or brand) and one
// activity type ("" when the card has none). Each person row is one active member, or another member with counted
// work; the percentages are whole numbers and null means "no data" (Q42).
export const OutputSchema = z.object({
  rows: z.array(z.object({ key: z.string(), actType: z.string(), count: z.number().int() })),
  people: z.array(
    z.object({
      member: z.number().int(),
      activities: z.number().int(),
      approvedItems: z.number().int(),
      routineTicks: z.number().int(),
      onTimePct: z.number().int().nullable(),
      approvalRatePct: z.number().int().nullable(),
    }),
  ),
});
export type Output = z.infer<typeof OutputSchema>;

// The period of a report (F36): a week (Monday to Sunday), a calendar month or a calendar year.
export const ReportPeriodSchema = z.enum(["week", "month", "year"]);
export type ReportPeriod = z.infer<typeof ReportPeriodSchema>;

// The query of GET /api/reports/:period and its .xlsx and .pdf files: any India day of the period, year 1900 to 9998.
// Without it the server picks the period as the artifact does (slice 9 brief, decision 13).
export const ReportQuerySchema = z.object({
  date: DaySchema.refine(
    (day) => day >= "1900-01-01" && day <= "9998-12-31",
    "Pick a day from 1900 to 9998 (YYYY-MM-DD).",
  ).optional(),
});

// The answer of GET /api/reports/:period (F36, spec section 5), computed on the server (Q31): the period's first and
// last India day and its sections in the artifact's order. `available: false` is shown as "not available yet" (Q38);
// a null cell is shown as "no data" (Q42). The Excel and PDF files are built from the same sections.
export const ReportSchema = z.object({
  period: ReportPeriodSchema,
  from: DaySchema,
  to: DaySchema,
  sections: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      available: z.boolean(),
      columns: z.array(z.string()),
      rows: z.array(z.array(z.union([z.string(), z.number(), z.null()]))),
    }),
  ),
});
export type Report = z.infer<typeof ReportSchema>;

// One item's light in POST /api/checkins. A note is required unless the light is On track, and Blocked uses the
// blocker or else the note; the server checks both, with the artifact's message naming the light.
const CheckinEntryInputSchema = z.strictObject({
  itemId: RecordIdSchema,
  h: HealthSchema,
  note: LongTextSchema.optional(),
  blocker: LongTextSchema.optional(),
});

// The body of POST /api/checkins: today's check-in (India day, set by the server) of 1 to 200 items, each once.
export const CheckinCreateSchema = z.strictObject({
  entries: z
    .array(CheckinEntryInputSchema)
    .min(1, "Pick a status for each item, then submit.")
    .max(200, "Check in at most 200 items at a time.")
    .refine((entries) => new Set(entries.map((entry) => entry.itemId)).size === entries.length, "Send each item once."),
});
export type CheckinCreate = z.infer<typeof CheckinCreateSchema>;

// The answer of POST /api/checkins: the ids of the items checked in, and those items after the check-in.
export type CheckinResult = { saved: number[]; items: Item[] };

// The body of POST /api/checkins/same-as-yesterday: nothing to send.
export const SameAsYesterdaySchema = z.strictObject({});

// The answer of POST /api/checkins/same-as-yesterday: the ids of the items checked in.
export type SameAsYesterdayResult = { saved: number[] };

// The body of PUT /api/items/:id/log/:periodKey (F8): the routine's new state for that period.
export const RoutineLogUpdateSchema = z.strictObject({ s: RoutineStateSchema });

// The text of a sub-task: required, at most 200 characters like other short item text (spec Q57).
const SubtaskTextSchema = z
  .string({ error: "Write the sub-task first." })
  .trim()
  .min(1, "Write the sub-task first.")
  .max(200, describeTooLong(200));

// The body of POST /api/items/:id/subtasks (F12): one or more new sub-tasks, added at the end.
// At most 100 at a time, which bounds the work of one request.
export const SubtaskCreateSchema = z.strictObject({
  texts: z.array(SubtaskTextSchema).min(1, "Write the sub-task first.").max(100, "Add at most 100 sub-tasks at a time."),
});

// The body of PATCH /api/items/:id/subtasks/:subtaskId (F12): only the sent fields change.
// deleted true removes the sub-task, false restores it.
export const SubtaskUpdateSchema = z.strictObject({
  text: SubtaskTextSchema.optional(),
  done: z.boolean().optional(),
  owner: RecordIdSchema.nullable().optional(),
  due: DaySchema.nullable().optional(),
  deleted: z.boolean().optional(),
});
export type SubtaskUpdate = z.infer<typeof SubtaskUpdateSchema>;

// The body of PUT /api/items/:id/subtasks/order (F12): every sub-task of the item, in the new order.
// At most 500 ids, which bounds the work of one request.
export const SubtaskOrderSchema = z.strictObject({
  ids: z.array(z.number().int()).max(500, "An item can be reordered with at most 500 sub-tasks."),
});

// A milestone name: required, at most 200 characters (spec Q57). The message is the artifact's toast.
const MilestoneNameSchema = z
  .string({ error: "Name the milestone." })
  .trim()
  .min(1, "Name the milestone.")
  .max(200, describeTooLong(200));

// The body of POST /api/items/:id/milestones (F11), one of three forms:
// { name, date? } adds one milestone; { templateId } adds a template's milestones next to the existing ones;
// { fromStart: true } dates the undated milestones from the project start.
export const MilestoneCreateSchema = z
  .strictObject({
    name: MilestoneNameSchema.optional(),
    date: DaySchema.nullish(),
    templateId: CodeSchema.optional(),
    fromStart: z.literal(true).optional(),
  })
  .refine(
    (body) => [body.name, body.templateId, body.fromStart].filter((value) => value !== undefined).length === 1,
    "Send a name, a templateId or fromStart: true.",
  )
  .refine((body) => body.date == null || body.name !== undefined, "Send a date only with a name.");
export type MilestoneCreate = z.infer<typeof MilestoneCreateSchema>;

// The body of PATCH /api/items/:id/milestones/:milestoneId (F11): only the sent fields change.
// A set date moves here only with `dates`; deleted true removes the milestone, false restores it.
export const MilestoneUpdateSchema = z.strictObject({
  name: MilestoneNameSchema.optional(),
  done: z.boolean().optional(),
  deleted: z.boolean().optional(),
  date: DaySchema.nullable().optional(),
});
export type MilestoneUpdate = z.infer<typeof MilestoneUpdateSchema>;

// The body of POST /api/items/:id/links (F25): the web address and an optional label shown instead of it.
// An empty label is the same as none.
export const LinkCreateSchema = z.strictObject({
  url: z.string({ error: "Paste a link first." }).trim().min(1, "Paste a link first.").pipe(WebUrlSchema),
  label: z.string().trim().max(200, describeTooLong(200)).optional(),
});
export type LinkCreate = z.infer<typeof LinkCreateSchema>;

// The body of PATCH /api/attachments/:attachmentId (F25): deleted true removes the link or file, false restores it.
export const AttachmentUpdateSchema = z.strictObject({
  deleted: z.boolean(),
});

// The body of POST /api/items/:id/submit-review (F5): what the reviewer should check, optional.
export const SubmitReviewSchema = z.strictObject({
  ask: z.string().trim().optional(),
});

// The body of POST /api/items/:id/approve (F5): a note for the owner, optional.
export const ApproveReviewSchema = z.strictObject({
  note: z.string().trim().optional(),
});

// The body of POST /api/items/:id/send-back (F5): the note is required; the message is the artifact's toast.
export const SendBackSchema = z.strictObject({
  note: z
    .string({ error: "Add a note so the owner knows what to change." })
    .trim()
    .min(1, "Add a note so the owner knows what to change."),
});

// The reason for a new date: required; the message is the artifact's toast.
const DateReasonSchema = z
  .string({ error: "Add a reason for the new date." })
  .trim()
  .min(1, "Add a reason for the new date.");

// The body of POST /api/items/:id/date-change (F19): which existing date moves, to when, and why.
// A milestone date names the milestone with milestoneId.
export const DateChangeSchema = z.discriminatedUnion("field", [
  z.strictObject({ field: z.enum(["due", "publishDate"]), to: DaySchema, reason: DateReasonSchema }),
  z.strictObject({ field: z.literal("milestone"), milestoneId: z.number().int(), to: DaySchema, reason: DateReasonSchema }),
]);
export type DateChange = z.infer<typeof DateChangeSchema>;

// The answer of POST /api/items/:id/date-change: applied is false when a request was stored instead.
export type DateChangeResult = { applied: boolean; item: ItemDetail };

// The body of POST /api/items/:id/date-request/approve: nothing to send.
export const DateRequestApproveSchema = z.strictObject({});

// The body of POST /api/items/:id/date-request/decline: a note for the person who asked, optional.
export const DateRequestDeclineSchema = z.strictObject({
  note: z.string().trim().optional(),
});

// The query of GET /api/history (spec section 5): the history written since a moment, newest first,
// optionally of one record type and by one member. `type` is "items", "goals" (the goal drawer, F16) or "requests"
// (Home "Recent activity", F22); without it the answer is the items' history.
export const HistoryQuerySchema = z.object({
  since: TimestampSchema,
  type: z.enum(["items", "goals", "requests"]).optional(),
  memberId: z.coerce.number().int().positive().optional(),
});
export type HistoryQuery = z.infer<typeof HistoryQuerySchema>;

// Where a pipeline request is (F13): New, Reviewing, Accepted, On hold, In work (converted), Delivered (done), Declined.
const RequestStageSchema = z.enum(["new", "review", "accepted", "hold", "converted", "done", "declined"]);

// A pipeline request as the API returns it (spec section 5). num is shown as REQ-0001. goalId is "_adhoc" for
// Ad hoc / business as usual and null for no goal. convertedTo is the id of the item it was converted to.
// completedAt is set by the server. attachmentCount counts its links and files that are not removed,
// commentCount its comments. Not set is null; purpose and details are "" when empty.
export const RequestSchema = z.object({
  id: z.number().int(),
  num: z.number().int(),
  title: z.string(),
  reqType: z.string().nullable(),
  stage: RequestStageSchema,
  brand: z.string().nullable(),
  priority: PrioritySchema,
  salesperson: z.string().nullable(),
  requester: z.string().nullable(),
  account: z.string().nullable(),
  neededBy: DaySchema.nullable(),
  assignee: z.number().int().nullable(),
  goalId: z.union([z.number().int(), z.literal("_adhoc")]).nullable(),
  purpose: z.string(),
  details: z.string(),
  brief: z.string().nullable(),
  convertedTo: z.number().int().nullable(),
  source: z.enum(["manual", "vector"]),
  externalRef: z.string().nullable(),
  deliverableUrl: z.string().nullable(),
  completedAt: TimestampSchema.nullable(),
  completedOn: DaySchema.nullable(),
  order: z.number(),
  demo: z.boolean(),
  attachmentCount: z.number().int(),
  commentCount: z.number().int(),
  createdAt: TimestampSchema,
  createdBy: z.number().int().nullable(),
  updatedAt: TimestampSchema,
  updatedBy: z.number().int().nullable(),
});
export type Request = z.infer<typeof RequestSchema>;

// One request with its links and files (oldest first) and its history (newest first): what the drawer shows.
export const RequestDetailSchema = RequestSchema.extend({ attachments: z.array(AttachmentSchema), history: z.array(HistoryEntrySchema) });
export type RequestDetail = z.infer<typeof RequestDetailSchema>;

// A request title: required, at most 300 characters (slice 5 brief). The empty message is the artifact's toast.
const RequestTitleSchema = z
  .string({ error: "Say what is needed first." })
  .trim()
  .min(1, "Say what is needed first.")
  .max(300, describeTooLong(300));

// Who asked or for which customer: at most 200 characters. Not set is null, never "".
const RequestNoteSchema = z.string().trim().min(1, "Send null instead of an empty value.").max(200, describeTooLong(200));

// The goal of a request: a goal id, "_adhoc" (Ad hoc / business as usual) or null (No goal).
const RequestGoalSchema = GoalIdSchema.nullable();

// The body of POST /api/requests (F13). Everyone may add a request, with any assignee. The server sets the stage
// (new), the source (manual), the number and the order.
export const RequestCreateSchema = z.strictObject({
  title: RequestTitleSchema,
  reqType: CodeSchema.nullish(),
  brand: CodeSchema.nullish(),
  requester: RequestNoteSchema.nullish(),
  account: RequestNoteSchema.nullish(),
  neededBy: DaySchema.nullish(),
  priority: PrioritySchema,
  assignee: RecordIdSchema.nullish(),
  goalId: RequestGoalSchema.optional(),
  purpose: LongTextSchema.optional(),
  details: LongTextSchema.optional(),
});
export type RequestCreate = z.infer<typeof RequestCreateSchema>;

// The body of PATCH /api/requests/:id (F13): only the sent fields change, and at least one must be sent.
// completedAt is never sent: the server sets it when the stage moves to Delivered or completedOn gets a date,
// and clears it with completedOn. deliverableUrl is an http or https link.
export const RequestUpdateSchema = z
  .strictObject({
    title: RequestTitleSchema.optional(),
    reqType: CodeSchema.nullable().optional(),
    stage: RequestStageSchema.optional(),
    brand: CodeSchema.nullable().optional(),
    priority: PrioritySchema.optional(),
    salesperson: CodeSchema.nullable().optional(),
    requester: RequestNoteSchema.nullable().optional(),
    account: RequestNoteSchema.nullable().optional(),
    neededBy: DaySchema.nullable().optional(),
    assignee: RecordIdSchema.nullable().optional(),
    goalId: RequestGoalSchema.optional(),
    purpose: LongTextSchema.optional(),
    details: LongTextSchema.optional(),
    brief: LongTextSchema.nullable().optional(),
    deliverableUrl: WebUrlSchema.nullable().optional(),
    completedOn: DaySchema.nullable().optional(),
    demo: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");
export type RequestUpdate = z.infer<typeof RequestUpdateSchema>;

// The body of POST /api/requests/:id/convert (F14): the work to make from a request. Its title, brand and priority
// come from the request. The goal must be chosen: a goal id or "_adhoc".
// The activity type is required (F31). A project may name a template, which adds its milestones dated from the start.
export const RequestConvertSchema = z.strictObject({
  kind: z.enum(["project", "task"]),
  owner: RecordIdSchema.optional(),
  goalId: GoalIdSchema,
  templateId: CodeSchema.optional(),
  start: DaySchema.optional(),
  due: DaySchema.optional(),
  contentType: CodeSchema.optional(),
  actType: ActivityTypeSchema,
  qty: QuantitySchema.optional(),
});
export type RequestConvert = z.infer<typeof RequestConvertSchema>;

// The answer of POST /api/requests/:id/convert: the new work and the request now linked to it.
export type RequestConvertResult = { item: ItemDetail; request: Request };

// A goal's status (F16): Not started, On track, At risk, Off track, Achieved (legacy GSTATUS).
const GoalStatusSchema = z.enum(["not", "on", "risk", "off", "done"]);

// A goal metric's unit (F16): Count, Dollars, Percent, Score.
const MetricUnitSchema = z.enum(["#", "$", "%", "dec"]);

// Whether a goal metric is better when Higher (up) or Lower (down).
const MetricDirectionSchema = z.enum(["up", "down"]);

// A goal's measure (F16): name, unit, better when, starting value, target and current. A goal without a saved unit
// or direction answers "#" and "up", the artifact's defaults. Not set is null.
const GoalMetricSchema = z.object({
  name: z.string().nullable(),
  unit: MetricUnitSchema,
  dir: MetricDirectionSchema,
  base: z.number().nullable(),
  target: z.number().nullable(),
  current: z.number().nullable(),
});
export type GoalMetric = z.infer<typeof GoalMetricSchema>;

// A goal as the API returns it (spec section 5). stratId is a plain strategy code (Q49). kpiIds lists the linked
// KPIs in id order; commentCount counts its comments. Not set is null; desc is "" when empty. Progress is not
// stored: the web app computes it (slice 6 brief, decision 1).
export const GoalSchema = z.object({
  id: z.number().int(),
  title: z.string(),
  quarter: QuarterSchema.nullable(),
  owner: z.number().int().nullable(),
  gstatus: GoalStatusSchema,
  brand: z.string().nullable(),
  stratId: z.string().nullable(),
  desc: z.string(),
  metric: GoalMetricSchema,
  kpiIds: z.array(z.number().int()),
  order: z.number(),
  archived: z.boolean(),
  demo: z.boolean(),
  commentCount: z.number().int(),
  createdAt: TimestampSchema,
  createdBy: z.number().int().nullable(),
  updatedAt: TimestampSchema,
  updatedBy: z.number().int().nullable(),
});
export type Goal = z.infer<typeof GoalSchema>;

// A goal title: required, at most 200 characters. The empty message is the artifact's toast.
const GoalTitleSchema = z
  .string({ error: "Name the goal first." })
  .trim()
  .min(1, "Name the goal first.")
  .max(200, describeTooLong(200));

// The body of POST /api/goals (F15): the "+ Goal" modal's title, quarter and owner. The server sets the status
// (Not started), no brand, an empty description and metric, and the order (now in milliseconds).
export const GoalCreateSchema = z.strictObject({
  title: GoalTitleSchema,
  quarter: QuarterSchema,
  owner: RecordIdSchema.optional(),
});
export type GoalCreate = z.infer<typeof GoalCreateSchema>;

// A metric value: a finite number, or null to clear it.
const MetricValueSchema = z.number().nullable();

// The metric part of PATCH /api/goals/:id: only the sent metric fields change, and at least one must be sent.
const GoalMetricUpdateSchema = z
  .strictObject({
    name: ShortTextSchema.nullable().optional(),
    unit: MetricUnitSchema.optional(),
    dir: MetricDirectionSchema.optional(),
    base: MetricValueSchema.optional(),
    target: MetricValueSchema.optional(),
    current: MetricValueSchema.optional(),
  })
  .refine((metric) => Object.keys(metric).length > 0, "Send at least one metric field to change.");

// The body of PATCH /api/goals/:id (F15, F16): only the sent fields change, and at least one must be sent.
// kpiIds replaces the linked KPIs (at most 100). demo (the DEMO / placeholder label) is admin only.
export const GoalUpdateSchema = z
  .strictObject({
    title: GoalTitleSchema.optional(),
    quarter: QuarterSchema.nullable().optional(),
    owner: RecordIdSchema.nullable().optional(),
    gstatus: GoalStatusSchema.optional(),
    brand: CodeSchema.nullable().optional(),
    stratId: ShortTextSchema.nullable().optional(),
    desc: LongTextSchema.optional(),
    kpiIds: z.array(RecordIdSchema).max(100, "A goal can link at most 100 KPIs.").optional(),
    order: z.number().int().optional(),
    archived: z.boolean().optional(),
    demo: z.boolean().optional(),
    metric: GoalMetricUpdateSchema.optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");
export type GoalUpdate = z.infer<typeof GoalUpdateSchema>;

// A month, written "YYYY-MM" (India months), such as a KPI value's month. The year is 1900 to 9999, so every month
// is a date PostgreSQL and the automatic KPIs can work with.
export const MonthSchema = z
  .string()
  .regex(/^(19\d{2}|[2-9]\d{3})-(0[1-9]|1[0-2])$/, "Write the month as YYYY-MM (year 1900 to 9999), for example 2026-12.");
export type Month = z.infer<typeof MonthSchema>;

// A KPI's unit (F34): Count, Dollars, Percent, Score (1 decimal), Multiple (x), Days.
const KpiUnitSchema = z.enum(["#", "$", "%", "dec", "x", "d"]);

// Who a KPI measures: the company, one brand or one person.
const KpiLevelSchema = z.enum(["company", "brand", "employee"]);

// The Marketing Desk number an automatic KPI shows, computed by the server (legacy autoKpi).
const KpiAutoSchema = z.enum(["ontime", "turnaround", "checkin", "routines", "published", "requests"]);

// A KPI as the API returns it (spec section 5, F34). group is free text, since imported KPIs may have a group that is
// not in the form's list. auto is null for a KPI whose values are typed. Not set is null.
export const KpiSchema = z.object({
  id: z.number().int(),
  name: z.string(),
  group: z.string(),
  unit: KpiUnitSchema,
  target: z.number().nullable(),
  dir: MetricDirectionSchema,
  source: z.string().nullable(),
  headline: z.boolean(),
  level: KpiLevelSchema,
  brand: z.string().nullable(),
  member: z.number().int().nullable(),
  auto: KpiAutoSchema.nullable(),
  freq: z.literal("monthly"),
  archived: z.boolean(),
  demo: z.boolean(),
  order: z.number(),
});
export type Kpi = z.infer<typeof KpiSchema>;

// A KPI name: required, at most 200 characters. The empty message is the artifact's toast.
const KpiNameSchema = z.string({ error: "Name the KPI." }).trim().min(1, "Name the KPI.").max(200, describeTooLong(200));

// The groups a KPI can be put in with the form (legacy KGROUPS, L:2995).
const KpiGroupSchema = z.enum(
  ["Google Ads", "Leads & pipeline", "Website & SEO", "Local & reviews", "Social & video", "Email", "Team delivery"],
  { error: "Pick a group from the list." },
);

// Where a KPI's number comes from: trimmed, at most 200 characters; empty text is saved as null (not set).
const KpiSourceSchema = z
  .string()
  .trim()
  .max(200, describeTooLong(200))
  .transform((source) => (source === "" ? null : source))
  .nullable();

// A KPI target or value: a number of at most a trillion either way (slice 9 brief, decision 6).
const KpiNumberSchema = z
  .number({ error: "Send a number." })
  .min(-1e12, "Keep the number within a trillion either way.")
  .max(1e12, "Keep the number within a trillion either way.");

// The body of POST /api/kpis (F34, admin only): the "New KPI" form. The server sets auto (none), freq (monthly),
// demo (false) and the order (last). A brand-level KPI needs a brand and an employee-level KPI a person; the server
// checks it and clears the brand or person the level does not use.
export const KpiCreateSchema = z.strictObject({
  name: KpiNameSchema,
  group: KpiGroupSchema,
  unit: KpiUnitSchema,
  target: KpiNumberSchema.nullable(),
  dir: MetricDirectionSchema,
  source: KpiSourceSchema,
  headline: z.boolean(),
  level: KpiLevelSchema,
  brand: CodeSchema.nullable(),
  member: RecordIdSchema.nullable(),
  archived: z.boolean(),
});
export type KpiCreate = z.infer<typeof KpiCreateSchema>;

// The body of PATCH /api/kpis/:id (F34, admin only, SPEC:536): only the sent fields change, and at least one must be
// sent. Setting auto makes the KPI automatic (its typed values are then ignored); null makes it typed by hand again.
export const KpiUpdateSchema = z
  .strictObject({
    name: KpiNameSchema.optional(),
    group: KpiGroupSchema.optional(),
    unit: KpiUnitSchema.optional(),
    target: KpiNumberSchema.nullable().optional(),
    dir: MetricDirectionSchema.optional(),
    source: KpiSourceSchema.optional(),
    headline: z.boolean().optional(),
    level: KpiLevelSchema.optional(),
    brand: CodeSchema.nullable().optional(),
    member: RecordIdSchema.nullable().optional(),
    archived: z.boolean().optional(),
    order: z.number().int().optional(),
    auto: KpiAutoSchema.nullable().optional(),
    freq: z.literal("monthly").optional(),
    demo: z.boolean().optional(),
  })
  .refine((body) => Object.keys(body).length > 0, "Send at least one field to change.");
export type KpiUpdate = z.infer<typeof KpiUpdateSchema>;

// One KPI's value for one month (spec section 5). A typed value has auto false and who typed it and when; a value
// the server computes has auto true, by null and at null, and v null when there is no data for that month.
export const KpiValueSchema = z.object({
  kpiId: z.number().int(),
  month: MonthSchema,
  v: z.number().nullable(),
  auto: z.boolean(),
  by: z.number().int().nullable(),
  at: TimestampSchema.nullable(),
});
export type KpiValue = z.infer<typeof KpiValueSchema>;

// The body of PUT /api/kpi-values/:kpiId/:month (F34, `numbers`): the month's new value, or null to clear it.
export const KpiValueUpdateSchema = z.strictObject({ v: KpiNumberSchema.nullable() });

// The longest range GET /api/kpi-values answers, in months, both ends included.
const maximumKpiValueMonths = 36;

// The query of GET /api/kpi-values: the values from one month to another, both included, at most 36 months.
// The range is only checked once both months are valid.
export const KpiValueListQuerySchema = z
  .object({ from: MonthSchema, to: MonthSchema })
  .refine((query) => query.from <= query.to, { error: "from must be on or before to.", when: hasNoIssues })
  .refine((query) => countMonthsBetween(query.from, query.to) < maximumKpiValueMonths, {
    error: `from and to must be at most ${maximumKpiValueMonths} months, both included.`,
    when: hasNoIssues,
  });

// Tells whether a value has passed its earlier checks, so a later check runs only on valid input.
function hasNoIssues(payload: { issues: unknown[] }): boolean {
  return payload.issues.length === 0;
}

// The number of months from one "YYYY-MM" month to another (0 for the same month).
function countMonthsBetween(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

// A record a history line, comment or notification is about.
const RecordRefSchema = z.object({
  type: z.enum(["items", "goals", "requests", "updates"]),
  id: z.number().int(),
});

// The kinds of record people can comment on (F17): items, goals and requests.
const CommentRecordTypeSchema = z.enum(["items", "goals", "requests"]);

// One comment on an item, goal or request (F17, spec section 5). mentions are the active members @named in the text;
// kind is "checkin" for a check-in note and "ai" for an imported AI draft; h is the check-in's light, else null.
export const CommentSchema = z.object({
  id: z.number().int(),
  ref: RecordRefSchema,
  by: z.number().int(),
  text: z.string(),
  mentions: z.array(z.number().int()),
  kind: z.enum(["comment", "checkin", "ai"]),
  h: HealthSchema.nullable(),
  at: TimestampSchema,
});
export type Comment = z.infer<typeof CommentSchema>;

// The query of GET /api/comments: the record whose comments to list, both required. The id is plain digits, at most
// nine, like a record id in the URL, so "1e3", "0x10" or " 5" are refused.
export const CommentListQuerySchema = z.object({
  type: CommentRecordTypeSchema,
  id: z
    .string({ error: "Give the record id." })
    .regex(/^[1-9]\d{0,8}$/, "The record id must be a whole number.")
    .transform(Number),
});
export type CommentListQuery = z.infer<typeof CommentListQuerySchema>;

// The body of POST /api/comments: the record and the comment text, trimmed, 1 to 20000 characters.
// People are @named as `@{memberId}` in the text.
export const CommentCreateSchema = z.strictObject({
  ref: z.strictObject({ type: CommentRecordTypeSchema, id: RecordIdSchema }),
  text: z
    .string({ error: "Write a comment first." })
    .trim()
    .min(1, "Write a comment first.")
    .max(20000, describeTooLong(20000)),
});
export type CommentCreate = z.infer<typeof CommentCreateSchema>;

// The kinds of notification (F18): the tabs of the Inbox after "All".
const NotificationKindSchema = z.enum(["mention", "assigned", "comment", "review", "request"]);

// One notification of the signed-in member (F18, spec section 5). from is null when a server job sent it with no
// sender (blocker escalation); the Inbox then shows "Someone".
export const NotificationSchema = z.object({
  id: z.number().int(),
  to: z.number().int(),
  from: z.number().int().nullable(),
  kind: NotificationKindSchema,
  ref: RecordRefSchema,
  text: z.string(),
  read: z.boolean(),
  at: TimestampSchema,
});
export type Notification = z.infer<typeof NotificationSchema>;

// The query of GET /api/notifications: `unread=true` keeps unread ones only; `kind` keeps one kind. Both optional.
export const NotificationListQuerySchema = z.strictObject({
  unread: z.literal("true").optional(),
  kind: NotificationKindSchema.optional(),
});
export type NotificationListQuery = z.infer<typeof NotificationListQuerySchema>;

// The body of POST /api/notifications/:id/read and POST /api/notifications/read-all: nothing to send.
export const NotificationReadSchema = z.strictObject({});

// The answer of POST /api/notifications/read-all: how many unread notifications were marked read.
export type NotificationReadAllResult = { marked: number };

// One key update on Home (F23, spec section 5). People are @named as `@{memberId}` in the text.
export const UpdateSchema = z.object({
  id: z.number().int(),
  text: z.string(),
  by: z.number().int(),
  pinned: z.boolean(),
  at: TimestampSchema,
});
export type Update = z.infer<typeof UpdateSchema>;

// The body of POST /api/updates: the text, trimmed, 1 to 20000 characters, and whether to pin it (admin only).
export const UpdateCreateSchema = z.strictObject({
  text: z
    .string({ error: "Write an update first." })
    .trim()
    .min(1, "Write an update first.")
    .max(20000, describeTooLong(20000)),
  pinned: z.boolean().optional(),
});
export type UpdateCreate = z.infer<typeof UpdateCreateSchema>;

// The body of PATCH /api/updates/:id: pin or unpin the update (admin only).
export const UpdatePinSchema = z.strictObject({ pinned: z.boolean() });
export type UpdatePin = z.infer<typeof UpdatePinSchema>;

// One line of GET /api/history: a history line with the record it belongs to.
const HistoryFeedEntrySchema = HistoryEntrySchema.extend({ ref: RecordRefSchema });
export type HistoryFeedEntry = z.infer<typeof HistoryFeedEntrySchema>;

// The answer of GET /api/dashboard/home (F22, spec section 5, slice 9 brief decision 10), as of India today.
// stats are the Home header counts; routinesDonePct is null when there is no open routine. needsAttention lists item
// ids in the artifact's order; milestonesNext14Days pairs a project with one of its milestones, soonest first;
// workload has one row per active member who is not a manager, in team order.
export const HomeDashboardSchema = z.object({
  stats: z.object({
    activeProjects: z.number().int(),
    openTasks: z.number().int(),
    dueIn7Days: z.number().int(),
    overdue: z.number().int(),
    routinesDonePct: z.number().int().nullable(),
    newRequests: z.number().int(),
    needsReview: z.number().int(),
    checkedInToday: z.number().int(),
  }),
  needsAttention: z.array(z.number().int()),
  milestonesNext14Days: z.array(z.object({ itemId: z.number().int(), milestoneId: z.number().int() })),
  workload: z.array(z.object({ member: z.number().int(), open: z.number().int(), overdue: z.number().int() })),
});
export type HomeDashboard = z.infer<typeof HomeDashboardSchema>;

// The path of GET /api/legacy/:type/:legacyId, which finds a record by its old artifact id (F49, Q45).
export const LegacyLookupParamsSchema = z.object({
  type: z.enum(["items", "goals", "requests"]),
  legacyId: z.string(),
});

// The answer of GET /api/legacy/:type/:legacyId: the record's new id.
export type LegacyLookup = { type: z.infer<typeof LegacyLookupParamsSchema>["type"]; id: number };

// The answer of GET /api/export.json (F46, slice 8 brief decision 10), downloaded as marketing-desk-<India day>.json.
// exportedBy is the caller's member id. dictionary says, per collection, what it holds and what each field means
// (legacy DICT). collections hold the records that are not deleted, in their API shapes: every member (removed ones
// too), only the caller's own notifications, the GET /api/kpis list, and the GET /api/trash entries.
export type DataExport = {
  app: "Marketing Desk";
  schemaVersion: 1;
  exportedAt: string;
  exportedBy: number;
  timezone: "Asia/Kolkata";
  settings: Settings;
  dictionary: Record<string, { desc: string; fields: Record<string, string> }>;
  collections: {
    members: Member[];
    goals: Goal[];
    items: Item[];
    requests: Request[];
    comments: Comment[];
    notifs: Notification[];
    checkins: Checkin[];
    updates: Update[];
    kpis: Kpi[];
    trash: TrashEntry[];
  };
};

// Every error answer: 400 bad input, 401 not signed in, 403 not allowed,
// 404 not found, 409 conflict (for example an undo after someone else changed the record).
export const ErrorSchema = z.object({ error: z.string() });
export type ApiError = z.infer<typeof ErrorSchema>;
