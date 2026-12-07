// This file is the contract between the server and the web app.
// Every request and response shape lives here, so both sides always agree.
import { z } from "zod";

// A quarter code, written "YYYY-Qn". It is also the quarter's display label.
export const QuarterSchema = z.string().regex(/^\d{4}-Q[1-4]$/);
export type Quarter = z.infer<typeof QuarterSchema>;

// A moment in time set by the server, as an ISO 8601 string.
const TimestampSchema = z.iso.datetime({ offset: true });

// A time of day, written "HH:MM" (24-hour clock).
const TimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

// A weekday number: 0 = Sunday … 6 = Saturday, as in the artifact.
const WeekdaySchema = z.number().int().min(0).max(6);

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

// An email address: spaces around it are removed first, then the format is checked.
// The server compares emails without regard to capital letters.
export const EmailSchema = z.string().trim().pipe(z.email("Enter a valid email address."));

// The body of PATCH /api/members/:id in slice 1: only email and active (spec section 5, Q52).
// email is trimmed and null clears it; active false = Remove from team, true = Reactivate.
// Any other field is refused until it is built (slice 8).
export const MemberUpdateSchema = z.strictObject({
  email: EmailSchema.nullable().optional(),
  active: z.boolean().optional(),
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

// When a server job runs, in India time.
export const JobScheduleSchema = z.object({
  time: TimeOfDaySchema,
  days: z.array(WeekdaySchema),
});
export type JobSchedule = z.infer<typeof JobScheduleSchema>;

// Whether ops and members have one permission: 1 = yes, 0 = no.
const PermissionCellSchema = z.object({
  ops: z.union([z.literal(0), z.literal(1)]),
  member: z.union([z.literal(0), z.literal(1)]),
});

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
  quarters: z.array(z.object({ id: QuarterSchema, hidden: z.boolean(), archived: z.boolean() })),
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

// Every error answer: 400 bad input, 401 not signed in, 403 not allowed,
// 404 not found, 409 conflict (for example an undo after someone else changed the record).
export const ErrorSchema = z.object({ error: z.string() });
export type ApiError = z.infer<typeof ErrorSchema>;
